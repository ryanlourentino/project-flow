// The public homepage at "/": what Project Flow is, for visitors who are not logged in.
// Logged-in users go straight to their dashboard. The numbers are live from the database.
const express = require('express');
const db = require('../db');

const router = express.Router();

async function marketNumbers() {
  // MarketListings = the offers buyers can see (sellers that are not rejected).
  const [[offers]] = await db.execute(
    `SELECT COUNT(*) AS offers, COUNT(DISTINCT item_id) AS products, COUNT(DISTINCT seller_id) AS sellers
       FROM MarketListings WHERE stock > 0`
  );
  const [[accounts]] = await db.execute(
    `SELECT COALESCE(SUM(account_type = 'Contractor'), 0) AS contractors,
            COALESCE(SUM(account_type = 'Rental'), 0) AS rental_partners
       FROM Users`
  );
  const [[{ verified }]] = await db.execute(
    "SELECT COUNT(*) AS verified FROM Suppliers WHERE verification_status = 'Approved'");
  // The categories with how many products are on sale, for the "What you can buy" list.
  const [categories] = await db.execute(
    `SELECT c.category_name, COUNT(DISTINCT l.item_id) AS products
       FROM Categories c JOIN Items i ON i.category_id = c.category_id
       JOIN MarketListings l ON l.item_id = i.item_id AND l.stock > 0
      GROUP BY c.category_id, c.category_name
      ORDER BY c.category_name = 'Others', c.category_name`
  );
  return {
    offers: Number(offers.offers),
    products: Number(offers.products),
    sellers: Number(offers.sellers),
    verified: Number(verified),
    contractors: Number(accounts.contractors),
    rentalPartners: Number(accounts.rental_partners),
    categories,
  };
}

router.get('/', async (req, res, next) => {
  if (req.user) return res.redirect('/dashboard');
  try {
    res.render('home', { title: 'Construction materials and equipment, one marketplace', isHome: true, market: await marketNumbers() });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
