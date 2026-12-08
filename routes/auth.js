// Login and logout. (The homepage "/" is routes/home.js.)
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { SESSION_COOKIE, startSession } = require('../middleware/auth');

const router = express.Router();

// The ETL stored passwords with SHA2(..., 256), so we hash the typed password the same way.
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  res.render('login', { title: 'Log in' });
});

router.post('/login', async (req, res, next) => {
  try {
    const username = String(req.body.username ?? '').trim();
    const password = String(req.body.password ?? '');

    const [rows] = await db.execute(
      'SELECT user_id, password, must_change_password, (temp_password_expires IS NOT NULL AND temp_password_expires < NOW()) AS temp_expired FROM Users WHERE username = ?',
      [username]
    );
    // One message for "no such user" and "wrong password", so nobody can find out which usernames exist.
    if (rows.length === 0 || rows[0].password !== sha256(password)) {
      return res.status(401).render('login', { title: 'Log in', error: 'Wrong username or password.', username });
    }

    // A temporary password from the Admin works for 24 hours; after that the user asks again.
    if (rows[0].must_change_password && rows[0].temp_expired) {
      return res.status(401).render('login', {
        title: 'Log in', username,
        error: 'This temporary password has expired. Use "Forgot password?" to ask the Admin for a new one.',
      });
    }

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