// "Stock API" page for a Supplier or Rental partner: create, replace or revoke the personal key
// that lets their own system read and update stock and price (the calls are in routes/api.js).
// app.js only lets Suppliers and Rentals in, so req.user is always a seller here.
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { hashKey } = require('./api');

const router = express.Router();

// What the page shows: the key's start (never the whole key), when it was made and last used, and the listings.
async function pageData(req, extra = {}) {
  const [keys] = await db.execute(
    'SELECT key_prefix, created_at, last_used_at FROM SellerApiKeys WHERE user_id = ?', [req.user.user_id]);
  const [[{ listing_count: listingCount }]] = await db.execute(
    'SELECT COUNT(*) AS listing_count FROM Listings WHERE seller_id = ?', [req.user.user_id]);
  const [first] = await db.execute('SELECT listing_id FROM Listings WHERE seller_id = ? ORDER BY listing_id LIMIT 1', [req.user.user_id]);
  return {
    key: keys[0],
    listingCount,
    exampleId: first[0] ? first[0].listing_id : 1,
    baseUrl: `${req.protocol}://${req.get('host')}/api/v1`,
    isRental: req.user.account_type === 'Rental',
    ...extra,
  };
}

const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('API access error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// Full page
router.get('/', safe(async (req, res) => {
  res.render('api-access', { title: 'Stock API', ...(await pageData(req)) });
}));

// CREATE / REPLACE: a new key. The whole key is shown once; only its hash is saved.
router.post('/', safe(async (req, res) => {
  const newKey = `pf_${crypto.randomBytes(24).toString('hex')}`;
  await db.execute(
    `INSERT INTO SellerApiKeys (user_id, key_hash, key_prefix) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE key_hash = ?, key_prefix = ?, created_at = NOW(), last_used_at = NULL`,
    [req.user.user_id, hashKey(newKey), newKey.slice(0, 8), hashKey(newKey), newKey.slice(0, 8)]
  );
  res.render('partials/api-key-box', { layout: false, ...(await pageData(req, { newKey })) });
}));

// DELETE: revoke the key; calls with it stop working at once.
router.delete('/', safe(async (req, res) => {
  await db.execute('DELETE FROM SellerApiKeys WHERE user_id = ?', [req.user.user_id]);
  res.render('partials/api-key-box', { layout: false, ...(await pageData(req, { message: 'The key was revoked. Calls with it no longer work.' })) });
}));

module.exports = router;
