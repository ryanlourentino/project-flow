// Login helpers: a signed cookie remembers who is logged in.
// The cookie only holds the user_id. The user is loaded from the database on every
// request, so a change to the account (e.g. its type) applies immediately.
const db = require('../db');
const { isProfessional } = require('../lib/plans');

const SESSION_COOKIE = 'session';

// A normal redirect would put the login page inside an HTMX fragment.
// HX-Redirect tells HTMX to navigate the whole browser instead.
function redirect(req, res, url) {
  if (req.get('HX-Request')) {
    res.set('HX-Redirect', url);
    return res.status(200).end();
  }
  return res.redirect(url);
}

// Runs on every request: puts the logged-in user (or null) into req.user and into the views.
async function loadUser(req, res, next) {
  req.user = null;
  res.locals.user = null;
  res.locals.isAdmin = false;
  res.locals.isSeller = false;
  res.locals.isBuyer = false;
  res.locals.isEngineer = false;
  res.locals.isPro = false;
  res.locals.cartCount = 0;
  res.locals.newSalesCount = 0;

  const id = Number(req.signedCookies[SESSION_COOKIE]);
  if (!Number.isInteger(id) || id <= 0) return next();

  try {
    const [rows] = await db.execute(
      `SELECT user_id, username, company_name, email, phone, address, account_type, must_change_password
         FROM Users WHERE user_id = ?`,
      [id]
    );
    if (rows[0]) {
      const type = rows[0].account_type;
      req.user = rows[0];
      res.locals.user = rows[0];
      res.locals.isAdmin = type === 'Admin';
      res.locals.isSeller = type === 'Supplier' || type === 'Rental';
      res.locals.isBuyer = type === 'Contractor';
      res.locals.isEngineer = type === 'SiteEngineer'; // a site engineer's login (routes/site.js)
      if (res.locals.isBuyer) {
        // The number on the Cart badge in the menu.
        const [[{ line_count: lineCount }]] = await db.execute(
          'SELECT COUNT(*) AS line_count FROM CartItems WHERE buyer_id = ?', [rows[0].user_id]);
        res.locals.cartCount = Number(lineCount);
        // Starter or Professional plan (OCR, reminders and the supplier scorecard are Professional tools).
        res.locals.isPro = await isProfessional(db, rows[0].user_id);
      }
      if (res.locals.isSeller) {
        // The number on the seller's Orders tab: new orders waiting for an answer.
        const [[{ waiting }]] = await db.execute(
          "SELECT COUNT(*) AS waiting FROM PurchaseOrders WHERE seller_id = ? AND order_status = 'Pending'", [rows[0].user_id]);
        res.locals.newSalesCount = Number(waiting);
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

// Logs a user in: the signed cookie that remembers them (used by the login and by sign up).
function startSession(res, userId) {
  res.cookie(SESSION_COOKIE, String(userId), {
    signed: true,      // signed with COOKIE_SECRET so it can't be forged
    httpOnly: true,    // JavaScript in the page can't read it
    sameSite: 'lax',
    maxAge: 2 * 60 * 60 * 1000, // 2 hours
  });
}

// Guard: a user who logged in with a temporary password (set by the Admin) must choose their own first.
// Everything else redirects to that page; logging out is still allowed.
function forceNewPassword(req, res, next) {
  if (!req.user || !req.user.must_change_password) return next();
  if (req.path.startsWith('/account/new-password') || req.path === '/logout') return next();
  return redirect(req, res, '/account/new-password');
}

// Guard: must be logged in.
function requireLogin(req, res, next) {
  if (!req.user) return redirect(req, res, '/login');
  next();
}

// Guard: must be logged in AND have one of the given account types.
// Example: app.use('/categories', requireRole('Admin'), require('./routes/categories'))
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return redirect(req, res, '/login');
    if (!roles.includes(req.user.account_type)) {
      if (req.get('HX-Request')) return redirect(req, res, '/dashboard');
      return res.status(403).render('forbidden', { title: 'No access' });
    }
    next();
  };
}

module.exports = { SESSION_COOKIE, loadUser, forceNewPassword, requireLogin, requireRole, startSession };