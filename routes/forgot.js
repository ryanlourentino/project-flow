// "Forgot password?": a user who cannot log in asks the Admin for help. There is no email sending in this version:
// the Admin sees the request in Manage > Users, contacts the person (phone or email on file) and resets the password
// (routes/admin-users.js). Public page (no login needed).
const express = require('express');
const db = require('../db');

const router = express.Router();

// The answer is always the same, so nobody can find out which usernames or emails exist.
const THANKS = 'Thank you. If these details match an account, the Admin has been told. '
  + 'The Admin will contact you by the phone or email on file and help you log in again.';

// A small limit against someone flooding the Admin's list: 10 requests per hour from one address.
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 10;
const attempts = new Map(); // ip -> [timestamps]
function tooMany(ip) {
  const now = Date.now();
  const recent = (attempts.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  attempts.set(ip, recent);
  return recent.length > MAX_PER_WINDOW;
}

const clean = (value, max) => String(value ?? '').trim().slice(0, max);

function show(req, res, data) {
  // HTMX asks for the box only; a normal form post gets the whole page.
  res.render('forgot-password', { title: 'Forgot password', layout: req.get('HX-Request') ? false : 'main', ...data });
}

router.get('/', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  show(req, res, {});
});

router.post('/', async (req, res, next) => {
  try {
    if (req.user) return res.redirect('/dashboard');
    const username = clean(req.body.username, 50).toLowerCase();
    const email = clean(req.body.email, 255);
    if (!username || !email) return show(req, res, { error: 'Please enter your username and the email of your account.', username, email });

    if (!tooMany(req.ip)) {
      // The Admin account cannot be reset by the Admin (nobody is above it), so it never gets a request.
      const [rows] = await db.execute(
        "SELECT user_id FROM Users WHERE username = ? AND LOWER(email) = LOWER(?) AND account_type <> 'Admin'", [username, email]);
      if (rows[0]) {
        // INSERT IGNORE: one open request per user (unique key), a second click changes nothing.
        await db.execute('INSERT IGNORE INTO PasswordRequests (user_id) VALUES (?)', [rows[0].user_id]);
      }
    }
    show(req, res, { thanks: THANKS });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
