// Orders for a Contractor: checkout (the cart becomes one purchase order per seller) and "My orders".
// app.js only lets Contractors in, so req.user is always the buyer here.
const express = require('express');
const db = require('../db');
const { countCart, loadCartRows, groupCart, problemFor } = require('../lib/cart');
const {
  checkPeriod, savedLine, attachExtensions, extensionCents, CONTACT_SHARED, RENTAL_DAYS_MAX, dayNumber, dayText, isoDay,
} = require('../lib/orders');
const { notify } = require('../lib/notify');
const { checkRental } = require('../lib/availability');
const { remindersFor } = require('../lib/reminders');
const { isProfessional } = require('../lib/plans');
const { pageNumber, buildPager, searchPattern } = require('../lib/pager');

const router = express.Router();
const NOTE_MAX = 500;
const COMMENT_MAX = 500; // Ratings.comment is VARCHAR(500)

const moneyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const moneyText = (cents) => moneyFormat.format(cents / 100);

// Runs before every route here: the Contractor's own contractor_id (Projects and orders use it).
router.use(async (req, res, next) => {
  try {
    const [rows] = await db.execute('SELECT contractor_id FROM Contractors WHERE user_id = ?', [req.user.user_id]);
    req.contractorId = rows[0] ? rows[0].contractor_id : 0;
    next();
  } catch (err) {
    next(err);
  }
});

// Projects an order can go to: the Contractor's own, not completed yet.
async function loadProjects(contractorId, selectedId) {
  const [rows] = await db.execute(
    `SELECT proj_id, proj_name, proj_address FROM Projects
      WHERE contractor_id = ? AND (proj_phase IS NULL OR proj_phase <> 'Completed')
      ORDER BY proj_name`,
    [contractorId]
  );
  return rows.map((p) => ({ ...p, selected: p.proj_id === selectedId }));
}

// Everything the checkout page needs: the cart (rental dates included) and what the Contractor typed (body).
async function checkoutData(req, rows, body = {}) {
  const itemIds = rows.map((r) => r.item_id);
  return {
    ...groupCart(rows),
    reminders: await isProfessional(db, req.user.user_id) ? await remindersFor(db, itemIds, itemIds) : [], // last chance: "Did you also need ...?"
    projects: await loadProjects(req.contractorId, Number(body.proj_id)),
    note: body.note ?? '',
    noteMax: NOTE_MAX,
  };
}

