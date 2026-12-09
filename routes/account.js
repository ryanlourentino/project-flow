// "My account": the logged-in user changes their own company details and password.
// Every account type can use it (Contractor, Supplier, Rental partner, Admin); app.js lets in anyone logged in.
// The username and the account type stay fixed. Each card on the page is saved on its own with HTMX.
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { notify } = require('../lib/notify');

const router = express.Router();

// The same hash as the login (see routes/auth.js).
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

// A Contractor's job (the same list as the sign-up page).
const ROLES = ['Procurement engineer', 'Project manager', 'Logistic engineer', 'Site engineer'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[0-9+()\-\s.#xX]{3,30}$/; // numbers like "341-269-6159 x3074" from the source data
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 100;

const clean = (value, max) => String(value ?? '').trim().slice(0, max);

// What the profile card needs besides the user row: the Contractor's role or the Supplier's certificate.
async function extras(user) {
  const data = {};
  if (user.account_type === 'Contractor') {
    const [rows] = await db.execute('SELECT role, plan, plan_since FROM Contractors WHERE user_id = ?', [user.user_id]);
    data.role = rows[0] ? rows[0].role : null;
    data.plan = rows[0] ? rows[0].plan : 'Starter';
    data.planSince = rows[0] ? rows[0].plan_since : null;
  } else if (user.account_type === 'SiteEngineer') {
    const [rows] = await db.execute('SELECT full_name FROM SiteEngineers WHERE user_id = ?', [user.user_id]);
    data.fullName = rows[0] ? rows[0].full_name : '';
  } else if (user.account_type === 'Supplier') {
    const [rows] = await db.execute(
      'SELECT iso_certification, verification_status, review_note FROM Suppliers WHERE user_id = ?', [user.user_id]);
    if (rows[0]) {
      data.iso = rows[0].iso_certification;
      data.status = rows[0].verification_status;
      data.reviewNote = rows[0].review_note;
    }
  }
  return data;
}

// The data for the profile card. values = what to show in the fields (saved values, or what was typed after an error).
async function profileView(user, { values, errors = {}, message = '' } = {}) {
  const more = await extras(user);
  const shown = values || {
    company_name: user.company_name, email: user.email, phone: user.phone || '', address: user.address || '',
    role: more.role || '', iso_certification: more.iso || '',
  };
  return {
    user,
    values: shown,
    errors,
    hasErrors: Object.keys(errors).length > 0,
    message,
    isContractor: user.account_type === 'Contractor',
    isEngineer: user.account_type === 'SiteEngineer', // the company name is the employer's and stays fixed
    engineerName: more.fullName,
    isSupplier: user.account_type === 'Supplier' && more.status !== undefined,
    roles: ROLES.map((role) => ({ role, selected: shown.role === role })),
    // A certificate can be changed while the Admin has not decided; after that, only the Admin changes the status.
    isoLocked: more.status !== undefined && more.status !== 'Pending',
    isoApproved: more.status === 'Approved',
    isoRejected: more.status === 'Rejected',
    reviewNote: more.reviewNote,
  };
}

// The plan card (Contractors only): Starter or Professional (SaaS model of the proposal).
async function planView(user, message = '') {
  if (user.account_type !== 'Contractor') return { show: false };
  const more = await extras(user);
  return { show: true, isPro: more.plan === 'Professional', since: more.planSince, message };
}

const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('Account page error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// Full page
router.get('/', safe(async (req, res) => {
  res.render('account', {
    title: 'My account',
    profile: await profileView(req.user),
    plan: await planView(req.user),
    password: {},
    passwordChanged: req.query.password === 'changed',
  });
}));

// UPDATE: company details (and the Contractor's role / the Supplier's certificate while it is not decided yet).
router.put('/profile', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/account');
  const user = req.user;
  const more = await extras(user);
  const values = {
    // A site engineer can't rename the company they work for: their company name stays as it is.
    company_name: user.account_type === 'SiteEngineer' ? user.company_name : clean(req.body.company_name, 255),
    email: clean(req.body.email, 255),
    phone: clean(req.body.phone, 30),
    address: clean(req.body.address, 255),
    role: ROLES.includes(req.body.role) ? req.body.role : '',
    iso_certification: clean(req.body.iso_certification, 100),
  };
  const errors = {};
  if (!values.company_name) errors.company_name = 'Enter your company name.';
  if (!EMAIL.test(values.email)) errors.email = 'Enter a valid email address.';
  if (values.phone && !PHONE.test(values.phone)) errors.phone = 'Use numbers, spaces and + - ( ) only.';
  if (Object.keys(errors).length) {
    return res.render('partials/account-profile', { layout: false, ...(await profileView(user, { values, errors })) });
  }

  // Did anything change? (so the message is honest)
  const changed = values.company_name !== user.company_name || values.email !== user.email
    || values.phone !== (user.phone || '') || values.address !== (user.address || '')
    || (user.account_type === 'Contractor' && values.role !== (more.role || ''))
    || (more.status === 'Pending' && values.iso_certification !== (more.iso || ''));

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(
      'UPDATE Users SET company_name = ?, email = ?, phone = ?, address = ? WHERE user_id = ?',
      [values.company_name, values.email, values.phone || null, values.address || null, user.user_id]);
    if (user.account_type === 'Contractor') {
      await conn.execute('UPDATE Contractors SET role = ? WHERE user_id = ?', [values.role || null, user.user_id]);
    } else if (user.account_type === 'Supplier' && more.status === 'Pending') {
      // The status stays Pending: a certificate that was added now waits in the Admin's review list.
      await conn.execute('UPDATE Suppliers SET iso_certification = ? WHERE user_id = ?',
        [values.iso_certification || null, user.user_id]);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }

  // The page shows the new data at once, including the company name in the menu (out-of-band swap).
  const fresh = { ...user, company_name: values.company_name, email: values.email,
    phone: values.phone || null, address: values.address || null };
  res.render('partials/account-profile', {
    layout: false,
    ...(await profileView(fresh, { message: changed ? 'Your details were saved.' : 'Nothing changed.' })),
    oob: true,
  });
}));

// UPDATE: plan. No real payment in this version: the switch is a demonstration of the two plans.
router.put('/plan', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/account');
  if (req.user.account_type !== 'Contractor') return res.send('');
  const pro = req.body.plan === 'Professional';
  if (req.body.plan !== 'Professional' && req.body.plan !== 'Starter') {
    return res.render('partials/account-plan', { layout: false, ...(await planView(req.user, 'Please choose a plan.')) });
  }
  await db.execute('UPDATE Contractors SET plan = ?, plan_since = ? WHERE user_id = ?',
    [pro ? 'Professional' : 'Starter', pro ? new Date() : null, req.user.user_id]);
  await notify(db, req.user.user_id, pro
    ? 'You are now on the Professional plan: receipt OCR, reminders and the supplier scorecard are unlocked.'
    : 'You are now on the Starter plan.');
  res.render('partials/account-plan', {
    layout: false, ...(await planView(req.user, pro ? 'You are now on the Professional plan.' : 'You are now on the Starter plan.')),
  });
}));

