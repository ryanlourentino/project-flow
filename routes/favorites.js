// Favorite sellers (CRUD): a Contractor saves Suppliers and Rental partners they like to buy from, with a private note.
//   CREATE  "Save to favorites" on a seller's page        POST   /favorites/seller/:sellerId
//   READ    the list page (with search)                   GET    /favorites, /favorites/list
//   UPDATE  change the note (in the list or on the page)  PUT    /favorites/:id, /favorites/seller/:sellerId
//   DELETE  remove a seller from the list                 DELETE /favorites/:id, /favorites/seller/:sellerId
// app.js only lets Contractors in. Every query also checks contractor_id, so nobody can change another's list.
const express = require('express');
const db = require('../db');
const { NOTE_MAX, contractorIdOf, cleanNote, findSeller, findFavorite, loadFavorites } = require('../lib/favorites');

const router = express.Router();

// Wrap every handler: an unexpected error is logged and a short message is sent instead of crashing.
const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('Favorites error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// Runs before every route in this file: find the Contractor row of the logged-in user.
router.use(async (req, res, next) => {
  try {
    req.contractorId = await contractorIdOf(req.user);
    if (!req.contractorId) return res.status(403).render('forbidden', { title: 'No access' });
    next();
  } catch (err) {
    next(err);
  }
});

// ---------- The list page ----------

// The list's data. opts: message / error, q (search), editId + editNote (the row shown as an edit form).
async function listData(req, opts = {}) {
  const data = await loadFavorites(req.contractorId, opts.q);
  return {
    ...data,
    favorites: data.favorites.map((f) => (f.favorite_id === opts.editId
      ? { ...f, editing: true, editNote: opts.editNote ?? f.note ?? '' }
      : f)),
    message: opts.message,
    error: opts.error,
    noteMax: NOTE_MAX,
  };
}

// Send only the list part (#favorite-list), which HTMX swaps. The search text comes along, so it is kept.
async function renderList(req, res, opts = {}) {
  res.render('partials/favorite-list', { layout: false, ...(await listData(req, { q: req.query.q ?? req.body?.q, ...opts })) });
}

// READ: full page.
router.get('/', safe(async (req, res) => {
  res.render('favorites/index', { title: 'Favorite sellers', ...(await listData(req)) });
}));

// READ: only the list (search box, Cancel button).
router.get('/list', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/favorites'); // typed in the address bar
  await renderList(req, res);
}));

// Show one row as an edit form.
router.get('/:id(\\d+)/edit', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/favorites');
  const favorite = await findFavorite(req.contractorId, { favoriteId: Number(req.params.id) });
  if (!favorite) return renderList(req, res, { error: 'That seller is no longer in your favorites.' });
  await renderList(req, res, { editId: favorite.favorite_id });
}));

// UPDATE: the note, from the list.
router.put('/:id(\\d+)', safe(async (req, res) => {
  const favorite = await findFavorite(req.contractorId, { favoriteId: Number(req.params.id) });
  if (!favorite) return renderList(req, res, { error: 'That seller is no longer in your favorites.' });
  const { note, error } = cleanNote(req.body.note);
  if (error) return renderList(req, res, { error, editId: favorite.favorite_id, editNote: req.body.note });
  await db.execute('UPDATE FavoriteSellers SET note = ? WHERE favorite_id = ? AND contractor_id = ?',
    [note, favorite.favorite_id, req.contractorId]);
  await renderList(req, res, { message: `Your note on ${favorite.company_name} was saved.` });
}));

// DELETE: from the list.
router.delete('/:id(\\d+)', safe(async (req, res) => {
  const favorite = await findFavorite(req.contractorId, { favoriteId: Number(req.params.id) });
  if (!favorite) return renderList(req, res, { error: 'That seller is no longer in your favorites.' });
  await db.execute('DELETE FROM FavoriteSellers WHERE favorite_id = ? AND contractor_id = ?', [favorite.favorite_id, req.contractorId]);
  await renderList(req, res, { message: `${favorite.company_name} was removed from your favorites.` });
}));

// ---------- The box on a seller's page (views/partials/favorite-box.hbs) ----------

// Send the box again. opts: message / error, typedNote (kept after an error).
async function renderBox(req, res, sellerId, opts = {}) {
  const favorite = await findFavorite(req.contractorId, { sellerId });
  res.render('partials/favorite-box', {
    layout: false,
    sellerId,
    favorite: favorite ? { ...favorite, note: opts.typedNote ?? favorite.note } : null,
    typedNote: favorite ? undefined : opts.typedNote,
    noteMax: NOTE_MAX,
    message: opts.message,
    error: opts.error,
  });
}

// CREATE: save the seller, with an optional note.
router.post('/seller/:sellerId(\\d+)', safe(async (req, res) => {
  const sellerId = Number(req.params.sellerId);
  const found = await findSeller(sellerId);
  if (found.error) return renderBox(req, res, sellerId, { error: found.error });
  const { note, error } = cleanNote(req.body.note);
  if (error) return renderBox(req, res, sellerId, { error, typedNote: req.body.note });
  try {
    await db.execute('INSERT INTO FavoriteSellers (contractor_id, seller_id, note) VALUES (?, ?, ?)',
      [req.contractorId, sellerId, note]);
  } catch (err) {
    // Saved already (e.g. in another tab): UNIQUE (contractor_id, seller_id) refuses a second row.
    if (err.code === 'ER_DUP_ENTRY') return renderBox(req, res, sellerId, { message: `${found.seller.company_name} is already in your favorites.` });
    throw err;
  }
  await renderBox(req, res, sellerId, { message: `${found.seller.company_name} was saved to your favorites.` });
}));

// UPDATE: the note, from the seller's page.
router.put('/seller/:sellerId(\\d+)', safe(async (req, res) => {
  const sellerId = Number(req.params.sellerId);
  const favorite = await findFavorite(req.contractorId, { sellerId });
  if (!favorite) return renderBox(req, res, sellerId, { error: 'This seller is no longer in your favorites.' });
  const { note, error } = cleanNote(req.body.note);
  if (error) return renderBox(req, res, sellerId, { error, typedNote: req.body.note });
  await db.execute('UPDATE FavoriteSellers SET note = ? WHERE favorite_id = ? AND contractor_id = ?',
    [note, favorite.favorite_id, req.contractorId]);
  await renderBox(req, res, sellerId, { message: 'Your note was saved.' });
}));

// DELETE: from the seller's page.
router.delete('/seller/:sellerId(\\d+)', safe(async (req, res) => {
  const sellerId = Number(req.params.sellerId);
  await db.execute('DELETE FROM FavoriteSellers WHERE seller_id = ? AND contractor_id = ?', [sellerId, req.contractorId]);
  await renderBox(req, res, sellerId, { message: 'Removed from your favorites.' });
}));

module.exports = router;