const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('Orders error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// ---------- Checkout ----------

// The checkout page. An empty cart or a cart with problems goes back to the Cart page.
router.get('/checkout', safe(async (req, res) => {
  const rows = await loadCartRows(db, req.user.user_id);
  if (rows.length === 0 || rows.some(problemFor)) return res.redirect('/cart');
  res.render('orders/checkout', { title: 'Checkout', ...(await checkoutData(req, rows)) });
}));

// Live update while the Contractor fills in the form. A changed rental period is saved in the cart
// (the cart keeps the dates, the order copies them); nothing is ordered here.
router.post('/checkout/preview', safe(async (req, res) => {
  let rows = await loadCartRows(db, req.user.user_id);
  let error = null;
  for (const row of rows.filter((r) => Number(r.is_rentable))) {
    const startText = req.body[`start_${row.cart_item_id}`];
    const endText = req.body[`end_${row.cart_item_id}`];
    if (startText === undefined || endText === undefined) continue;
    const check = checkPeriod(startText, endText, row.lead_days);
    if (check.error) {
      error = `"${row.item_name}": ${check.error}`;
    } else {
      await db.execute('UPDATE CartItems SET rent_start = ?, rent_end = ? WHERE cart_item_id = ? AND buyer_id = ?',
        [startText, endText, row.cart_item_id, req.user.user_id]);
    }
  }
  rows = await loadCartRows(db, req.user.user_id); // read again: the new dates change the totals
  res.render('partials/checkout-form', { layout: false, ...(await checkoutData(req, rows, req.body)), error });
}));

// CREATE: place the orders. Everything happens in one transaction: if anything is wrong, nothing is saved.
router.post('/', safe(async (req, res) => {
  const showForm = async (rows, error) => res.render('partials/checkout-form', {
    layout: false, ...(await checkoutData(req, rows, req.body)), error,
  });

  // The project: one of the Contractor's own, not completed, with a site address to deliver to.
  const projId = Number(req.body.proj_id);
  const [projects] = await db.execute(
    `SELECT proj_id, proj_name, proj_address FROM Projects
      WHERE proj_id = ? AND contractor_id = ? AND (proj_phase IS NULL OR proj_phase <> 'Completed')`,
    [Number.isInteger(projId) ? projId : 0, req.contractorId]
  );
  const project = projects[0];
  const note = String(req.body.note ?? '').trim();

  const conn = await db.getConnection();
  const orders = []; // the new order numbers
  try {
    await conn.beginTransaction();
    // FOR UPDATE: lock the cart and the offers until COMMIT, so the stock we check is the stock we take.
    const rows = await loadCartRows(conn, req.user.user_id, true);
    const data = await checkoutData(req, rows, req.body);
    let error = null;
    if (rows.length === 0) error = 'Your cart is empty.';
    else if (!project) error = 'Please choose the project these products are for.';
    else if (!project.proj_address) error = `Project "${project.proj_name}" has no site address. Add one on the Projects page first.`;
    else if (note.length > NOTE_MAX) error = `The note can have at most ${NOTE_MAX} characters.`;
    else if (data.hasProblems) error = 'Please check the items marked in red (stock, minimum order, seller or rental dates).';
    // The total the Contractor saw on the page must still be the total now (a seller may have changed a price).
    else if (Number(req.body.expected_total) !== data.totalCents) {
      error = `A price changed while you were ordering. The new total is ${moneyText(data.totalCents)}. Please check and order again.`;
    }
    if (error) {
      await conn.rollback();
      return showForm(rows, error);
    }

    // One order per seller.
    for (const group of data.groups) {
      const [result] = await conn.execute(
        `INSERT INTO PurchaseOrders (contractor_id, seller_id, proj_id, delivery_address, order_date, ordered_at,
                                     order_status, total_value, note)
         VALUES (?, ?, ?, ?, CURDATE(), NOW(), 'Pending', ?, ?)`,
        [req.contractorId, group.seller_id, project.proj_id, project.proj_address, group.subtotalCents / 100, note || null]
      );
      const orderId = result.insertId;
      for (const line of group.items) {
        // The price is copied into the order: if the seller changes the listing later, this order keeps its price.
        await conn.execute(
          `INSERT INTO OrderItems (order_id, item_id, listing_id, quantity, unit_price, discount_rate, line_status,
                                   rent_start, rent_end)
           VALUES (?, ?, ?, ?, ?, 0, 'Pending', ?, ?)`,
          [orderId, line.item_id, line.listing_id, line.quantity, line.price,
            line.period ? line.period.startText : null, line.period ? line.period.endText : null]
        );
        // Materials: reserve the stock now; it goes back if the seller declines the line or the order is cancelled.
        // Rentals keep their stock (the fleet): the booked days block the machines instead (lib/availability.js).
        if (!Number(line.is_rentable)) {
          await conn.execute('UPDATE Listings SET stock = stock - ? WHERE listing_id = ?', [line.quantity, line.listing_id]);
        }
      }
      await notify(conn, group.seller_id,
        `New order #${orderId} from ${req.user.company_name}: ${group.items.length} ${group.items.length === 1 ? 'product' : 'products'}, `
        + `${moneyText(group.subtotalCents)}, for delivery to ${project.proj_address}.`);
      orders.push(orderId);
    }
    await conn.execute('DELETE FROM CartItems WHERE buyer_id = ?', [req.user.user_id]);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  // HX-Redirect: HTMX loads this page as a whole (the menu's cart badge becomes 0 too).
  res.set('HX-Redirect', `/orders?placed=${orders.length}`).send('');
}));

// ---------- My orders ----------

// The filter buttons. The status lists are fixed pieces of SQL, never text from the request.
const PAGE_SIZE = 10;
const FILTERS = {
  all: { label: 'All', statuses: null },
  new: { label: 'Waiting for seller', statuses: ['Pending'] },
  active: { label: 'In progress', statuses: ['Accepted', 'Dispatched', 'On site'] },
  done: { label: 'Finished', statuses: ['Delivered', 'Returned'] },
  stopped: { label: 'Declined / cancelled', statuses: ['Declined', 'Cancelled'] },
};
const inList = (statuses) => statuses.map((st) => `'${st}'`).join(', ');

// READ: one page of the Contractor's orders placed in the app (newest first) for a filter and a search.
// The search finds an order number ("33512" or "#33512"), a seller, a project or a product in the order.
// Also the count for every filter button, and whether the Contractor has any order at all.
async function loadMyOrders(contractorId, rawQuery, rawFilter, rawPage) {
  const { q, like } = searchPattern(rawQuery);
  const number = /^#?\d+$/.test(q) ? Number(q.replace('#', '')) : 0;
  const filter = FILTERS[rawFilter] ? rawFilter : 'all';
  const from = `FROM PurchaseOrders po
       JOIN Users u ON u.user_id = po.seller_id
       LEFT JOIN Projects p ON p.proj_id = po.proj_id
      WHERE po.contractor_id = ? AND po.seller_id IS NOT NULL`;
  const search = `(? = '' OR po.order_id = ? OR u.company_name LIKE ? OR p.proj_name LIKE ?
        OR EXISTS (SELECT 1 FROM OrderItems oi JOIN Items i ON i.item_id = oi.item_id
                    WHERE oi.order_id = po.order_id AND i.item_name LIKE ?))`;
  const args = [contractorId, q, number, like, like, like];

  // One query counts every filter at once (SUM of true/false = how many rows are true).
  const countSql = Object.entries(FILTERS)
    .map(([key, f]) => `SUM(${f.statuses ? `po.order_status IN (${inList(f.statuses)})` : 'TRUE'}) AS count_${key}`)
    .join(', ');
  const [[counts]] = await db.execute(`SELECT ${countSql} ${from} AND ${search}`, args);
  const [[any]] = await db.execute(
    'SELECT COUNT(*) AS n FROM PurchaseOrders WHERE contractor_id = ? AND seller_id IS NOT NULL', [contractorId]);

  const matches = Number(counts[`count_${filter}`] || 0);
  const totalPages = Math.max(1, Math.ceil(matches / PAGE_SIZE));
  const page = pageNumber(rawPage, totalPages);
  const offset = (page - 1) * PAGE_SIZE;
  const statusWhere = FILTERS[filter].statuses ? `po.order_status IN (${inList(FILTERS[filter].statuses)})` : 'TRUE';

  const [orders] = await db.execute(
    `SELECT po.order_id, po.ordered_at, po.order_status, po.total_value, po.delivery_address,
            u.user_id AS seller_id, u.company_name AS seller_name, u.account_type AS seller_type, p.proj_name,
            (SELECT COUNT(*) FROM OrderItems oi WHERE oi.order_id = po.order_id) AS line_count
       ${from} AND ${search} AND ${statusWhere}
      ORDER BY po.ordered_at DESC, po.order_id DESC
      LIMIT ${PAGE_SIZE} OFFSET ${offset}`,
    args
  );
  return {
    q,
    filter,
    page,
    hasAny: Number(any.n) > 0,
    matchCount: matches,
    fromRow: offset + 1,
    toRow: offset + orders.length,
    pager: buildPager(page, totalPages),
    filters: Object.entries(FILTERS).map(([key, f]) => ({
      key, label: f.label, count: Number(counts[`count_${key}`] || 0), active: key === filter,
    })),
    orders: orders.map((o) => ({ ...o, isRental: o.seller_type === 'Rental' })),
  };
}

// READ: My orders (full page).
router.get('/', safe(async (req, res) => {
  const placed = Number.parseInt(req.query.placed, 10);
  res.render('orders/index', {
    title: 'My orders',
    ...(await loadMyOrders(req.contractorId, '', req.query.filter, 1)),
    cartCount: await countCart(db, req.user.user_id),
    message: placed > 0
      ? `${placed === 1 ? 'Your order was' : `${placed} orders were`} sent. The ${placed === 1 ? 'seller' : 'sellers'} will accept or decline each product.`
      : null,
  });
}));

// READ: search, filter buttons and pages: only the results part.
router.get('/results', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/orders');
  res.render('partials/order-results', {
    layout: false, ...(await loadMyOrders(req.contractorId, req.query.q, req.query.filter, req.query.page)),
  });
}));

