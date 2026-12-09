// Site engineer sign up: a person on a project's site team signs up with the one-time code the Contractor gave them
// (Invite on the project page). The new login belongs to the Contractor's company and opens that project.
// Public page (app.js), like the normal sign up.
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { startSession } = require('../middleware/auth');
const { notify } = require('../lib/notify');
const { findInvite } = require('../lib/site-engineers');

const router = express.Router();

// The same rules and hash as the normal sign up (routes/register.js).
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const USERNAME = /^[a-z0-9_]{3,50}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[0-9+()\-\s.]{3,30}$/;
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const newCompanyId = () => `N${crypto.randomBytes(4).toString('hex').slice(0, 7).toUpperCase()}`;

const formView = (values = {}, errors = {}, invite = null) => ({
  title: 'Site engineer sign up',
  values,
  errors,
  invite,
  hasErrors: Object.keys(errors).length > 0,
});

router.get('/', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  res.render('site-register', formView({ code: clean(req.query.code, 20) }));
});

// HTMX: "who is this code for?" while typing, so the person sees they have the right code.
router.get('/check-code', async (req, res, next) => {
  try {
    const code = clean(req.query.code, 20);
    const invite = code ? await findInvite(db, code) : null;
    res.render('partials/invite-check', { layout: false, code, invite });
  } catch (err) {
    next(err);
  }
});

// CREATE: the login (Users + SiteEngineers) and the link to the team entry, in one transaction.
// FOR UPDATE locks the team entry, so the same code can't be used twice at the same moment.
router.post('/', async (req, res, next) => {
  if (req.user) return res.redirect('/dashboard');
  const values = {
    code: clean(req.body.code, 20),
    username: clean(req.body.username, 50).toLowerCase(),
    email: clean(req.body.email, 255),
    phone: clean(req.body.phone, 30),
  };
  const password = String(req.body.password ?? '');
  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const invite = await findInvite(conn, values.code, true);

    const errors = {};
    if (!invite) errors.code = 'This code is wrong, was already used, or is older than 7 days. Ask for a new one.';
    if (!USERNAME.test(values.username)) errors.username = '3 to 50 characters: lowercase letters, numbers and _ only.';
    else {
      const [taken] = await conn.execute('SELECT 1 FROM Users WHERE username = ?', [values.username]);
      if (taken.length) errors.username = 'This username is already taken.';
    }
    if (!values.email && invite && invite.email) values.email = invite.email; // the address the Contractor typed
    if (!EMAIL.test(values.email)) errors.email = 'Enter a valid email address.';
    if (values.phone && !PHONE.test(values.phone)) errors.phone = 'Use numbers, spaces and + - ( ) only.';
    if (password.length < 8) errors.password = 'At least 8 characters.';
    else if (password !== String(req.body.password_confirm ?? '')) errors.password_confirm = 'The two passwords are not the same.';
    if (Object.keys(errors).length) {
      await conn.rollback();
      return res.status(400).render('site-register', formView(values, errors, invite));
    }

    // The account carries the company's name (as every account does); the person's name is in SiteEngineers.
    let userId;
    for (let attempt = 0; !userId; attempt += 1) {
      try {
        const [result] = await conn.execute(
          `INSERT INTO Users (source_company_id, username, company_name, email, password, phone, address, account_type)
           VALUES (?, ?, ?, ?, ?, ?, NULL, 'SiteEngineer')`,
          [newCompanyId(), values.username, invite.company_name, values.email, sha256(password), values.phone || invite.phone || null]
        );
        userId = result.insertId;
      } catch (err) {
        if (err.code !== 'ER_DUP_ENTRY' || attempt >= 2) throw err;
        if (String(err.message).includes('username')) {
          await conn.rollback();
          return res.status(400).render('site-register', formView(values, { username: 'This username is already taken.' }, invite));
        }
      }
    }
    await conn.execute('INSERT INTO SiteEngineers (user_id, contractor_id, full_name) VALUES (?, ?, ?)',
      [userId, invite.contractor_id, invite.member_name]);
    await conn.execute(
      'UPDATE ProjectMembers SET user_id = ?, invite_hash = NULL, invite_expires = NULL WHERE member_id = ?',
      [userId, invite.member_id]);
    await notify(conn, userId,
      `Welcome to Project Flow! You are on the team of "${invite.proj_name}". Upload delivery receipts and site photos on the project page.`);
    await notify(conn, invite.contractor_user_id,
      `${invite.member_name} signed up with your code and can now open the project "${invite.proj_name}".`);
    await conn.commit();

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
