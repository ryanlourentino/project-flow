// Stock API (JSON): a Supplier or Rental partner reads and updates the stock and price of their own
// listings from their own system. Every call carries the key from the "Stock API" page:
//   Authorization: Bearer pf_xxxxxxxx...
// Rules are the same as on the My Products page (lib/listing-rules.js). A rejected Supplier can read but not change.
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { cleanPrice, cleanWhole, STOCK_MAX } = require('../lib/listing-rules');

const router = express.Router();
const BULK_MAX = 200; // most listings in one bulk call

const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');

// Errors as JSON, always: { error: "..." }
const fail = (res, status, message, extra = {}) => res.status(status).json({ error: message, ...extra });

router.use(express.json({ limit: '100kb' })); // JSON bodies (only this API reads JSON)

// Runs next: who owns this key? Puts the seller into req.seller.
router.use(async (req, res, next) => {
  try {
    const match = /^Bearer\s+(\S+)$/i.exec(req.get('Authorization') || '');
    if (!match) return fail(res.set('WWW-Authenticate', 'Bearer'), 401, 'Send your key as "Authorization: Bearer <key>".');
    const [rows] = await db.execute(
      `SELECT u.user_id, u.company_name, u.account_type, s.verification_status
         FROM SellerApiKeys k
         JOIN Users u ON u.user_id = k.user_id
         LEFT JOIN Suppliers s ON s.user_id = u.user_id
        WHERE k.key_hash = ? AND u.account_type IN ('Supplier', 'Rental')`,
      [hashKey(match[1])]
    );
    if (rows.length === 0) return fail(res, 401, 'This key is not valid (it may have been replaced or revoked).');
    await db.execute('UPDATE SellerApiKeys SET last_used_at = NOW() WHERE user_id = ?', [rows[0].user_id]);
    req.seller = rows[0];
    next();
  } catch (err) {
    next(err);
  }
});

// A rejected Supplier may look but not change (same rule as the My Products page).
const mayChange = (req, res) => {
  if (req.seller.verification_status !== 'Rejected') return true;
  fail(res, 403, 'Your account was rejected by the Admin, so you cannot change products. Please contact Project Flow.');
  return false;
};

const SELECT_LISTING = `SELECT l.listing_id, i.item_name, i.unit, l.price, l.stock, l.min_order, l.lead_days
                          FROM Listings l JOIN Items i ON i.item_id = l.item_id`;
const show = (row) => ({ ...row, price: Number(row.price) });

// What can be changed: price and/or stock. Returns { price?, stock? } or { error }.
function cleanChange(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { error: 'Send a JSON object.' };
  const change = {};
  if (body.price !== undefined) {
    const { price, error } = cleanPrice(body.price);
    if (error) return { error };
    change.price = price;
  }
  if (body.stock !== undefined) {
    const { value, error } = cleanWhole(body.stock, 'Stock', 0, STOCK_MAX);
    if (error) return { error };
    change.stock = value;
  }
  if (change.price === undefined && change.stock === undefined) return { error: 'Send "price" and/or "stock".' };
  return { change };
}

// Save a change for one listing of the seller; false if it is not theirs.
async function save(conn, sellerId, listingId, change) {
  const sets = [];
  const values = [];
  if (change.price !== undefined) { sets.push('price = ?'); values.push(change.price); }
  if (change.stock !== undefined) { sets.push('stock = ?'); values.push(change.stock); }
  const [result] = await conn.execute(
    `UPDATE Listings SET ${sets.join(', ')} WHERE listing_id = ? AND seller_id = ?`, [...values, listingId, sellerId]);
  return result.affectedRows > 0; // matched rows: a change to the same values still counts
}

// READ: all own listings.
router.get('/listings', async (req, res, next) => {
  try {
    const [rows] = await db.execute(`${SELECT_LISTING} WHERE l.seller_id = ? ORDER BY i.item_name`, [req.seller.user_id]);
    res.json({ seller: req.seller.company_name, count: rows.length, listings: rows.map(show) });
  } catch (err) { next(err); }
});

// READ: one own listing.
router.get('/listings/:id(\\d+)', async (req, res, next) => {
  try {
    const [rows] = await db.execute(`${SELECT_LISTING} WHERE l.listing_id = ? AND l.seller_id = ?`, [Number(req.params.id), req.seller.user_id]);
    if (rows.length === 0) return fail(res, 404, 'No listing with this number in your account.');
    res.json(show(rows[0]));
  } catch (err) { next(err); }
});

// UPDATE: one listing's price and/or stock.
router.patch('/listings/:id(\\d+)', async (req, res, next) => {
  try {
    if (!mayChange(req, res)) return;
    const { change, error } = cleanChange(req.body);
    if (error) return fail(res, 422, error);
    const id = Number(req.params.id);
    if (!(await save(db, req.seller.user_id, id, change))) return fail(res, 404, 'No listing with this number in your account.');
    const [rows] = await db.execute(`${SELECT_LISTING} WHERE l.listing_id = ?`, [id]);
    res.json(show(rows[0]));
  } catch (err) { next(err); }
});

// UPDATE: many listings at once: { "updates": [ { "listing_id": 5, "stock": 40, "price": 12.5 }, ... ] }.
// All or nothing: if one line is wrong, nothing is saved and every wrong line is listed.
router.patch('/listings', async (req, res, next) => {
  const updates = req.body && req.body.updates;
  if (!Array.isArray(updates) || updates.length === 0) return fail(res, 422, 'Send { "updates": [ { "listing_id": 1, "stock": 10 } ] }.');
  if (updates.length > BULK_MAX) return fail(res, 422, `At most ${BULK_MAX} listings per call.`);
  if (!mayChange(req, res)) return;
  const conn = await db.getConnection();
  try {
    const problems = [];
    const checked = updates.map((u, index) => {
      const id = Number(u && u.listing_id);
      if (!Number.isInteger(id) || id <= 0) { problems.push({ index, error: 'listing_id must be a number.' }); return null; }
      const { change, error } = cleanChange(u);
      if (error) { problems.push({ index, listing_id: id, error }); return null; }
      return { id, change };
    });
    await conn.beginTransaction();
    for (const [index, item] of checked.entries()) {
      if (item && !(await save(conn, req.seller.user_id, item.id, item.change))) {
        problems.push({ index, listing_id: item.id, error: 'No listing with this number in your account.' });
      }
    }
    if (problems.length > 0) {
      await conn.rollback();
      return fail(res, 422, 'Nothing was saved. Fix these lines and send the call again.', { problems });
    }
    await conn.commit();
    res.json({ updated: updates.length });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
});

// Unknown address and bad JSON: answered as JSON too.
router.use((req, res) => fail(res, 404, 'Unknown address. See the Stock API page for the calls.'));
router.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err.type === 'entity.parse.failed') return fail(res, 400, 'The body is not valid JSON.');
  console.error('API error:', err);
  return fail(res, 500, 'Something went wrong.');
});

module.exports = router;
module.exports.hashKey = hashKey;