// READ: one of the Contractor's own orders with its lines and rental extensions; undefined for someone else's order.
async function loadOrder(contractorId, orderId) {
  const [found] = await db.execute(
    `SELECT po.order_id, po.ordered_at, po.answered_at, po.order_status, po.total_value, po.delivery_address, po.note,
            po.planned_date, po.seller_note, po.proj_id,
            u.user_id AS seller_id, u.company_name AS seller_name, u.account_type AS seller_type,
            u.email AS seller_email, u.phone AS seller_phone, p.proj_name
       FROM PurchaseOrders po
       JOIN Users u ON u.user_id = po.seller_id
       LEFT JOIN Projects p ON p.proj_id = po.proj_id
      WHERE po.order_id = ? AND po.contractor_id = ?`,
    [orderId, contractorId]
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
  const running = isRental && ['Accepted', 'On site'].includes(order.order_status);
  const [ratings] = await db.execute(
    'SELECT stars, comment, created_at, updated_at FROM Ratings WHERE order_id = ?', [order.order_id]);
  // Documents of the project that belong to this order (e.g. its delivery receipt).
  const [documents] = await db.execute(
    'SELECT doc_id, doc_type, title FROM ProjectDocumentation WHERE order_id = ? ORDER BY uploaded_at, doc_id',
    [order.order_id]
  );
  return {
    ...order,
    documents,
    isRental,
    rating: ratings[0], // undefined until the Contractor rates
    canRate: ['Delivered', 'Returned'].includes(order.order_status), // only finished orders are rated
    contactShared: CONTACT_SHARED.includes(order.order_status),
    canCancel: order.order_status === 'Pending',
    canReceive: !isRental && ['Accepted', 'Dispatched'].includes(order.order_status),
    lines: saved.map((l) => ({
      ...l,
      // A running rental line can be extended once the previous request is answered.
      canExtend: running && l.line_status === 'Accepted' && !l.pendingExtension,
    })),
  };
}

// Send the order part of the page (#order) after an HTMX action. extendItem: show that line's extension form.
async function renderOrder(req, res, orderId, opts = {}) {
  const order = await loadOrder(req.contractorId, orderId);
  if (!order) return res.send('<div class="alert alert-danger" role="alert">That order no longer exists.</div>');
  res.render('partials/order-detail', {
    layout: false, ...orderView(order, opts.extendItem, opts.editRating, opts.typedRating), message: opts.message, error: opts.error,
  });
}

// What the order template needs; the line being extended gets its form (earliest new end = the day after the end).
// The rating form is open when the order is finished and not rated yet, or when the Contractor clicks "Change".
// typedRating: what was typed when something was wrong.
function orderView(order, extendItem, editRating = false, typedRating = null) {
  const current = typedRating || order.rating || {};
  return {
    commentMax: COMMENT_MAX,
    ratingForm: order.canRate && (!order.rating || editRating),
    starOptions: [5, 4, 3, 2, 1].map((n) => ({ n, checked: Number(current.stars) === n })), // 5..1: see .star-input in style.css
    ratingComment: current.comment ?? '',
    order: {
      ...order,
      lines: order.lines.map((l) => (l.item_id === extendItem && l.canExtend
        ? { ...l, extending: true, minNewEnd: dayText(dayNumber(isoDay(l.rent_end)) + 1) }
        : l)),
    },
  };
}

// READ: one order (full page).
router.get('/:id(\\d+)', safe(async (req, res) => {
  const order = await loadOrder(req.contractorId, Number(req.params.id));
  if (!order) return res.status(404).render('orders/missing', { title: 'Order not found' });
  if (req.get('HX-Request')) return res.render('partials/order-detail', { layout: false, ...orderView(order) }); // "Cancel" of a form
  res.render('orders/show', { title: `Order #${order.order_id}`, ...orderView(order) });
}));

// UPDATE: cancel an order the seller has not answered yet. The reserved stock goes back to the listings.
router.post('/:id(\\d+)/cancel', safe(async (req, res) => {
  const orderId = Number(req.params.id);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // FOR UPDATE: the seller can't answer while we cancel (and the other way round).
    const [orders] = await conn.execute(
      'SELECT order_id, order_status, seller_id FROM PurchaseOrders WHERE order_id = ? AND contractor_id = ? FOR UPDATE',
      [orderId, req.contractorId]
    );
    if (orders.length === 0 || orders[0].order_status !== 'Pending') {
      await conn.rollback();
      return renderOrder(req, res, orderId, { error: 'Only an order the seller has not answered yet can be cancelled.' });
    }
    const [lines] = await conn.execute(
      `SELECT oi.listing_id, oi.quantity FROM OrderItems oi JOIN Items i ON i.item_id = oi.item_id
        WHERE oi.order_id = ? AND NOT i.is_rentable`, [orderId]); // rentals never took stock: their days are free again
    for (const line of lines) {
      if (line.listing_id) await conn.execute('UPDATE Listings SET stock = stock + ? WHERE listing_id = ?', [line.quantity, line.listing_id]);
    }
    await conn.execute("UPDATE PurchaseOrders SET order_status = 'Cancelled' WHERE order_id = ?", [orderId]);
    await notify(conn, orders[0].seller_id, `${req.user.company_name} cancelled order #${orderId}. The stock is back in your listings.`);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  await renderOrder(req, res, orderId, { message: `Order #${orderId} was cancelled.` });
}));

// UPDATE: the materials arrived (Accepted or Dispatched -> Delivered).
router.post('/:id(\\d+)/received', safe(async (req, res) => {
  const orderId = Number(req.params.id);
  const order = await loadOrder(req.contractorId, orderId);
  if (!order) return res.send('<div class="alert alert-danger" role="alert">That order no longer exists.</div>');
  if (!order.canReceive) return renderOrder(req, res, orderId, { error: 'This order can\'t be confirmed as received now.' });
  // The status in WHERE: if it changed in the meantime, nothing is updated.
  const [result] = await db.execute(
    "UPDATE PurchaseOrders SET order_status = 'Delivered' WHERE order_id = ? AND order_status IN ('Accepted', 'Dispatched')",
    [orderId]
  );
  if (result.affectedRows === 0) return renderOrder(req, res, orderId, { error: 'The order changed in the meantime. Please check it again.' });
  await notify(db, order.seller_id, `${req.user.company_name} received order #${orderId}.`);
  await renderOrder(req, res, orderId, { message: `Order #${orderId} is marked as delivered.` });
}));

// Show the rating form again to change a rating.
router.get('/:id(\\d+)/rating/edit', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/orders/${req.params.id}`);
  await renderOrder(req, res, Number(req.params.id), { editRating: true });
}));

// CREATE or UPDATE the rating of a finished order (one rating per order: the UNIQUE order_id decides).
router.post('/:id(\\d+)/rating', safe(async (req, res) => {
  const orderId = Number(req.params.id);
  const order = await loadOrder(req.contractorId, orderId);
  if (!order) return res.send('<div class="alert alert-danger" role="alert">That order no longer exists.</div>');
  if (!order.canRate) return renderOrder(req, res, orderId, { error: 'You can rate an order after it is delivered or returned.' });
  const stars = Number(req.body.stars);
  const comment = String(req.body.comment ?? '').trim();
  const typedRating = { stars: req.body.stars, comment };
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    return renderOrder(req, res, orderId, { error: 'Please choose 1 to 5 stars.', editRating: true, typedRating });
  }
  if (comment.length > COMMENT_MAX) {
    return renderOrder(req, res, orderId, { error: `The comment can have at most ${COMMENT_MAX} characters.`, editRating: true, typedRating });
  }
  const changing = Boolean(order.rating);
  await db.execute(
    `INSERT INTO Ratings (order_id, seller_id, contractor_id, stars, comment) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE stars = ?, comment = ?, updated_at = NOW()`,
    [orderId, order.seller_id, req.contractorId, stars, comment || null, stars, comment || null]
  );
  await notify(db, order.seller_id,
    `${req.user.company_name} ${changing ? 'changed the rating of' : 'rated'} order #${orderId}: ${stars} ${stars === 1 ? 'star' : 'stars'}.`);
  await renderOrder(req, res, orderId, { message: changing ? 'Your rating was changed.' : 'Thank you for rating this seller.' });
}));

