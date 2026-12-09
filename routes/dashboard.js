// Dashboard: the first page after login. A read-only overview for each account type:
// the account's details, a few numbers ("tiles"), quick buttons and the latest notifications.
const express = require('express');
const db = require('../db');
const { requireLogin } = require('../middleware/auth');
const { adminCounts } = require('../middleware/admin');
const { loadSummary } = require('../lib/commission');
const { STATUS_GROUPS, CONTACT_SHARED } = require('../lib/orders');
const { engineerOf, engineerProjects } = require('../lib/site-engineers');

const router = express.Router();
const NOTIFICATIONS_SHOWN = 5; // latest notifications on the dashboard

// "$1,234.50", the same format as the {{money}} helper in app.js (here the text is built in JavaScript).
const moneyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const moneyText = (value) => moneyFormat.format(Number(value));
const toCents = (price) => Math.round(Number(price) * 100); // money is added up in cents, like in the cart
const word = (count, one, many) => (Number(count) === 1 ? one : many);
const count = (n, one, many) => `${n} ${word(n, one, many)}`;
const FOUR_TILES = 'col-md-6 col-xl-3'; // four tiles in one row on a wide screen

// Status lists into SQL: they come from lib/orders.js, never from the request.
const inList = (statuses) => statuses.map((st) => `'${st}'`).join(', ');
const OPEN = [...STATUS_GROUPS.new, ...STATUS_GROUPS.active]; // Pending, Accepted, Dispatched, On site
const FINISHED = ['Delivered', 'Returned'];

// The latest orders placed through Project Flow, for the table under the tiles.
// who: 'contractor' (the Contractor's orders, showing the seller) or 'seller' (orders received, showing the buyer).
async function latestOrders(who, id) {
  const [rows] = await db.execute(
    `SELECT po.order_id, po.ordered_at, po.order_status, po.total_value,
            ${who === 'seller' ? 'buyer.company_name' : 'seller.company_name'} AS party
       FROM PurchaseOrders po
       JOIN Users seller ON seller.user_id = po.seller_id
       JOIN Contractors c ON c.contractor_id = po.contractor_id
       JOIN Users buyer ON buyer.user_id = c.user_id
      WHERE ${who === 'seller' ? 'po.seller_id' : 'po.contractor_id'} = ?
      ORDER BY po.ordered_at DESC, po.order_id DESC
      LIMIT 5`,
    [id]
  );
  return rows.map((r) => ({
    ...r,
    href: `${who === 'seller' ? '/sales' : '/orders'}/${r.order_id}`,
    isNew: who === 'seller' && r.order_status === 'Pending',
  }));
}

