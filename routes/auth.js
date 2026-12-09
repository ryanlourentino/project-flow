// Login and logout. (The homepage "/" is routes/home.js.)
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { SESSION_COOKIE, startSession } = require('../middleware/auth');

const router = express.Router();

// The ETL stored passwords with SHA2(..., 256), so we hash the typed password the same way.
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

// Too many wrong passwords: after 5 failures for the same username from the same address, log in is
// closed for that pair for 10 minutes. The same for names that do not exist, so nothing leaks.
const MAX_FAILS = 5;
const LOCK_MS = 10 * 60 * 1000;
const failures = new Map(); // "address|username" -> { count, since, lockedUntil }
function keyOf(req, username) {
  return `${req.ip}|${username.toLowerCase()}`;
}
function minutesLeft(entry) {
  return entry && entry.lockedUntil > Date.now() ? Math.ceil((entry.lockedUntil - Date.now()) / 60000) : 0;
}
function noteFailure(key) {
  const now = Date.now();
  let entry = failures.get(key);
  if (!entry || now - entry.since > LOCK_MS) entry = { count: 0, since: now, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= MAX_FAILS) entry.lockedUntil = now + LOCK_MS;
  failures.set(key, entry);
  if (failures.size > 5000) { // keep the memory small: forget old entries
    for (const [k, e] of failures) if (now - e.since > LOCK_MS && e.lockedUntil < now) failures.delete(k);
  }
}

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  res.render('login', { title: 'Log in' });
});

router.post('/login', async (req, res, next) => {
  try {
    const username = String(req.body.username ?? '').trim();
    const password = String(req.body.password ?? '');

    const key = keyOf(req, username);
    const wait = minutesLeft(failures.get(key));
    if (wait) {
      return res.status(429).render('login', {
        title: 'Log in', username,
        error: `Too many wrong attempts. Please wait ${wait} ${wait === 1 ? 'minute' : 'minutes'}, or use "Forgot password?".`,
      });
    }

    const [rows] = await db.execute(
      'SELECT user_id, password, must_change_password, (temp_password_expires IS NOT NULL AND temp_password_expires < NOW()) AS temp_expired FROM Users WHERE username = ?',
      [username]
    );
    // One message for "no such user" and "wrong password", so nobody can find out which usernames exist.
    if (rows.length === 0 || rows[0].password !== sha256(password)) {
      noteFailure(key);
      return res.status(401).render('login', { title: 'Log in', error: 'Wrong username or password.', username });
    }

    // A temporary password from the Admin works for 24 hours; after that the user asks again.
    if (rows[0].must_change_password && rows[0].temp_expired) {
      return res.status(401).render('login', {
        title: 'Log in', username,
        error: 'This temporary password has expired. Use "Forgot password?" to ask the Admin for a new one.',
      });
    }

    failures.delete(key);
    startSession(res, rows[0].user_id);
    // With a temporary password, the next page makes the user choose their own (middleware forceNewPassword).
    res.redirect(rows[0].must_change_password ? '/account/new-password' : '/dashboard');
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie(SESSION_COOKIE);
  res.redirect('/login');
});

module.exports = router;