// Show the extension form for one rental line.
router.get('/:id(\\d+)/extend/:itemId(\\d+)', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/orders/${req.params.id}`);
  await renderOrder(req, res, Number(req.params.id), { extendItem: Number(req.params.itemId) });
}));

// CREATE: ask the Rental partner to keep a machine longer (a new, later end date).
router.post('/:id(\\d+)/extend/:itemId(\\d+)', safe(async (req, res) => {
  const orderId = Number(req.params.id);
  const itemId = Number(req.params.itemId);
  const order = await loadOrder(req.contractorId, orderId);
  if (!order) return res.send('<div class="alert alert-danger" role="alert">That order no longer exists.</div>');
  const line = order.lines.find((l) => l.item_id === itemId);
  if (!line || !line.canExtend) {
    return renderOrder(req, res, orderId, { error: 'This rental can\'t be extended now (maybe a request is already waiting).' });
  }
  const oldEnd = dayNumber(isoDay(line.rent_end));
  const newEnd = dayNumber(req.body.new_end);
  const start = dayNumber(isoDay(line.rent_start));
  if (newEnd === null || newEnd <= oldEnd) {
    return renderOrder(req, res, orderId, { error: `Please choose an end date after ${dayText(oldEnd)}.`, extendItem: itemId });
  }
  if (newEnd - start + 1 > RENTAL_DAYS_MAX) {
    return renderOrder(req, res, orderId, { error: `A rental can last at most ${RENTAL_DAYS_MAX} days.`, extendItem: itemId });
  }
  // Double-booking check for the extra days only (another contractor may have booked the machine after us).
  const [[listing]] = await db.execute('SELECT listing_id, stock FROM Listings WHERE listing_id = ?', [line.listing_id]);
  if (listing) {
    const free = await checkRental(db, listing, line.quantity, oldEnd + 1, newEnd);
    if (!free.fits) return renderOrder(req, res, orderId, { error: `Not possible: ${free.text}`, extendItem: itemId });
  }
  const extraCents = extensionCents(line, oldEnd, newEnd);
  await db.execute(
    'INSERT INTO RentalExtensions (order_id, item_id, old_end, new_end, extra_value) VALUES (?, ?, ?, ?, ?)',
    [orderId, itemId, dayText(oldEnd), dayText(newEnd), extraCents / 100]
  );
  const extraDays = newEnd - oldEnd;
  await notify(db, order.seller_id,
    `${req.user.company_name} asks to extend "${line.item_name}" (order #${orderId}) until ${dayText(newEnd)}: `
    + `${extraDays} more ${extraDays === 1 ? 'day' : 'days'}, ${moneyText(extraCents)}.`);
  await renderOrder(req, res, orderId, {
    message: `Extension asked: ${extraDays} more ${extraDays === 1 ? 'day' : 'days'} for ${moneyText(extraCents)}. The rental partner will answer.`,
  });
}));

module.exports = router;
