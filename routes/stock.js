// "Stock & prices": one table with every listing of the seller (Supplier or Rental partner), where stock and
// price are typed straight into the table and saved together. Also a CSV file to edit in Excel and load back.
// Same rules as the My Products page (lib/listing-rules.js). app.js only lets sellers in.
const express = require('express');
const multer = require('multer');
const db = require('../db');
const { cleanPrice, cleanWhole, STOCK_MAX } = require('../lib/listing-rules');

const router = express.Router();
const IMPORT_ROWS_MAX = 2000;
const ERRORS_SHOWN = 8; // how many wrong lines the page lists after an import
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 1 } });

const REJECTED_MESSAGE = 'Your account was rejected by the Admin, so you cannot change products. Please contact Project Flow.';

// Runs before every route here: is this seller rejected (can look, not change)? Rentals have a fleet, not a stock.
router.use(async (req, res, next) => {
  try {
    res.locals.isRental = req.user.account_type === 'Rental';
    const [rows] = await db.execute('SELECT verification_status FROM Suppliers WHERE user_id = ?', [req.user.user_id]);
    req.rejected = rows.length > 0 && rows[0].verification_status === 'Rejected';
    next();
  } catch (err) {
    next(err);
  }
});

const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('Stock page error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// All listings of the seller. connection can be the pool or a transaction connection.
async function loadListings(connection, sellerId, forUpdate = false) {
  const [rows] = await connection.execute(
    `SELECT l.listing_id, i.item_name, i.unit, c.category_name, l.price, l.stock
       FROM Listings l
       JOIN Items i      ON i.item_id = l.item_id
       JOIN Categories c ON c.category_id = i.category_id
      WHERE l.seller_id = ?
      ORDER BY i.item_name, l.listing_id
      ${forUpdate ? 'FOR UPDATE' : ''}`,
    [sellerId]
  );
  return rows;
}

// What the page needs. typed = { <listing_id>: { price, stock } } keeps what the seller typed after an error;
// errors = { <listing_id>: "text" } marks the wrong rows.
function pageData(req, listings, extra = {}) {
  const typed = extra.typed || {};
  const errors = extra.errors || {};
  return {
    rejected: req.rejected,
    rejectedMessage: REJECTED_MESSAGE,
    stockMax: STOCK_MAX,
    listingCount: listings.length,
    listings: listings.map((l) => ({
      ...l,
      price: String(l.price),
      shownPrice: typed[l.listing_id] ? typed[l.listing_id].price : String(l.price),
      shownStock: typed[l.listing_id] ? typed[l.listing_id].stock : l.stock,
      error: errors[l.listing_id] || null,
    })),
    message: extra.message,
    error: extra.error,
    problems: extra.problems || [],
    moreProblems: extra.moreProblems || 0,
  };
}

// Compare new values with the saved ones, check every changed row. Returns { changes, errors, typed }.
// wanted: [{ id, price, stock }] (undefined = not given, keep the saved value).
function planChanges(listings, wanted) {
  const byId = new Map(listings.map((l) => [l.listing_id, l]));
  const changes = [];
  const errors = {};
  for (const w of wanted) {
    const row = byId.get(w.id);
    if (!row) { errors[w.id] = 'This listing is not in your account.'; continue; }
    const change = { id: w.id };
    if (w.price !== undefined) {
      const { price, error } = cleanPrice(w.price);
      if (error) { errors[w.id] = error; continue; }
      if (Number(price) !== Number(row.price)) change.price = price;
    }
    if (w.stock !== undefined) {
      const { value, error } = cleanWhole(w.stock, 'Stock', 0, STOCK_MAX);
      if (error) { errors[w.id] = error; continue; }
      if (value !== row.stock) change.stock = value;
    }
    if (change.price !== undefined || change.stock !== undefined) changes.push(change);
  }
  return { changes, errors };
}

// Save the changes in one transaction; only rows of this seller are touched.
async function applyChanges(conn, sellerId, changes) {
  for (const c of changes) {
    const sets = [];
    const values = [];
    if (c.price !== undefined) { sets.push('price = ?'); values.push(c.price); }
    if (c.stock !== undefined) { sets.push('stock = ?'); values.push(c.stock); }
    await conn.execute(`UPDATE Listings SET ${sets.join(', ')} WHERE listing_id = ? AND seller_id = ?`, [...values, c.id, sellerId]);
  }
}

const countText = (n) => `${n} ${n === 1 ? 'listing' : 'listings'}`;

// ---------- The page ----------

router.get('/', safe(async (req, res) => {
  const listings = await loadListings(db, req.user.user_id);
  res.render('stock/index', { title: 'Stock & prices', ...pageData(req, listings) });
}));

// UPDATE: save everything the seller typed in the table. All or nothing: one wrong value = nothing is saved,
// the wrong rows are marked and everything typed stays in the boxes.
router.post('/', safe(async (req, res) => {
  const show = async (extra) => res.render('partials/stock-form', {
    layout: false, ...pageData(req, await loadListings(db, req.user.user_id), extra),
  });
  if (req.rejected) return show({ error: REJECTED_MESSAGE });

  const wanted = [];
  const typed = {};
  for (const key of Object.keys(req.body)) {
    const m = /^price_(\d+)$/.exec(key);
    if (!m) continue;
    const id = Number(m[1]);
    wanted.push({ id, price: req.body[`price_${id}`], stock: req.body[`stock_${id}`] });
    typed[id] = { price: String(req.body[`price_${id}`] ?? ''), stock: String(req.body[`stock_${id}`] ?? '') };
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const listings = await loadListings(conn, req.user.user_id, true); // locked: nobody changes them meanwhile
    const { changes, errors } = planChanges(listings, wanted);
    if (Object.keys(errors).length > 0) {
      await conn.rollback();
      const foreign = Object.keys(errors).some((id) => !listings.some((l) => l.listing_id === Number(id)));
      return show({
        typed,
        errors,
        error: foreign
          ? 'Nothing was saved: some listings are not in your account. Please reload the page.'
          : `Nothing was saved. Please fix the ${countText(Object.keys(errors).length)} marked in red.`,
      });
    }
    await applyChanges(conn, req.user.user_id, changes);
    await conn.commit();
    await show({ message: changes.length === 0 ? 'Nothing changed.' : `Saved ${countText(changes.length)}.` });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

// ---------- CSV: download, edit in Excel, load back ----------

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\r\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

router.get('/export.csv', safe(async (req, res) => {
  const listings = await loadListings(db, req.user.user_id);
  const lines = [['listing_id', 'item_name', 'category', 'unit', 'price', 'stock'].join(',')];
  for (const l of listings) lines.push([l.listing_id, l.item_name, l.category_name, l.unit, l.price, l.stock].map(csvCell).join(','));
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="project-flow-stock.csv"');
  res.send(`﻿${lines.join('\r\n')}\r\n`); // the BOM makes Excel read the text as UTF-8
}));

// Text -> rows of cells. Handles quotes ("a,b", "say ""hi""") and either , or ; between cells (Excel in some countries).
function parseCsv(text) {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0];
  const delimiter = firstLine.includes(',') || !firstLine.includes(';') ? ',' : ';';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

// CREATE: load a CSV (the downloaded file, edited). Columns listing_id and price and/or stock; an empty cell keeps
// the saved value; other columns are ignored. All or nothing, like the table.
router.post('/import', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) { req.uploadError = err.code === 'LIMIT_FILE_SIZE' ? 'The file is too big (at most 1 MB).' : 'The file could not be read.'; }
    next();
  });
}, safe(async (req, res) => {
  const show = async (extra) => res.render('partials/stock-form', {
    layout: false, ...pageData(req, await loadListings(db, req.user.user_id), extra),
  });
  if (req.rejected) return show({ error: REJECTED_MESSAGE });
  if (req.uploadError) return show({ error: req.uploadError });
  if (!req.file) return show({ error: 'Choose the CSV file first.' });

  const rows = parseCsv(req.file.buffer.toString('utf8'));
  if (rows.length < 2) return show({ error: 'The file has no rows. Use the file from "Download CSV".' });
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = { id: header.indexOf('listing_id'), price: header.indexOf('price'), stock: header.indexOf('stock') };
  if (col.id < 0 || (col.price < 0 && col.stock < 0)) {
    return show({ error: 'The first line must have the columns listing_id and price and/or stock. Use the file from "Download CSV".' });
  }
  if (rows.length - 1 > IMPORT_ROWS_MAX) return show({ error: `At most ${IMPORT_ROWS_MAX} rows per file.` });

  const wanted = [];
  const problems = [];
  rows.slice(1).forEach((cells, index) => {
    const line = index + 2; // the line number in Excel
    const id = Number(String(cells[col.id] ?? '').trim());
    if (!Number.isInteger(id) || id <= 0) { problems.push(`Line ${line}: listing_id must be a number.`); return; }
    const pick = (i) => (i >= 0 && String(cells[i] ?? '').trim() !== '' ? String(cells[i]).trim() : undefined);
    wanted.push({ id, price: pick(col.price), stock: pick(col.stock), line });
  });

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const listings = await loadListings(conn, req.user.user_id, true);
    const plan = planChanges(listings, wanted);
    for (const w of wanted) if (plan.errors[w.id]) problems.push(`Line ${w.line} (listing ${w.id}): ${plan.errors[w.id]}`);
    if (problems.length > 0) {
      await conn.rollback();
      return show({
        error: `Nothing was saved: ${problems.length} ${problems.length === 1 ? 'line is' : 'lines are'} wrong.`,
        problems: problems.slice(0, ERRORS_SHOWN), moreProblems: Math.max(0, problems.length - ERRORS_SHOWN),
      });
    }
    await applyChanges(conn, req.user.user_id, plan.changes);
    await conn.commit();
    await show({ message: plan.changes.length === 0 ? 'The file had no changes.' : `Loaded the file: ${countText(plan.changes.length)} changed.` });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

module.exports = router;