// UPDATE: password. The current password must be typed first.
router.put('/password', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/account');
  const current = String(req.body.current_password ?? '');
  const next = String(req.body.new_password ?? '');
  const again = String(req.body.new_password_confirm ?? '');
  const errors = {};
  const [rows] = await db.execute('SELECT password FROM Users WHERE user_id = ?', [req.user.user_id]);
  if (!rows[0] || rows[0].password !== sha256(current)) errors.current_password = 'This is not your current password.';
  if (next.length < PASSWORD_MIN) errors.new_password = `At least ${PASSWORD_MIN} characters.`;
  else if (next.length > PASSWORD_MAX) errors.new_password = `At most ${PASSWORD_MAX} characters.`;
  else if (next === current) errors.new_password = 'The new password must be different from the current one.';
  else if (next !== again) errors.new_password_confirm = 'The two new passwords are not the same.';
  if (Object.keys(errors).length) {
    return res.render('partials/account-password', { layout: false, errors, hasErrors: true });
  }

  await db.execute('UPDATE Users SET password = ? WHERE user_id = ?', [sha256(next), req.user.user_id]);
  await notify(db, req.user.user_id, 'Your password was changed. If this was not you, contact Project Flow at once.');
  // The login cookie only holds the user id, so the user stays logged in; the fields are empty again.
  res.render('partials/account-password', { layout: false, errors: {}, message: 'Your password was changed.' });
}));

// After the Admin reset the password: the user logged in with the temporary password and must choose their own now.
// (middleware/auth.js, forceNewPassword, sends them here and lets nothing else through.)
router.get('/new-password', (req, res) => {
  if (!req.user.must_change_password) return res.redirect('/account');
  res.render('new-password', { title: 'Choose a new password', errors: {} });
});

router.post('/new-password', safe(async (req, res) => {
  if (!req.user.must_change_password) return res.redirect('/account');
  const next = String(req.body.new_password ?? '');
  const again = String(req.body.new_password_confirm ?? '');
  const [rows] = await db.execute(
    'SELECT password, (temp_password_expires IS NOT NULL AND temp_password_expires < NOW()) AS expired FROM Users WHERE user_id = ?',
    [req.user.user_id]);
  if (rows[0] && rows[0].expired) {
    res.clearCookie('session');
    return res.redirect('/login');
  }
  const errors = {};
  if (next.length < PASSWORD_MIN) errors.new_password = `At least ${PASSWORD_MIN} characters.`;
  else if (next.length > PASSWORD_MAX) errors.new_password = `At most ${PASSWORD_MAX} characters.`;
  else if (rows[0] && rows[0].password === sha256(next)) errors.new_password = 'Choose a different password than the temporary one.';
  else if (next !== again) errors.new_password_confirm = 'The two passwords are not the same.';
  if (Object.keys(errors).length) {
    return res.status(400).render('new-password', { title: 'Choose a new password', errors });
  }
  await db.execute(
    'UPDATE Users SET password = ?, must_change_password = 0, temp_password_expires = NULL WHERE user_id = ?',
    [sha256(next), req.user.user_id]);
  await notify(db, req.user.user_id, 'You chose a new password. You can now use it to log in.');
  res.redirect('/dashboard');
}));

module.exports = router;
