// One catalog item and every seller's offer for it, cheapest first: the buyer's price comparison.
// app.js only lets logged-in users in (requireLogin).
const express = require('express');
const db = require('../db');
const { locationOf, isVerified } = require('../lib/sellers');
const { dayText, today, checkPeriod } = require('../lib/orders');
const { loadBookings, bookingList, checkRental } = require('../lib/availability');
const { remindersFor } = require('../lib/reminders');

const router = express.Router();

// How the offers on an item page can be sorted (the first choice is the default).
const SORTS = {
  cheapest: { label: 'Cheapest', order: 'l.price, l.lead_days' },
  fastest: { label: 'Fastest', order: 'l.lead_days, l.price' },
  rated: { label: 'Best rated', order: 'rating_avg IS NULL, rating_avg DESC, rating_count DESC, l.price' },
};

// "4% below avg." / "12% above avg." compared with the market average from the ETL data.
function compareWithAverage(price, average) {
  const avg = Number(average);
  if (!(avg > 0)) return { text: '', below: false };
  const percent = Math.round(((Number(price) - avg) / avg) * 100);
  if (percent === 0) return { text: 'same as avg.', below: false };
  return { text: `${Math.abs(percent)}% ${percent < 0 ? 'below' : 'above'} avg.`, below: percent < 0 };
}

// Live check on the item page while the Contractor picks dates and a number of machines (HTMX, nothing is saved).
router.get('/availability', async (req, res, next) => {
  try {
    const answer = (kind, text) => res.render('partials/availability-check', { layout: false, [kind]: true, text });
    const [found] = await db.execute(
      `SELECT l.listing_id, l.stock, l.lead_days
         FROM MarketListings l JOIN Items i ON i.item_id = l.item_id
        WHERE l.listing_id = ? AND i.is_rentable`,
      [Number(req.query.listing_id)]
    );
    if (found.length === 0) return answer('bad', 'This offer no longer exists.');
    const listing = found[0];
    const quantity = Number(req.query.quantity);
    const check = checkPeriod(req.query.rent_start, req.query.rent_end, listing.lead_days);
    if (check.error) return answer('bad', check.error);
    if (!Number.isInteger(quantity) || quantity < 1) return answer('bad', 'Enter how many machines you need.');
    if (quantity > listing.stock) return answer('bad', `The fleet has only ${listing.stock} ${listing.stock === 1 ? 'machine' : 'machines'}.`);
    const result = await checkRental(db, listing, quantity, check.start, check.end);
    if (result.fits) {
      return answer('ok', `${result.free} of ${listing.stock} ${listing.stock === 1 ? 'machine is' : 'machines are'} free on all ${check.days} ${check.days === 1 ? 'day' : 'days'}.`);
    }
    answer('bad', result.text);
  } catch (err) {
    next(err);
  }
});

router.get('/:id(\\d+)', async (req, res, next) => {
  try {
    const [found] = await db.execute(
      `SELECT i.item_id, i.item_name, i.unit, i.avg_price, i.is_rentable, i.is_reviewed, c.category_id, c.category_name
         FROM Items i
         JOIN Categories c ON c.category_id = i.category_id
        WHERE i.item_id = ?`,
      [Number(req.params.id)]
    );
    if (found.length === 0) return res.redirect('/categories');
    const item = found[0];

    // Sorting: in-stock offers always come first (stock = 0 is false = 0, sorts first), then the chosen order.
    // These are fixed pieces of SQL chosen from this list, never text from the user.
    const sort = SORTS[req.query.sort] ? req.query.sort : 'cheapest';

    // With each offer: the seller's About text, address (for the city), certificate and status,
    // and how many products the seller has on sale (a subquery per seller).
    const [rows] = await db.execute(
      `SELECT l.listing_id, l.seller_id, l.price, l.stock, l.min_order, l.lead_days, l.description,
              u.company_name, u.description AS about, u.address,
              s.iso_certification, s.verification_status,
              (SELECT COUNT(*) FROM MarketListings x WHERE x.seller_id = l.seller_id AND x.stock > 0) AS products_on_sale,
              (SELECT ROUND(AVG(r.stars), 1) FROM Ratings r WHERE r.seller_id = l.seller_id) AS rating_avg,
              (SELECT COUNT(*) FROM Ratings r WHERE r.seller_id = l.seller_id) AS rating_count
         FROM MarketListings l -- the listings buyers may see (no rejected sellers)
         JOIN Users u          ON u.user_id = l.seller_id
         LEFT JOIN Suppliers s ON s.user_id = l.seller_id
        WHERE l.item_id = ?
        ORDER BY l.stock = 0, ${SORTS[sort].order}`,
      [item.item_id]
    );

    // "Verified sellers only" filter (materials only: Rental partners have no verification yet).
    const verifiedOnly = req.query.verified === '1' && !item.is_rentable;
    const shown = verifiedOnly ? rows.filter(isVerified) : rows;

    // Rentals: the days each fleet is already booked (shown under "Details").
    const bookedBy = {};
    if (item.is_rentable) {
      for (const o of shown) bookedBy[o.listing_id] = bookingList(await loadBookings(db, o.listing_id));
    }

    // The cheapest in-stock offer gets the "Lowest" badge, also when the list is sorted by delivery or rating.
    const inStock = shown.filter((o) => o.stock > 0);
    const lowest = inStock.reduce((best, o) => (!best || o.price < best.price || (o.price === best.price && o.lead_days < best.lead_days) ? o : best), null);
    const lowestId = lowest ? lowest.listing_id : null;

    const offers = shown.map((o) => {
      const comparison = compareWithAverage(o.price, item.avg_price);
      return {
        ...o,
        isMine: o.seller_id === req.user.user_id,      // the seller sees their own offer marked "You"
        isCheapest: o.listing_id === lowestId,         // the cheapest in-stock offer, whatever the sort order
        compareText: comparison.text,
        isBelowAvg: comparison.below,
        isVerified: isVerified(o),
        location: locationOf(o.address),
        booked: bookedBy[o.listing_id] || [],
        earliestStart: dayText(today() + Number(o.lead_days)), // rentals: the first day the machine can come
      };
    });

    // The sort and filter buttons are plain links; each keeps the other choice.
    const base = `/items/${item.item_id}`;
    const link = (chosenSort, onlyVerified) => {
      const parts = [];
      if (chosenSort !== 'cheapest') parts.push(`sort=${chosenSort}`);
      if (onlyVerified) parts.push('verified=1');
      return base + (parts.length ? `?${parts.join('&')}` : '');
    };

    res.render('items/show', {
      title: item.item_name,
      sortLabel: SORTS[sort].label.toLowerCase(),
      sortOptions: Object.entries(SORTS).map(([key, o]) => ({ label: o.label, href: link(key, verifiedOnly), active: key === sort })),
      allHref: link(sort, false),
      verifiedHref: link(sort, true),
      item,
      offers,
      inStockCount: offers.filter((o) => o.stock > 0).length,
      verifiedOnly,
      allCount: rows.length,
      verifiedCount: rows.filter(isVerified).length,
      // Buyers see the products usually needed with this one (auxiliary material reminders).
      reminders: res.locals.isBuyer && res.locals.isPro ? await remindersFor(db, [item.item_id]) : [],
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;