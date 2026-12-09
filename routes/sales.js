// Orders for a seller (Supplier or Rental partner): the orders Contractors placed with them.
// The seller answers each line (partial accept), then marks the order Dispatched (materials) or On site (rentals).
// app.js only lets Suppliers and Rental partners in, so req.user is always the seller here.
const express = require('express');
const db = require('../db');
const {
  savedLine, attachExtensions, STATUS_GROUPS, CONTACT_SHARED, dayNumber, dayText, isoDay, today,
} = require('../lib/orders');
const { notify } = require('../lib/notify');
const { checkRental } = require('../lib/availability');
const { pageNumber, buildPager, searchPattern } = require('../lib/pager');

const router = express.Router();
const REASON_MAX = 255;
const NOTE_MAX = 500;
const PLAN_DAYS_MAX = 365; // a planned delivery at most a year ahead

const moneyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const moneyText = (cents) => moneyFormat.format(cents / 100);

const FILTERS = {
  new: 'New',
  active: 'In progress',
  done: 'Done',
  all: 'All',
};
const PAGE_SIZE = 10;
const inList = (statuses) => statuses.map((st) => `'${st}'`).join(', '); // fixed lists from lib/orders.js, never from the request

// READ: one page of the seller's orders for one filter and a search, with the count for every filter button.
// The search finds an order number ("33512" or "#33512"), a buyer, a project, a delivery address or a product in the order.
async function loadSales(sellerId, rawFilter, rawQuery = '', rawPage = 1) {
  const { q, like } = searchPattern(rawQuery);
  const number = /^#?\d+$/.test(q) ? Number(q.replace('#', '')) : 0;
  const from = `FROM PurchaseOrders po
       JOIN Contractors c ON c.contractor_id = po.contractor_id
       JOIN Users u ON u.user_id = c.user_id
       LEFT JOIN Projects p ON p.proj_id = po.proj_id
      WHERE po.seller_id = ?`;
  const search = `(? = '' OR po.order_id = ? OR u.company_name LIKE ? OR p.proj_name LIKE ? OR po.delivery_address LIKE ?
        OR EXISTS (SELECT 1 FROM OrderItems oi JOIN Items i ON i.item_id = oi.item_id
                    WHERE oi.order_id = po.order_id AND i.item_name LIKE ?))`;
  const args = [sellerId, q, number, like, like, like, like];
  const where = {
    new: `po.order_status IN (${inList(STATUS_GROUPS.new)})`,
    active: `po.order_status IN (${inList(STATUS_GROUPS.active)})`,
    done: `po.order_status IN (${inList(STATUS_GROUPS.done)})`,
    all: 'TRUE',
  };

  // One query counts every filter at once (SUM of true/false = how many rows are true).
  const [[counts]] = await db.execute(
    `SELECT ${Object.keys(FILTERS).map((key) => `SUM(${where[key]}) AS count_${key}`).join(', ')} ${from} AND ${search}`, args);
  const count = (key) => Number(counts[`count_${key}`] || 0);

  // Without a choice: the new orders if there are any, otherwise everything.
  let filter = FILTERS[rawFilter] ? rawFilter : null;
  if (!filter) filter = count('new') > 0 ? 'new' : 'all';

  const matches = count(filter);
  const totalPages = Math.max(1, Math.ceil(matches / PAGE_SIZE));
  const page = pageNumber(rawPage, totalPages);
  const offset = (page - 1) * PAGE_SIZE;
  const [rows] = await db.execute(
    `SELECT po.order_id, po.ordered_at, po.order_status, po.total_value, po.delivery_address,
            u.company_name AS buyer_name, p.proj_name,
            (SELECT COUNT(*) FROM OrderItems oi WHERE oi.order_id = po.order_id) AS line_count
       ${from} AND ${search} AND ${where[filter]}
      ORDER BY po.ordered_at DESC, po.order_id DESC
      LIMIT ${PAGE_SIZE} OFFSET ${offset}`, args);
  return {
    q,
    filter,
    page,
    matchCount: matches,
    fromRow: offset + 1,
    toRow: offset + rows.length,
    pager: buildPager(page, totalPages),
    filters: Object.entries(FILTERS).map(([key, label]) => ({ key, label, count: count(key), active: key === filter })),
    orders: rows.map((r) => ({ ...r, isNew: r.order_status === 'Pending' })),
  };
}

