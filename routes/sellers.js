// Seller page: one Supplier's or Rental partner's profile and every product they offer.
// app.js lets every logged-in user in (buyers check who they buy from).
const express = require('express');
const db = require('../db');
const { locationOf, isVerified } = require('../lib/sellers');
const { pageNumber, buildPager, searchPattern } = require('../lib/pager');
const { NOTE_MAX, contractorIdOf, findFavorite } = require('../lib/favorites');

const router = express.Router();
const PAGE_SIZE = 10;

// ---------- Seller directory: every Supplier and Rental partner buyers may buy from ----------

// Fixed pieces of SQL chosen from these lists, never text from the request.
const FILTERS = {
  all: { label: 'All', where: 'TRUE' },
  Supplier: { label: 'Suppliers', where: "account_type = 'Supplier'" },
  Rental: { label: 'Rental partners', where: "account_type = 'Rental'" },
  verified: { label: 'Verified', where: "verification_status = 'Approved'" },
};
const SORTS = {
  rated: { label: 'Best rated', order: 'rating_avg IS NULL, rating_avg DESC, rating_count DESC, company_name' },
  products: { label: 'Most products', order: 'products_on_sale DESC, company_name' },
  name: { label: 'Name A-Z', order: 'company_name' },
};

// READ: one page of sellers for a filter, a sort and a search, with the count for every filter button.
// Rejected suppliers are left out (their products are hidden from buyers too). The search finds a company, a city
// or a product the seller offers.
async function loadDirectory(rawQuery, rawFilter, rawSort, rawPage) {
  const { q, like } = searchPattern(rawQuery);
  const filter = FILTERS[rawFilter] ? rawFilter : 'all';
  const sort = SORTS[rawSort] ? rawSort : 'rated';
  const base = `SELECT u.user_id, u.company_name, u.address, u.account_type, s.verification_status,
            (SELECT ROUND(AVG(r.stars), 1) FROM Ratings r WHERE r.seller_id = u.user_id) AS rating_avg,
            (SELECT COUNT(*) FROM Ratings r WHERE r.seller_id = u.user_id) AS rating_count,
            (SELECT COUNT(*) FROM MarketListings l WHERE l.seller_id = u.user_id AND l.stock > 0) AS products_on_sale
       FROM Users u
       LEFT JOIN Suppliers s ON s.user_id = u.user_id
      WHERE u.account_type IN ('Supplier', 'Rental')
        AND (s.verification_status IS NULL OR s.verification_status <> 'Rejected')
        AND (? = '' OR u.company_name LIKE ? OR u.address LIKE ?
             OR EXISTS (SELECT 1 FROM MarketListings l JOIN Items i ON i.item_id = l.item_id
                         WHERE l.seller_id = u.user_id AND i.item_name LIKE ?))`;
  const args = [q, like, like, like];

  // One query counts every filter at once (SUM of true/false = how many rows are true).
  const [[counts]] = await db.execute(
    `SELECT ${Object.entries(FILTERS).map(([key, f]) => `COALESCE(SUM(${f.where}), 0) AS count_${key}`).join(', ')}
       FROM (${base}) d`, args);
  const matches = Number(counts[`count_${filter}`]);
  const totalPages = Math.max(1, Math.ceil(matches / PAGE_SIZE));
  const page = pageNumber(rawPage, totalPages);
  const offset = (page - 1) * PAGE_SIZE;
  const [rows] = await db.execute(
    `SELECT * FROM (${base}) d WHERE ${FILTERS[filter].where} ORDER BY ${SORTS[sort].order}
      LIMIT ${PAGE_SIZE} OFFSET ${offset}`, args);

  return {
    q, filter, sort, page,
    matchCount: matches,
    fromRow: offset + 1,
    toRow: offset + rows.length,
    pager: buildPager(page, totalPages),
    filters: Object.entries(FILTERS).map(([key, f]) => ({ key, label: f.label, count: Number(counts[`count_${key}`]), active: key === filter })),
    sorts: Object.entries(SORTS).map(([key, o]) => ({ key, label: o.label, active: key === sort })),
    sellers: rows.map((r) => ({
      ...r,
      isRental: r.account_type === 'Rental',
      isVerified: isVerified(r),
      location: locationOf(r.address),
    })),
  };
}