// ---------- Contractor: cart, projects and past purchases ----------
async function contractorData(user) {
  const [contractors] = await db.execute('SELECT contractor_id, role FROM Contractors WHERE user_id = ?', [user.user_id]);
  const contractorId = contractors[0] ? contractors[0].contractor_id : 0;
  const role = contractors[0] ? contractors[0].role : null; // e.g. "Site engineer" (chosen at sign up)

  const [cartRows] = await db.execute(
    `SELECT l.price, ci.quantity
       FROM CartItems ci JOIN Listings l ON l.listing_id = ci.listing_id
      WHERE ci.buyer_id = ?`,
    [user.user_id]
  );
  const cartCents = cartRows.reduce((sum, r) => sum + toCents(r.price) * r.quantity, 0);

  // COALESCE(..., 0): SUM of no rows is NULL; show 0 instead.
  const [[projects]] = await db.execute(
    `SELECT COUNT(*) AS total, COALESCE(SUM(proj_phase <> 'Completed'), 0) AS active
       FROM Projects WHERE contractor_id = ?`,
    [contractorId]
  );

  // Orders placed through Project Flow (they have a seller): what is open, and what waits for the Contractor
  // (confirm that a dispatched delivery arrived; rate a finished order).
  const [[orders]] = await db.execute(
    `SELECT COALESCE(SUM(order_status IN (${inList(OPEN)})), 0) AS open,
            COALESCE(SUM(order_status = 'Pending'), 0) AS waiting,
            COALESCE(SUM(order_status = 'Dispatched'), 0) AS to_confirm,
            COALESCE(SUM(order_status IN (${inList(FINISHED)})
                         AND NOT EXISTS (SELECT 1 FROM Ratings r WHERE r.order_id = po.order_id)), 0) AS to_rate,
            COALESCE(SUM(order_status IN (${inList(CONTACT_SHARED)})), 0) AS bought,
            COALESCE(SUM(IF(order_status IN (${inList(CONTACT_SHARED)}), total_value, 0)), 0) AS spent
       FROM PurchaseOrders po WHERE contractor_id = ? AND seller_id IS NOT NULL`,
    [contractorId]
  );
  // Earlier purchases come from the source data (the ETL loaded them as PurchaseOrders, without a seller).
  const [[history]] = await db.execute(
    'SELECT COUNT(*) AS total FROM PurchaseOrders WHERE contractor_id = ? AND seller_id IS NULL', [contractorId]);
  const [historyOrders] = await db.execute(
    `SELECT po.order_date, po.order_status, po.total_value, oi.quantity, i.item_id, i.item_name, i.unit
       FROM PurchaseOrders po
       JOIN OrderItems oi ON oi.order_id = po.order_id
       JOIN Items i       ON i.item_id = oi.item_id
      WHERE po.contractor_id = ? AND po.seller_id IS NULL
      ORDER BY po.order_date DESC, po.order_id DESC
      LIMIT 5`,
    [contractorId]
  );

  const active = Number(projects.active);
  const open = Number(orders.open);
  const toConfirm = Number(orders.to_confirm);
  const toRate = Number(orders.to_rate);
  // What the Contractor should do first; otherwise what is waiting for the sellers.
  const todo = [
    toConfirm && `${toConfirm} to confirm received`,
    toRate && `${toRate} to rate`,
    Number(orders.waiting) && `${orders.waiting} waiting for sellers`,
  ].filter(Boolean);
  const bought = Number(orders.bought);
  const historyCount = Number(history.total);
  return {
    tiles: [
      { label: 'Open orders', value: open, unit: word(open, 'order', 'orders'),
        note: todo.length ? todo.join(' · ') : 'Nothing open right now', link: '/orders', alert: toConfirm + toRate > 0 },
      { label: 'In your cart', value: cartRows.length, unit: word(cartRows.length, 'offer', 'offers'),
        note: cartRows.length ? `Total ${moneyText(cartCents / 100)}` : 'Compare offers and add them', link: '/cart' },
      { label: 'Active projects', value: active, unit: word(active, 'project', 'projects'),
        note: `${projects.total} in total`, link: '/projects' },
      { label: 'Total bought', text: moneyText(orders.spent), money: true,
        note: `${count(bought, 'order', 'orders')} on Project Flow${historyCount ? ` · ${historyCount} earlier` : ''}`, link: '/orders' },
    ],
    tileCol: FOUR_TILES,
    quickLinks: [
      { label: 'Browse categories', href: '/categories', primary: true },
      { label: 'Open cart', href: '/cart' },
      { label: 'My orders', href: '/orders' },
      { label: 'My projects', href: '/projects' },
    ],
    latest: await latestOrders('contractor', contractorId),
    role,
    latestTitle: 'Your latest orders',
    latestParty: 'Seller',
    latestAll: '/orders',
    historyOrders,
  };
}

