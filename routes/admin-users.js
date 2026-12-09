// Admin: look at the accounts and help a user who forgot the password. The Admin only reads the details here
// (nothing else can be edited) and resets passwords: a random temporary password is shown once, works for
// 24 hours, and the user must choose their own at the next login (middleware/auth.js, forceNewPassword).
// The Admin never sees or sets a real password. Admin accounts cannot be reset here. app.js only lets the Admin in.
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { pageNumber, buildPager, searchPattern } = require('../lib/pager');
const { notify } = require('../lib/notify');
const { adminCounts } = require('../middleware/admin');

const router = express.Router();
const PAGE_SIZE = 10;
const TEMP_HOURS = 24;
// Letters and numbers without look-alikes (no 0 / O, 1 / l / I), so a password read over the phone is easy to type.
const TEMP_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const newTempPassword = () => Array.from({ length: 12 }, () => TEMP_CHARS[crypto.randomInt(TEMP_CHARS.length)]).join('');

// Fixed pieces of SQL chosen from this list, never text from the user.
const FILTERS = {
  all: { label: 'All', where: 'TRUE' },
  requests: { label: 'Asked for help', where: 'pr.request_id IS NOT NULL' },
  Contractor: { label: 'Contractors', where: "u.account_type = 'Contractor'" },
  Supplier: { label: 'Suppliers', where: "u.account_type = 'Supplier'" },
  Rental: { label: 'Rental partners', where: "u.account_type = 'Rental'" },
  SiteEngineer: { label: 'Site engineers', where: "u.account_type = 'SiteEngineer'" },
  Admin: { label: 'Admins', where: "u.account_type = 'Admin'" },
};

// pr = the user's open password request, if any.
const FROM = `FROM Users u
         LEFT JOIN PasswordRequests pr ON pr.user_id = u.user_id AND pr.status = 'Open'
         LEFT JOIN Contractors c ON c.user_id = u.user_id
         LEFT JOIN Suppliers s ON s.user_id = u.user_id
         LEFT JOIN SiteEngineers se ON se.user_id = u.user_id`;

async function loadUsers(rawFilter, rawQuery, rawPage) {
  const filter = FILTERS[rawFilter] ? rawFilter : 'all';
  const { q, like } = searchPattern(rawQuery);
  const search = "(? = '' OR u.company_name LIKE ? OR u.username LIKE ? OR u.email LIKE ?)";
  const args = [q, like, like, like];

  const [[counts]] = await db.execute(
    `SELECT ${Object.entries(FILTERS).map(([key, f]) => `SUM(${f.where}) AS count_${key}`).join(', ')}
       ${FROM} WHERE ${search}`, args);

  const matches = Number(counts[`count_${filter}`] || 0);
  const totalPages = Math.max(1, Math.ceil(matches / PAGE_SIZE));
  const page = pageNumber(rawPage, totalPages);
  const offset = (page - 1) * PAGE_SIZE;

  // People who asked for help first (oldest request first), then by company name.
  const [rows] = await db.execute(
    `SELECT u.user_id, u.company_name, u.username, u.email, u.phone, u.address, u.account_type,
            u.must_change_password, u.temp_password_expires, pr.requested_at,
            c.role AS contractor_role, s.verification_status, se.full_name AS engineer_name
       ${FROM}
      WHERE ${FILTERS[filter].where} AND ${search}
      ORDER BY (pr.request_id IS NULL), pr.requested_at, u.company_name
      LIMIT ${PAGE_SIZE} OFFSET ${offset}`, args);

  return {
    q, filter, page, matchCount: matches, fromRow: offset + 1, toRow: offset + rows.length,
    pager: buildPager(page, totalPages),
    filters: Object.entries(FILTERS).map(([key, f]) => ({
      key, label: f.label, count: Number(counts[`count_${key}`] || 0), active: key === filter,
    })),
    users: rows.map((u) => ({
      ...u,
      asked: u.requested_at !== null,
      hasTemp: Boolean(u.must_change_password),
      isAdminAccount: u.account_type === 'Admin',
      detail: u.account_type === 'Contractor' ? (u.contractor_role || 'No role given')
        : u.account_type === 'Supplier' ? `Verification: ${u.verification_status}`
        : u.account_type === 'SiteEngineer' ? `Site engineer: ${u.engineer_name}` : '',
    })),
  };
}

async function renderResults(req, res, where, opts = {}) {
  res.render('partials/admin-user-results', {
    layout: false,
    ...(await loadUsers(where.filter, where.q, where.page)),
    adminCounts: await adminCounts(), // fresh numbers for the tabs (sent out of band)
    tempHours: TEMP_HOURS,
    message: opts.message,
    error: opts.error,
    temp: opts.temp, // { company, username, password }: shown once
  });
}

const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('Admin users error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// Full page (?filter=requests opens the list of people who asked for help)
router.get('/', safe(async (req, res) => {
  res.render('admin/users', { title: 'Users', ...(await loadUsers(req.query.filter, '', 1)) });
}));

// Search, filter buttons and pages: only the results part.
router.get('/results', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/admin/users');
  await renderResults(req, res, req.query);
}));

// RESET: a new temporary password for the user (shown once, to read out to the person).
router.post('/:id(\\d+)/reset', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/admin/users');
  const where = { filter: req.body.filter, q: req.body.q, page: req.body.page };
  const [found] = await db.execute('SELECT user_id, username, company_name, account_type FROM Users WHERE user_id = ?', [Number(req.params.id)]);
  if (!found[0]) return renderResults(req, res, where, { error: 'That account no longer exists.' });
  const user = found[0];
  if (user.account_type === 'Admin') {
    return renderResults(req, res, where, { error: 'The password of an Admin account cannot be reset here.' });
  }

  const password = newTempPassword();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(
      `UPDATE Users SET password = ?, must_change_password = 1,
              temp_password_expires = DATE_ADD(NOW(), INTERVAL ${TEMP_HOURS} HOUR) WHERE user_id = ?`,
      [sha256(password), user.user_id]);
    await conn.execute(
      "UPDATE PasswordRequests SET status = 'Done', open_flag = NULL, handled_at = NOW() WHERE user_id = ? AND status = 'Open'", [user.user_id]);
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
  await notify(db, user.user_id,
    `The Admin reset your password. Log in with the temporary password you were given (valid ${TEMP_HOURS} hours) and choose your own.`);
  await renderResults(req, res, where, { temp: { company: user.company_name, username: user.username, password } });
}));

// DISMISS: close the request without resetting (e.g. the person remembered the password).
router.put('/:id(\\d+)/dismiss', safe(async (req, res) => {
  const where = { filter: req.body.filter, q: req.body.q, page: req.body.page };
  const [result] = await db.execute(
    "UPDATE PasswordRequests SET status = 'Dismissed', open_flag = NULL, handled_at = NOW() WHERE user_id = ? AND status = 'Open'", [Number(req.params.id)]);
  await renderResults(req, res, where, result.affectedRows ? { message: 'The request was closed.' } : { error: 'There is no open request for this account.' });
}));

module.exports = router;
