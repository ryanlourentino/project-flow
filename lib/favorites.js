// Favorite sellers: a Contractor's own short list of Suppliers and Rental partners, each with a private note.
// Used by routes/favorites.js (the list page and the box on a seller's page) and routes/sellers.js (the seller page).
const db = require('../db');
const { locationOf, isVerified } = require('./sellers');
const { searchPattern } = require('./pager');

const NOTE_MAX = 255; // FavoriteSellers.note is VARCHAR(255)

// Every Contractor account has a row in Contractors; favorites point to that row, not to Users.
async function contractorIdOf(user) {
  const [rows] = await db.execute('SELECT contractor_id FROM Contractors WHERE user_id = ?', [user.user_id]);
  return rows[0] ? rows[0].contractor_id : null;
}

// The note is optional: an empty box is saved as NULL (no note).
function cleanNote(raw) {
  const note = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (note.length > NOTE_MAX) return { error: `The note can have at most ${NOTE_MAX} characters.` };
  return { note: note || null };
}

// A seller that may be saved: a Supplier or Rental partner, not rejected by the Admin.
// Returns the seller, or { error } with the reason.
async function findSeller(sellerId) {
  const [rows] = await db.execute(
    `SELECT u.user_id, u.company_name, s.verification_status
       FROM Users u
       LEFT JOIN Suppliers s ON s.user_id = u.user_id
      WHERE u.user_id = ? AND u.account_type IN ('Supplier', 'Rental')`,
    [sellerId]
  );
  if (!rows[0]) return { error: 'That seller does not exist.' };
  if (rows[0].verification_status === 'Rejected') return { error: 'This seller is not available on Project Flow right now.' };
  return { seller: rows[0] };
}

// One favorite of THIS Contractor (by favorite_id, or by the seller's user_id). Another Contractor's favorite is "not found".
async function findFavorite(contractorId, { favoriteId, sellerId }) {
  const [rows] = await db.execute(
    `SELECT f.favorite_id, f.seller_id, f.note, f.added_at, u.company_name
       FROM FavoriteSellers f
       JOIN Users u ON u.user_id = f.seller_id
      WHERE f.contractor_id = ? AND ${favoriteId !== undefined ? 'f.favorite_id = ?' : 'f.seller_id = ?'}`,
    [contractorId, favoriteId !== undefined ? favoriteId : sellerId]
  );
  return rows[0];
}

// READ: the Contractor's favorites, newest first, with what a buyer needs to choose: type, Verified badge,
// location, rating and products on sale. A search finds the company name, the city or the note.
async function loadFavorites(contractorId, rawQuery) {
  const { q, like } = searchPattern(rawQuery);
  const [[{ total }]] = await db.execute('SELECT COUNT(*) AS total FROM FavoriteSellers WHERE contractor_id = ?', [contractorId]);
  const [rows] = await db.execute(
    `SELECT f.favorite_id, f.note, f.added_at,
            u.user_id, u.company_name, u.address, u.account_type, s.verification_status,
            (SELECT ROUND(AVG(r.stars), 1) FROM Ratings r WHERE r.seller_id = u.user_id) AS rating_avg,
            (SELECT COUNT(*) FROM Ratings r WHERE r.seller_id = u.user_id) AS rating_count,
            (SELECT COUNT(*) FROM MarketListings l WHERE l.seller_id = u.user_id AND l.stock > 0) AS products_on_sale
       FROM FavoriteSellers f
       JOIN Users u ON u.user_id = f.seller_id
       LEFT JOIN Suppliers s ON s.user_id = u.user_id
      WHERE f.contractor_id = ?
        AND (? = '' OR u.company_name LIKE ? OR u.address LIKE ? OR f.note LIKE ?)
      ORDER BY f.added_at DESC, f.favorite_id DESC`,
    [contractorId, q, like, like, like]
  );
  return {
    q,
    total: Number(total),
    favorites: rows.map((r) => ({
      ...r,
      isRental: r.account_type === 'Rental',
      isVerified: isVerified(r),
      isRejected: r.verification_status === 'Rejected',
      location: locationOf(r.address),
    })),
  };
}

module.exports = { NOTE_MAX, contractorIdOf, cleanNote, findSeller, findFavorite, loadFavorites };
