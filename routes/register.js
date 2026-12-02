// Sign up: a new Contractor, Supplier or Rental partner creates an account and is logged in at once.
// A new Supplier starts as Pending: with an ISO certificate number it waits in the Admin's
// "Waiting for review" list (the Verified supplier gate), without one it is "Not reviewed".
// Until the Admin approves it, its products are on sale without the Verified badge (the same rule as
// every other supplier); a rejected supplier's products are hidden from buyers.
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { startSession } = require('../middleware/auth');
const { notify } = require('../lib/notify');

const router = express.Router();

// The same hash as the login and the ETL (SHA2(..., 256)). The full version would use a slow,
// salted hash like bcrypt; for the course project every account uses the same simple one.
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

const ACCOUNT_TYPES = {
  Contractor: { label: 'Contractor', text: 'I buy materials and rent equipment for my construction projects.' },
  Supplier: { label: 'Material supplier', text: 'I sell construction materials to contractors.' },
  Rental: { label: 'Equipment rental partner', text: 'I rent out machines and site equipment.' },
};
// A Contractor's job (the people in the proposal's user stories).
const ROLES = ['Procurement engineer', 'Project manager', 'Logistic engineer', 'Site engineer'];

const USERNAME = /^[a-z0-9_]{3,50}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const clean = (value, max) => String(value ?? '').trim().slice(0, max);

async function usernameTaken(username) {
  const [rows] = await db.execute('SELECT 1 FROM Users WHERE username = ?', [username]);
  return rows.length > 0;
}

// Every Users row needs a unique source_company_id (CHAR(8)). The ETL's companies have 8 digits;
// accounts made in the app get "N" + 7 random hex characters, so they are easy to tell apart.
const newCompanyId = () => `N${crypto.randomBytes(4).toString('hex').slice(0, 7).toUpperCase()}`;

// Checks the form. Returns { values, errors } (errors keyed by field name).
async function readForm(body) {
  const values = {
    account_type: ACCOUNT_TYPES[body.account_type] ? body.account_type : '',
    company_name: clean(body.company_name, 255),
    username: clean(body.username, 50).toLowerCase(),
    email: clean(body.email, 255),
    phone: clean(body.phone, 30),
    address: clean(body.address, 255),
    role: ROLES.includes(body.role) ? body.role : '',
    iso_certification: clean(body.iso_certification, 100),
  };
  const password = String(body.password ?? '');
  const errors = {};
  if (!values.account_type) errors.account_type = 'Choose what kind of company you are.';
  if (!values.company_name) errors.company_name = 'Enter your company name.';
  if (!USERNAME.test(values.username)) errors.username = '3 to 50 characters: lowercase letters, numbers and _ only.';
  else if (await usernameTaken(values.username)) errors.username = 'This username is already taken.';
  if (!EMAIL.test(values.email)) errors.email = 'Enter a valid email address.';
  if (password.length < 8) errors.password = 'At least 8 characters.';
  else if (password !== String(body.password_confirm ?? '')) errors.password_confirm = 'The two passwords are not the same.';
  return { values, password, errors };
}

const formView = (values = {}, errors = {}) => ({
  title: 'Sign up',
  values,
  errors,
  hasErrors: Object.keys(errors).length > 0,
  types: Object.entries(ACCOUNT_TYPES).map(([key, t]) => ({ key, ...t, checked: values.account_type === key })),
  roles: ROLES.map((role) => ({ role, selected: values.role === role })),
});

router.get('/', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  // ?type=Supplier pre-selects a kind (links from the homepage cards).
  res.render('register', formView({ account_type: ACCOUNT_TYPES[req.query.type] ? req.query.type : '' }));
});

// HTMX: "is this username free?" while typing.
router.get('/check-username', async (req, res, next) => {
  try {
    const username = clean(req.query.username, 50).toLowerCase();
    let message = '';
    let ok = false;
    if (username && !USERNAME.test(username)) message = '3 to 50 characters: lowercase letters, numbers and _ only.';
    else if (username && (await usernameTaken(username))) message = 'This username is already taken.';
    else if (username) { message = 'This username is free.'; ok = true; }
    res.render('partials/username-check', { layout: false, message, ok });
  } catch (err) {
    next(err);
  }
});

// CREATE: the account (Users + Contractors / Suppliers / EquipmentRentals in one transaction).
router.post('/', async (req, res, next) => {
  if (req.user) return res.redirect('/dashboard');
  let conn;
  try {
    const { values, password, errors } = await readForm(req.body);
    if (Object.keys(errors).length) return res.status(400).render('register', formView(values, errors));

    conn = await db.getConnection();
    await conn.beginTransaction();
    let userId;
    for (let attempt = 0; !userId; attempt += 1) {
      try {
        const [result] = await conn.execute(
          `INSERT INTO Users (source_company_id, username, company_name, email, password, phone, address, account_type)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [newCompanyId(), values.username, values.company_name, values.email, sha256(password),
            values.phone || null, values.address || null, values.account_type]
        );
        userId = result.insertId;
      } catch (err) {
        // Someone took the username a moment ago, or (very rarely) the random company id was used: try again / tell.
        if (err.code !== 'ER_DUP_ENTRY' || attempt >= 2) throw err;
        if (String(err.message).includes('username')) {
          await conn.rollback();
          return res.status(400).render('register', formView(values, { username: 'This username is already taken.' }));
        }
      }
    }
    if (values.account_type === 'Contractor') {
      await conn.execute('INSERT INTO Contractors (user_id, role) VALUES (?, ?)', [userId, values.role || null]);
    } else if (values.account_type === 'Supplier') {
      await conn.execute(
        "INSERT INTO Suppliers (user_id, iso_certification, verification_status) VALUES (?, ?, 'Pending')",
        [userId, values.iso_certification || null]);
    } else {
      await conn.execute('INSERT INTO EquipmentRentals (user_id) VALUES (?)', [userId]);
    }
    await conn.commit();

    // A welcome message on the new dashboard: what to do first.
    const first = {
      Contractor: 'Welcome to Project Flow! Create your first project, then browse the categories and compare offers.',
      Supplier: values.iso_certification
        ? 'Welcome to Project Flow! Your ISO certificate is waiting for the Admin\'s review. Meanwhile, add your products in My Products.'
        : 'Welcome to Project Flow! Add your products in My Products. Buyers trust suppliers with the Verified badge: the Admin checks new companies.',
      Rental: 'Welcome to Project Flow! Add your machines and equipment in My Products, with a price per day, hour or trip.',
    }[values.account_type];
    await notify(db, userId, first);

    startSession(res, userId);
    res.redirect('/dashboard?welcome=1');
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