// ---------- Supplier / Rental partner: products, buyers' interest, verification ----------
async function sellerData(user) {
  const [[listings]] = await db.execute(
    `SELECT COUNT(*) AS total, COALESCE(SUM(stock > 0), 0) AS on_sale, COALESCE(SUM(stock = 0), 0) AS sold_out
       FROM Listings WHERE seller_id = ?`,
    [user.user_id]
  );
  const [[{ buyers }]] = await db.execute(
    `SELECT COUNT(DISTINCT ci.buyer_id) AS buyers
       FROM CartItems ci JOIN Listings l ON l.listing_id = ci.listing_id
      WHERE l.seller_id = ?`,
    [user.user_id]
  );
  const [[{ waiting }]] = await db.execute(
    'SELECT COUNT(*) AS waiting FROM Items WHERE listed_by = ? AND is_reviewed = FALSE', [user.user_id]);
  const [supplierRows] = await db.execute(
    'SELECT iso_certification, verification_status, review_note FROM Suppliers WHERE user_id = ?', [user.user_id]);
  const supplier = supplierRows[0]; // undefined for a Rental partner (they have no verification yet)
  // Orders received: new ones to answer first, then those in progress and finished.
  const [[orders]] = await db.execute(
    `SELECT COALESCE(SUM(order_status = 'Pending'), 0) AS new_orders,
            COALESCE(SUM(order_status IN (${inList(STATUS_GROUPS.active)})), 0) AS active,
            COALESCE(SUM(order_status IN (${inList(FINISHED)})), 0) AS finished
       FROM PurchaseOrders WHERE seller_id = ?`,
    [user.user_id]
  );
  // The rating buyers see next to every offer (the average of all ratings).
  const [[rating]] = await db.execute(
    'SELECT COUNT(*) AS ratings, AVG(stars) AS average FROM Ratings WHERE seller_id = ?', [user.user_id]);

  const onSale = Number(listings.on_sale);
  const newOrders = Number(orders.new_orders);
  const ratings = Number(rating.ratings);
  const tiles = [
    { label: 'New orders', value: newOrders, unit: 'to answer',
      note: `${orders.active} in progress · ${orders.finished} finished`, link: '/sales', alert: newOrders > 0 },
    ratings
      ? { label: 'Your rating', value: Number(rating.average).toFixed(1), unit: 'of 5 ★',
        note: `from ${count(ratings, 'rating', 'ratings')}`, link: `/sellers/${user.user_id}` }
      : { label: 'Your rating', text: 'No ratings yet', note: 'Buyers rate finished orders', link: `/sellers/${user.user_id}` },
    { label: 'On sale', value: onSale, unit: word(onSale, 'product', 'products'),
      note: `${listings.sold_out} sold out · in ${count(Number(buyers), "buyer's cart", "buyers' carts")}`, link: '/listings' },
  ];
  if (supplier) {
    const status = supplier.verification_status;
    let note = supplier.iso_certification || 'No ISO certificate yet';
    if (status === 'Rejected') note = supplier.review_note || 'See My Products';
    tiles.push({ label: 'Verification', text: { Approved: '✓ Verified', Rejected: 'Rejected', Pending: 'Pending' }[status], note });
  } else {
    tiles.push({ label: 'New products', value: Number(waiting), unit: 'waiting',
      note: 'added by you, not reviewed by the Admin yet', link: '/listings' });
  }

  return {
    tiles,
    tileCol: FOUR_TILES,
    quickLinks: [
      { label: 'Answer orders', href: '/sales', primary: newOrders > 0 },
      { label: 'Add a product', href: '/listings', primary: newOrders === 0 },
      { label: 'My seller page', href: `/sellers/${user.user_id}` },
      { label: 'Browse categories', href: '/categories' },
    ],
    isRejected: supplier !== undefined && supplier.verification_status === 'Rejected',
    latest: await latestOrders('seller', user.user_id),
    latestTitle: 'Latest orders received',
    latestParty: 'Buyer',
    latestAll: '/sales?filter=all',
  };
}