// READ: one of the seller's own orders with its lines; undefined for someone else's order.
async function loadSale(sellerId, orderId) {
  const [found] = await db.execute(
    `SELECT po.order_id, po.ordered_at, po.answered_at, po.order_status, po.total_value, po.delivery_address,
            po.note, po.seller_note, po.planned_date,
            u.user_id AS buyer_id, u.company_name AS buyer_name, u.email AS buyer_email, u.phone AS buyer_phone,
            p.proj_name
       FROM PurchaseOrders po
       JOIN Contractors c ON c.contractor_id = po.contractor_id
       JOIN Users u ON u.user_id = c.user_id
       LEFT JOIN Projects p ON p.proj_id = po.proj_id
      WHERE po.order_id = ? AND po.seller_id = ?`,
    [orderId, sellerId]
  );
  if (found.length === 0) return undefined;
  const order = found[0];
  const [lines] = await db.execute(
    `SELECT oi.item_id, oi.listing_id, oi.quantity, oi.unit_price, oi.line_status, oi.decline_reason,
            oi.rent_start, oi.rent_end, i.item_name, i.unit, i.is_rentable
       FROM OrderItems oi JOIN Items i ON i.item_id = oi.item_id
      WHERE oi.order_id = ?
      ORDER BY i.item_name`,
    [order.order_id]
  );
  const [extensions] = await db.execute(
    'SELECT * FROM RentalExtensions WHERE order_id = ? ORDER BY requested_at, extension_id', [order.order_id]);
  const saved = attachExtensions(lines.map(savedLine), extensions);
  const isRental = saved.some((l) => l.isRental);
  const [ratings] = await db.execute('SELECT stars, comment, created_at FROM Ratings WHERE order_id = ?', [order.order_id]);
  return {
    ...order,
    rating: ratings[0], // the buyer's rating, once the order is finished and rated
    lines: saved,
    isRental,
    isPending: order.order_status === 'Pending',
    canDispatch: order.order_status === 'Accepted',
    canReturn: isRental && order.order_status === 'On site',
    nextStatus: isRental ? 'On site' : 'Dispatched',
    contactShared: CONTACT_SHARED.includes(order.order_status),
    orderedCents: saved.reduce((sum, l) => sum + l.lineCents, 0),
  };
}

// The answer form keeps what the seller chose when something was wrong (decision_<item_id>, reason_<item_id>).
// Without anything typed yet, every line starts as "accept".
// decliningExtension: the extension request that shows its "reason" field.
function withTyped(sale, typed = {}, decliningExtension = null) {
  return {
    ...sale,
    lines: sale.lines.map((l) => ({
      ...l,
      declineExtensionForm: Boolean(l.pendingExtension && l.pendingExtension.extension_id === decliningExtension),
      declineChosen: typed[`decision_${l.item_id}`] === 'decline',
      typedReason: typed[`reason_${l.item_id}`] ?? '',
    })),
  };
}

// Send the order part of the page (#sale) after an HTMX action, with a message.
async function renderSale(req, res, orderId, opts = {}) {
  const sale = await loadSale(req.user.user_id, orderId);
  if (!sale) return res.send('<div class="alert alert-danger" role="alert">That order no longer exists.</div>');
  const [[{ waiting }]] = await db.execute(
    "SELECT COUNT(*) AS waiting FROM PurchaseOrders WHERE seller_id = ? AND order_status = 'Pending'", [req.user.user_id]);
  res.render('partials/sale-detail', {
    layout: false,
    sale: withTyped(sale, opts.typed, opts.decliningExtension),
    newSalesCount: Number(waiting), // the number on the Orders tab (sent out of band)
    typed: opts.typed || {},
    minPlanned: dayText(today()),
    reasonMax: REASON_MAX,
    noteMax: NOTE_MAX,
    message: opts.message,
    error: opts.error,
  });
}