// Full page.
router.get('/', async (req, res, next) => {
  try {
    res.render('sellers/index', { title: 'Sellers', ...(await loadDirectory('', req.query.filter, req.query.sort, 1)) });
  } catch (err) {
    next(err);
  }
});

// Search, filter buttons, sort buttons and pages: only the results part.
router.get('/results', async (req, res, next) => {
  try {
    if (!req.get('HX-Request')) return res.redirect('/sellers');
    res.render('partials/seller-results', {
      layout: false, ...(await loadDirectory(req.query.q, req.query.filter, req.query.sort, req.query.page)),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id(\\d+)', async (req, res, next) => {
  try {
    const [found] = await db.execute(
      `SELECT u.user_id, u.company_name, u.description AS about, u.address, u.account_type,
              s.iso_certification, s.verification_status
         FROM Users u
         LEFT JOIN Suppliers s ON s.user_id = u.user_id
        WHERE u.user_id = ? AND u.account_type IN ('Supplier', 'Rental')`,
      [Number(req.params.id)]
    );
    if (found.length === 0) return res.redirect('/categories'); // not a seller
    const seller = found[0];

    // Every offer of this seller: in stock first, then by category ("Others" last) and product name.
    const [offers] = await db.execute(
      `SELECT l.listing_id, l.price, l.stock, l.min_order, l.lead_days,
              i.item_id, i.item_name, i.unit, i.is_rentable, c.category_name
         FROM MarketListings l -- a rejected seller shows no products
         JOIN Items i      ON i.item_id = l.item_id
         JOIN Categories c ON c.category_id = i.category_id
        WHERE l.seller_id = ?
        ORDER BY l.stock = 0, c.category_name = 'Others', c.category_name, i.item_name`,
      [seller.user_id]
    );

    // Ratings from finished orders: the average and the 5 newest (with who rated).
    const [[rating]] = await db.execute(
      'SELECT ROUND(AVG(stars), 1) AS avg_stars, COUNT(*) AS rating_count FROM Ratings WHERE seller_id = ?',
      [seller.user_id]
    );
    const [ratings] = await db.execute(
      `SELECT r.stars, r.comment, r.created_at, u.company_name AS buyer_name
         FROM Ratings r
         JOIN Contractors c ON c.contractor_id = r.contractor_id
         JOIN Users u ON u.user_id = c.user_id
        WHERE r.seller_id = ?
        ORDER BY r.created_at DESC, r.rating_id DESC
        LIMIT 5`,
      [seller.user_id]
    );

    // A Contractor sees the "Save to favorites" box (views/partials/favorite-box.hbs, routes/favorites.js).
    let favoriteBox = null;
    if (res.locals.isBuyer) {
      const contractorId = await contractorIdOf(req.user);
      const favorite = contractorId ? await findFavorite(contractorId, { sellerId: seller.user_id }) : null;
      favoriteBox = { sellerId: seller.user_id, favorite: favorite || null, noteMax: NOTE_MAX };
    }

    const onSaleCount = offers.filter((o) => o.stock > 0).length;
    const categoryCount = new Set(offers.map((o) => o.category_name)).size;
    res.render('sellers/show', {
      title: seller.company_name,
      seller: {
        ...seller,
        isVerified: isVerified(seller),
        isRejected: seller.verification_status === 'Rejected',
        isRental: seller.account_type === 'Rental',
        location: locationOf(seller.address),
      },
      offers,
      onSaleCount,
      onSaleLabel: onSaleCount === 1 ? 'product on sale' : 'products on sale',
      categoryCount,
      categoryLabel: categoryCount === 1 ? 'category' : 'categories',
      rating: { avg: rating.avg_stars, count: Number(rating.rating_count) },
      // The supplier scorecard (written ratings) is a Professional tool for buyers; sellers and the Admin always see it.
      showScorecard: !res.locals.isBuyer || res.locals.isPro,
      ratings,
      favoriteBox,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