// ---------- Site engineer: the projects they are on (routes/site.js has the project pages) ----------
async function engineerData(user) {
  const engineer = await engineerOf(user.user_id);
  const projects = await engineerProjects(user.user_id);
  const [[{ uploads }]] = await db.execute(
    'SELECT COUNT(*) AS uploads FROM ProjectDocumentation WHERE uploaded_by = ?', [user.user_id]);
  const active = projects.filter((p) => p.proj_phase !== 'Completed').length;
  const coming = projects.reduce((sum, p) => sum + Number(p.coming), 0);
  const nextDates = projects.map((p) => p.next_delivery).filter(Boolean).sort((a, b) => new Date(a) - new Date(b));
  return {
    personName: engineer ? engineer.full_name : user.company_name,
    role: 'Site engineer',
    tiles: [
      { label: 'Your projects', value: projects.length, unit: word(projects.length, 'project', 'projects'), note: `${active} active` },
      { label: 'Orders on the way', value: coming, unit: word(coming, 'order', 'orders'),
        note: nextDates.length ? `Next planned delivery ${new Date(nextDates[0]).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'No delivery planned yet',
        alert: coming > 0 },
      { label: 'Your uploads', value: Number(uploads), unit: word(Number(uploads), 'document', 'documents'), note: 'Receipts and site photos' },
    ],
    quickLinks: [],
    siteProjects: projects,
  };
}

// ---------- Admin: what is waiting, and the size of the marketplace ----------
async function adminData() {
  const counts = await adminCounts();
  const fees = await loadSummary(db);
  const [[market]] = await db.execute(
    `SELECT (SELECT COUNT(*) FROM Listings) AS listings,
            (SELECT COUNT(*) FROM Suppliers WHERE verification_status = 'Rejected') AS rejected,
            (SELECT COUNT(*) FROM Users WHERE account_type = 'Contractor') AS contractors,
            (SELECT COUNT(*) FROM Users WHERE account_type IN ('Supplier', 'Rental')) AS sellers`
  );
  return {
    tiles: [
      { label: 'Suppliers to review', value: counts.waitingSuppliers, unit: 'waiting',
        note: `${market.rejected} rejected`, link: '/admin/suppliers?filter=waiting' },
      { label: 'New products', value: counts.newProducts, unit: 'waiting',
        note: 'added by sellers', link: '/admin/products' },
      { label: 'Listings', value: Number(market.listings), unit: 'offers',
        note: `${market.sellers} sellers, ${market.contractors} contractors`, link: '/admin/listings' },
      { label: 'Commission earned', text: moneyText(fees.earned),
        note: `+ ${moneyText(fees.expected)} still to come`,
        link: '/admin/orders' },
    ],
    tileCol: FOUR_TILES,
    quickLinks: [
      { label: 'Review suppliers', href: '/admin/suppliers?filter=waiting', primary: true },
      { label: 'New products', href: '/admin/products' },
      { label: 'Orders & commission', href: '/admin/orders' },
      { label: 'Manage categories', href: '/categories/manage' },
    ],
  };
}

// The latest notifications, and how many are unread.
async function loadNotifications(userId) {
  const [rows] = await db.execute(
    `SELECT notification_id, message, is_read, created_at
       FROM Notifications WHERE user_id = ?
      ORDER BY created_at DESC, notification_id DESC
      LIMIT ${NOTIFICATIONS_SHOWN}`,
    [userId]
  );
  const [[{ unread }]] = await db.execute(
    'SELECT COUNT(*) AS unread FROM Notifications WHERE user_id = ? AND is_read = FALSE', [userId]);
  return { notifications: rows, unreadCount: Number(unread) };
}

// requireLogin runs first: a visitor who isn't logged in is sent to /login.
router.get('/', requireLogin, async (req, res, next) => {
  try {
    const type = req.user.account_type;
    let data;
    if (type === 'Admin') data = await adminData();
    else if (type === 'Contractor') data = await contractorData(req.user);
    else if (type === 'SiteEngineer') data = await engineerData(req.user);
    else data = await sellerData(req.user); // Supplier or Rental
    res.render('dashboard', {
      title: 'Dashboard',
      welcome: req.query.welcome === '1', // just signed up
      ...data,
      showNotifications: type !== 'Admin', // the Admin sends notifications, but gets none
      ...(await loadNotifications(req.user.user_id)),
    });
  } catch (err) {
    next(err);
  }
});

// UPDATE: mark all notifications as read (HTMX swaps the notifications card).
router.post('/notifications/read', requireLogin, async (req, res) => {
  try {
    await db.execute('UPDATE Notifications SET is_read = TRUE WHERE user_id = ? AND is_read = FALSE', [req.user.user_id]);
    res.render('partials/dashboard-notifications', { layout: false, ...(await loadNotifications(req.user.user_id)) });
  } catch (err) {
    console.error('Dashboard error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
});

module.exports = router;
