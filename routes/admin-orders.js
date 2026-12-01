// Admin: every order placed through Project Flow, and the commission the platform earns on them
// (2% materials, 10% rentals: lib/commission.js). The Admin only looks here: answering and delivering
// orders stays between the Contractor and the seller. app.js only lets the Admin in.
//
// The ~33,000 historical orders from the source data (the ETL) have no seller and were placed before
// Project Flow existed, so they are not listed and earn no commission.
const express = require('express');
const db = require('../db');
const { pageNumber, buildPager, searchPattern } = require('../lib/pager');
const { savedLine, attachExtensions, STATUS_GROUPS, CONTACT_SHARED } = require('../lib/orders');
const { EXPECTED, EARNED, commissionCents, feeSql, percentText, loadSummary } = require('../lib/commission');

const router = express.Router();
const PAGE_SIZE = 15;

const FILTERS = {
  all: { label: 'All', statuses: null },
  new: { label: 'Waiting for seller', statuses: STATUS_GROUPS.new },
  active: { label: 'In progress', statuses: STATUS_GROUPS.active },
  done: { label: 'Finished', statuses: EARNED },
  stopped: { label: 'Declined / cancelled', statuses: ['Declined', 'Cancelled'] },
};

// Status lists into SQL: they come from the constants above, never from the request.
const inList = (statuses) => statuses.map((s) => `'${s}'`).join(', ');

const FROM = `FROM PurchaseOrders po
       JOIN Users seller ON seller.user_id = po.seller_id
       JOIN Contractors c ON c.contractor_id = po.contractor_id
       JOIN Users buyer ON buyer.user_id = c.user_id
       LEFT JOIN Projects p ON p.proj_id = po.proj_id`;

// READ: one page of orders for the filter and search, with the count for every filter button.
// The search finds an order number ("33512" or "#33512"), a buyer, a seller or a project.
async function loadOrders(rawQuery, rawFilter, rawPage) {
  const { q, like } = searchPattern(rawQuery);
  const number = /^#?\d+$/.test(q) ? Number(q.replace('#', '')) : 0;
  const search = `(? = '' OR po.order_id = ? OR buyer.company_name LIKE ? OR seller.company_name LIKE ? OR p.proj_name LIKE ?)`;
  const params = [q, number, like, like, like];
  const filter = FILTERS[rawFilter] ? rawFilter : 'all';

  // One query counts every filter at once (SUM of true/false = how many rows are true).
  const countSql = Object.entries(FILTERS)
    .map(([key, f]) => `SUM(${f.statuses ? `po.order_status IN (${inList(f.statuses)})` : 'TRUE'}) AS count_${key}`)
    .join(', ');
  const [[counts]] = await db.execute(`SELECT ${countSql} ${FROM} WHERE ${search}`, params);
  const matches = Number(counts[`count_${filter}`] || 0);
  const totalPages = Math.max(1, Math.ceil(matches / PAGE_SIZE));
  const page = pageNumber(rawPage, totalPages);
  const offset = (page - 1) * PAGE_SIZE;
  const statusWhere = FILTERS[filter].statuses ? `po.order_status IN (${inList(FILTERS[filter].statuses)})` : 'TRUE';

  // Newest first.
  const [orders] = await db.execute(
    `SELECT po.order_id, po.ordered_at, po.order_status, po.total_value, ${feeSql} AS fee,
            seller.user_id AS seller_id, seller.company_name AS seller_name, seller.account_type = 'Rental' AS is_rental,
            buyer.company_name AS buyer_name, p.proj_name,
            (SELECT COUNT(*) FROM OrderItems oi WHERE oi.order_id = po.order_id) AS line_count
       ${FROM}
      WHERE ${search} AND ${statusWhere}
      ORDER BY po.ordered_at DESC, po.order_id DESC
      LIMIT ${PAGE_SIZE} OFFSET ${offset}`,
    params
  );

  return {
    q,
    filter,
    filters: Object.entries(FILTERS).map(([key, f]) => ({
      key, label: f.label, count: Number(counts[`count_${key}`] || 0), active: key === filter,
    })),
    page,
    matchCount: matches,
    fromRow: offset + 1,
    toRow: offset + orders.length,
    pager: buildPager(page, totalPages),
    orders: orders.map((o) => ({
      ...o,
      isRental: Boolean(Number(o.is_rental)),
      rate: percentText(Number(o.is_rental)),
      feeEarned: EARNED.includes(o.order_status),
      feeExpected: EXPECTED.includes(o.order_status),
      feeLater: o.order_status === 'Pending',
    })),
  };
}

// READ: one order with everything the Admin may see (both sides' contacts, the lines, the commission).
async function loadOrder(orderId) {
  const [found] = await db.execute(
    `SELECT po.order_id, po.ordered_at, po.answered_at, po.order_status, po.total_value, po.delivery_address,
            po.note, po.seller_note, po.planned_date,
            seller.user_id AS seller_id, seller.company_name AS seller_name, seller.account_type AS seller_type,
            seller.email AS seller_email, seller.phone AS seller_phone,
            buyer.company_name AS buyer_name, buyer.email AS buyer_email, buyer.phone AS buyer_phone, p.proj_name
       ${FROM}
      WHERE po.order_id = ?`,
    [orderId]
  );
  if (found.length === 0) return undefined;
  const order = found[0];
  const [lines] = await db.execute(
    `SELECT oi.item_id, oi.quantity, oi.unit_price, oi.line_status, oi.decline_reason, oi.rent_start, oi.rent_end,
            i.item_name, i.unit, i.is_rentable
       FROM OrderItems oi JOIN Items i ON i.item_id = oi.item_id
      WHERE oi.order_id = ?
      ORDER BY i.item_name`,
    [order.order_id]
  );
  const [extensions] = await db.execute(
    'SELECT * FROM RentalExtensions WHERE order_id = ? ORDER BY requested_at, extension_id', [order.order_id]);
  const [ratings] = await db.execute('SELECT stars, comment, created_at FROM Ratings WHERE order_id = ?', [order.order_id]);
  const isRental = order.seller_type === 'Rental';
  return {
    ...order,
    lines: attachExtensions(lines.map(savedLine), extensions),
    rating: ratings[0],
    isRental,
    rate: percentText(isRental),
    fee: commissionCents(order.total_value, isRental) / 100,
    stoppedWord: order.order_status.toLowerCase(), // "declined" / "cancelled"
    feeEarned: EARNED.includes(order.order_status),
    feeExpected: EXPECTED.includes(order.order_status),
    feeLater: order.order_status === 'Pending',
    contactShared: CONTACT_SHARED.includes(order.order_status),
  };
}

const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('Admin orders error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// Full page: the tiles and the list.
router.get('/', safe(async (req, res) => {
  res.render('admin/orders', {
    title: 'All orders',
    summary: await loadSummary(db),
    ...(await loadOrders(req.query.q, req.query.filter, req.query.page)),
  });
}));

// Search, filter buttons and pages: only the list part.
router.get('/results', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/admin/orders');
  res.render('partials/admin-order-results', {
    layout: false, ...(await loadOrders(req.query.q, req.query.filter, req.query.page)),
  });
}));

// One order (read only).
router.get('/:id(\\d+)', safe(async (req, res) => {
  const order = await loadOrder(Number(req.params.id));
  if (!order) return res.status(404).render('orders/missing', { title: 'Order not found', backLink: '/admin/orders' });
  res.render('admin/order', { title: `Order #${order.order_id}`, order });
}));

module.exports = router;