const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('Sales error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// The list (full page) and the filter buttons (HTMX: only the list part).
router.get('/', safe(async (req, res) => {
  const data = await loadSales(req.user.user_id, req.query.filter, req.get('HX-Request') ? req.query.q : '', req.query.page);
  if (req.get('HX-Request')) return res.render('partials/sale-list', { layout: false, ...data });
  res.render('sales/index', { title: 'Orders', ...data });
}));

// One order (full page).
router.get('/:id(\\d+)', safe(async (req, res) => {
  const sale = await loadSale(req.user.user_id, Number(req.params.id));
  if (!sale) return res.status(404).render('orders/missing', { title: 'Order not found', backLink: '/sales' });
  res.render('sales/show', {
    title: `Order #${sale.order_id}`, sale: withTyped(sale), typed: {}, minPlanned: dayText(today()), reasonMax: REASON_MAX, noteMax: NOTE_MAX,
  });
}));

// UPDATE: the seller's answer. Every line is accepted or declined (with a reason); one transaction:
// line answers, materials stock back for declined lines, new total, order status, notification for the Contractor.
router.post('/:id(\\d+)/answer', safe(async (req, res) => {
  const orderId = Number(req.params.id);
  const typed = req.body;
  const keepForm = (error) => renderSale(req, res, orderId, { error, typed });

  const conn = await db.getConnection();
  let result;
  try {
    await conn.beginTransaction();
    // FOR UPDATE: nobody else can change this order (e.g. the Contractor cancelling) while we answer.
    const [orders] = await conn.execute(
      `SELECT po.order_id, po.order_status, c.user_id AS buyer_id
         FROM PurchaseOrders po JOIN Contractors c ON c.contractor_id = po.contractor_id
        WHERE po.order_id = ? AND po.seller_id = ?
        FOR UPDATE`,
      [orderId, req.user.user_id]
    );
    const order = orders[0];
    if (!order) {
      await conn.rollback();
      return keepForm('That order no longer exists.');
    }
    if (order.order_status !== 'Pending') {
      await conn.rollback();
      return renderSale(req, res, orderId, { error: 'This order was already answered or cancelled.' });
    }
    const [rawLines] = await conn.execute(
      `SELECT oi.item_id, oi.listing_id, oi.quantity, oi.unit_price, oi.rent_start, oi.rent_end,
              i.item_name, i.unit, i.is_rentable
         FROM OrderItems oi JOIN Items i ON i.item_id = oi.item_id
        WHERE oi.order_id = ?`,
      [orderId]
    );
    const lines = rawLines.map(savedLine);

    // Check the answers: every line accepted or declined, a reason for each declined line.
    const answers = [];
    for (const line of lines) {
      const decision = typed[`decision_${line.item_id}`];
      const reason = String(typed[`reason_${line.item_id}`] ?? '').trim();
      if (decision !== 'accept' && decision !== 'decline') {
        await conn.rollback();
        return keepForm(`Please accept or decline "${line.item_name}".`);
      }
      if (decision === 'decline' && (!reason || reason.length > REASON_MAX)) {
        await conn.rollback();
        return keepForm(`Please give a reason for declining "${line.item_name}" (1 to ${REASON_MAX} characters).`);
      }
      answers.push({ line, accepted: decision === 'accept', reason });
    }
    const acceptedCount = answers.filter((a) => a.accepted).length;

    // Materials need a planned delivery date when something is accepted (rentals have their own dates).
    const isRental = lines.some((l) => l.isRental);
    let planned = null;
    if (acceptedCount > 0 && !isRental) {
      const day = dayNumber(typed.planned_date);
      if (day === null || day < today() || day > today() + PLAN_DAYS_MAX) {
        await conn.rollback();
        return keepForm(`Please choose a planned delivery date from today to ${PLAN_DAYS_MAX} days ahead.`);
      }
      planned = typed.planned_date;
    }
    const sellerNote = String(typed.seller_note ?? '').trim();
    if (sellerNote.length > NOTE_MAX) {
      await conn.rollback();
      return keepForm(`The message can have at most ${NOTE_MAX} characters.`);
    }

    // Save the answer of every line; a declined line gives its stock back to the listing.
    for (const a of answers) {
      await conn.execute(
        'UPDATE OrderItems SET line_status = ?, decline_reason = ? WHERE order_id = ? AND item_id = ?',
        [a.accepted ? 'Accepted' : 'Declined', a.accepted ? null : a.reason, orderId, a.line.item_id]
      );
      if (!a.accepted && a.line.listing_id && !a.line.isRental) { // rentals never took stock
        await conn.execute('UPDATE Listings SET stock = stock + ? WHERE listing_id = ?', [a.line.quantity, a.line.listing_id]);
      }
    }
    // The new total: only the accepted lines. Nothing accepted = the order is Declined.
    const totalCents = answers.filter((a) => a.accepted).reduce((sum, a) => sum + a.line.lineCents, 0);
    const status = acceptedCount > 0 ? 'Accepted' : 'Declined';
    await conn.execute(
      `UPDATE PurchaseOrders
          SET order_status = ?, total_value = ?, planned_date = ?, seller_note = ?, answered_at = NOW()
        WHERE order_id = ?`,
      [status, totalCents / 100, planned, sellerNote || null, orderId]
    );

    let text;
    if (status === 'Declined') {
      text = `${req.user.company_name} declined your order #${orderId}.`;
    } else {
      text = `${req.user.company_name} accepted ${acceptedCount} of ${lines.length} `
        + `${lines.length === 1 ? 'product' : 'products'} of order #${orderId}. New total ${moneyText(totalCents)}`
        + `${planned ? `, planned delivery ${planned}` : ''}.`;
    }
    await notify(conn, order.buyer_id, text);
    await conn.commit();
    result = { status, acceptedCount, count: lines.length };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  const message = result.status === 'Declined'
    ? 'You declined the whole order.'
    : `You accepted ${result.acceptedCount} of ${result.count} ${result.count === 1 ? 'product' : 'products'}. The buyer was notified.`;
  await renderSale(req, res, orderId, { message });
}));

// UPDATE: the next step after accepting: Dispatched (materials are on their way) or On site (rental machine delivered).
router.post('/:id(\\d+)/dispatch', safe(async (req, res) => {
  const orderId = Number(req.params.id);
  const sale = await loadSale(req.user.user_id, orderId);
  if (!sale) return res.send('<div class="alert alert-danger" role="alert">That order no longer exists.</div>');
  if (!sale.canDispatch) return renderSale(req, res, orderId, { error: 'Only an accepted order can be marked like this.' });
  // "AND order_status = 'Accepted'": if the status changed in the meantime, nothing is updated.
  const [result] = await db.execute(
    "UPDATE PurchaseOrders SET order_status = ? WHERE order_id = ? AND seller_id = ? AND order_status = 'Accepted'",
    [sale.nextStatus, orderId, req.user.user_id]
  );
  if (result.affectedRows === 0) return renderSale(req, res, orderId, { error: 'The order changed in the meantime. Please check it again.' });
  await notify(db, sale.buyer_id, sale.isRental
    ? `${req.user.company_name}: the rental of order #${orderId} is on site.`
    : `${req.user.company_name} dispatched order #${orderId}. It is on its way to ${sale.delivery_address}.`);
  await renderSale(req, res, orderId, { message: `Order #${orderId} is now "${sale.nextStatus}". The buyer was notified.` });
}));

// ---------- Rentals: extensions and return ----------

// One Pending extension of this seller's order, locked (FOR UPDATE) until the end of the transaction.
async function lockExtension(conn, sellerId, orderId, extensionId) {
  const [rows] = await conn.execute(
    `SELECT e.*, po.order_status, c.user_id AS buyer_id, i.item_name
       FROM RentalExtensions e
       JOIN PurchaseOrders po ON po.order_id = e.order_id
       JOIN Contractors c ON c.contractor_id = po.contractor_id
       JOIN Items i ON i.item_id = e.item_id
      WHERE e.extension_id = ? AND e.order_id = ? AND po.seller_id = ?
      FOR UPDATE`,
    [extensionId, orderId, sellerId]
  );
  return rows[0];
}

// UPDATE: accept an extension: the line's end date moves and the extra days are added to the order total.
router.post('/:id(\\d+)/extensions/:extId(\\d+)/accept', safe(async (req, res) => {
  const orderId = Number(req.params.id);
  const conn = await db.getConnection();
  let ext;
  try {
    await conn.beginTransaction();
    ext = await lockExtension(conn, req.user.user_id, orderId, Number(req.params.extId));
    if (!ext || ext.status !== 'Pending' || !['Accepted', 'On site'].includes(ext.order_status)) {
      await conn.rollback();
      return renderSale(req, res, orderId, { error: 'This extension request was already answered or the rental has ended.' });
    }
    // Double-booking check for the extra days: the machine may have been booked by someone else since the request.
    const [[booked]] = await conn.execute(
      `SELECT l.listing_id, l.stock, oi.quantity
         FROM OrderItems oi JOIN Listings l ON l.listing_id = oi.listing_id
        WHERE oi.order_id = ? AND oi.item_id = ? FOR UPDATE`, // FOR UPDATE: two answers for one listing wait for each other
      [orderId, ext.item_id]
    );
    if (booked) {
      const free = await checkRental(conn, booked, Number(booked.quantity), dayNumber(isoDay(ext.old_end)) + 1, dayNumber(isoDay(ext.new_end)), true);
      if (!free.fits) {
        await conn.rollback();
        return renderSale(req, res, orderId, { error: `You can't accept this extension: ${free.text} Decline it, or ask the buyer for another end date.` });
      }
    }
    // "AND rent_end = old_end": only if the end date is still the one the request was made for.
    const [moved] = await conn.execute(
      'UPDATE OrderItems SET rent_end = ? WHERE order_id = ? AND item_id = ? AND rent_end = ?',
      [ext.new_end, orderId, ext.item_id, ext.old_end]
    );
    if (moved.affectedRows === 0) {
      await conn.rollback();
      return renderSale(req, res, orderId, { error: 'The rental period changed in the meantime.' });
    }
    await conn.execute('UPDATE PurchaseOrders SET total_value = total_value + ? WHERE order_id = ?', [ext.extra_value, orderId]);
    await conn.execute("UPDATE RentalExtensions SET status = 'Accepted', answered_at = NOW() WHERE extension_id = ?", [ext.extension_id]);
    await notify(conn, ext.buyer_id,
      `${req.user.company_name} accepted your extension of "${ext.item_name}" (order #${orderId}) until ${isoDay(ext.new_end)}.`);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  await renderSale(req, res, orderId, { message: `Extension of "${ext.item_name}" accepted. The order total went up by ${moneyText(Math.round(Number(ext.extra_value) * 100))}.` });
}));

// Show the "reason for declining" field for one extension request.
router.get('/:id(\\d+)/extensions/:extId(\\d+)/decline', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/sales/${req.params.id}`);
  await renderSale(req, res, Number(req.params.id), { decliningExtension: Number(req.params.extId) });
}));

// UPDATE: decline an extension (with a reason; the rental keeps its end date).
router.post('/:id(\\d+)/extensions/:extId(\\d+)/decline', safe(async (req, res) => {
  const orderId = Number(req.params.id);
  const extId = Number(req.params.extId);
  const reason = String(req.body.reason ?? '').trim();
  if (!reason || reason.length > REASON_MAX) {
    return renderSale(req, res, orderId, { error: `Please give a reason (1 to ${REASON_MAX} characters).`, decliningExtension: extId });
  }
  const conn = await db.getConnection();
  let ext;
  try {
    await conn.beginTransaction();
    ext = await lockExtension(conn, req.user.user_id, orderId, extId);
    if (!ext || ext.status !== 'Pending') {
      await conn.rollback();
      return renderSale(req, res, orderId, { error: 'This extension request was already answered.' });
    }
    await conn.execute(
      "UPDATE RentalExtensions SET status = 'Declined', decline_reason = ?, answered_at = NOW() WHERE extension_id = ?",
      [reason, ext.extension_id]
    );
    await notify(conn, ext.buyer_id,
      `${req.user.company_name} declined your extension of "${ext.item_name}" (order #${orderId}): ${reason}`);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  await renderSale(req, res, orderId, { message: `Extension of "${ext.item_name}" declined.` });
}));

// UPDATE: the machines came back (On site -> Returned). Their days are free again;
// extension requests still waiting are declined.
router.post('/:id(\\d+)/return', safe(async (req, res) => {
  const orderId = Number(req.params.id);
  const conn = await db.getConnection();
  let buyerId;
  try {
    await conn.beginTransaction();
    const [orders] = await conn.execute(
      `SELECT po.order_status, c.user_id AS buyer_id
         FROM PurchaseOrders po JOIN Contractors c ON c.contractor_id = po.contractor_id
        WHERE po.order_id = ? AND po.seller_id = ? FOR UPDATE`,
      [orderId, req.user.user_id]
    );
    if (orders.length === 0 || orders[0].order_status !== 'On site') {
      await conn.rollback();
      return renderSale(req, res, orderId, { error: 'Only a rental that is on site can be marked as returned.' });
    }
    buyerId = orders[0].buyer_id;
    // Nothing to give back: a rental's stock is the fleet. The order's status 'Returned' frees its days.
    await conn.execute(
      "UPDATE RentalExtensions SET status = 'Declined', decline_reason = 'The machine was returned.', answered_at = NOW() WHERE order_id = ? AND status = 'Pending'",
      [orderId]
    );
    await conn.execute("UPDATE PurchaseOrders SET order_status = 'Returned' WHERE order_id = ?", [orderId]);
    await notify(conn, buyerId, `${req.user.company_name}: the rental of order #${orderId} was returned. Thank you!`);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  await renderSale(req, res, orderId, { message: `Order #${orderId} is returned. The machines are available again in your listings.` });
}));

module.exports = router;
