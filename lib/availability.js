// Rental availability: can this many machines be rented on these days?
//
// A rental listing's stock is the FLEET: how many machines the Rental partner owns. It never goes down
// when a machine is booked. Instead a machine counts as taken on the days of a booking. A booking is a
// rental line that is still waiting for the seller's answer or accepted, in an order that is still running
// (Pending, Accepted, Dispatched, On site). Declined, Cancelled and Returned orders free their machines.
//
// A new rental fits when, on EVERY day of its period, fleet - already booked >= machines wanted.
const { dayNumber, dayText, isoDay, today } = require('./orders');

const SEARCH_DAYS = 180; // how far ahead "next free" looks

// All running bookings of one listing that end today or later: [{ start, end, quantity }] (day numbers).
// db can be the pool or a connection; forUpdate = true reads the latest data inside a transaction.
async function loadBookings(db, listingId, forUpdate = false) {
  const [rows] = await db.execute(
    `SELECT oi.quantity, oi.rent_start, oi.rent_end
       FROM OrderItems oi
       JOIN PurchaseOrders po ON po.order_id = oi.order_id
      WHERE oi.listing_id = ?
        AND oi.rent_start IS NOT NULL AND oi.rent_end >= CURDATE()
        AND oi.line_status IN ('Pending', 'Accepted')
        AND po.order_status IN ('Pending', 'Accepted', 'Dispatched', 'On site')
      ${forUpdate ? 'FOR UPDATE' : ''}`,
    [listingId]
  );
  return rows.map((r) => ({
    start: dayNumber(isoDay(r.rent_start)),
    end: dayNumber(isoDay(r.rent_end)),
    quantity: Number(r.quantity),
  }));
}

// The most machines booked on one single day between start and end (day numbers, both included).
function peakBooked(bookings, start, end) {
  let peak = 0;
  for (let day = start; day <= end; day += 1) {
    let booked = 0;
    for (const b of bookings) if (b.start <= day && day <= b.end) booked += b.quantity;
    if (booked > peak) peak = booked;
  }
  return peak;
}

// How many machines are free for the whole period.
const freeUnits = (fleet, bookings, start, end) => Math.max(0, fleet - peakBooked(bookings, start, end));

// The first start day (from `from` on) when `quantity` machines are free for `days` days in a row, or null.
function nextFreeStart(fleet, bookings, quantity, days, from) {
  for (let start = from; start < from + SEARCH_DAYS; start += 1) {
    if (freeUnits(fleet, bookings, start, start + days - 1) >= quantity) return start;
  }
  return null;
}

// The sentence for a rental that does not fit: how many are free and when it would fit.
function shortageText(fleet, bookings, quantity, start, end) {
  const free = freeUnits(fleet, bookings, start, end);
  const machines = (n) => `${n} ${n === 1 ? 'machine' : 'machines'}`;
  let text = free === 0
    ? 'All machines are booked on some of these days.'
    : `Only ${machines(free)} free on all of these days.`;
  const next = nextFreeStart(fleet, bookings, quantity, end - start + 1, start + 1);
  if (next !== null) text += ` The same period is free from ${dayText(next)}.`;
  return text;
}

// One call for the routes: { free, fits, text } for a listing, a period (day numbers) and a quantity.
async function checkRental(db, listing, quantity, start, end, forUpdate = false) {
  const bookings = await loadBookings(db, listing.listing_id, forUpdate);
  const free = freeUnits(Number(listing.stock), bookings, start, end);
  const fits = quantity <= free;
  return { free, fits, text: fits ? null : shortageText(Number(listing.stock), bookings, quantity, start, end) };
}

// The bookings of a listing as short texts for the item page: "5 Dec - 8 Dec: 1 machine booked".
function bookingList(bookings, limit = 6) {
  const fmt = (n) => new Date(n * 86400000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return bookings
    .filter((b) => b.end >= today())
    .sort((a, b) => a.start - b.start)
    .slice(0, limit)
    .map((b) => ({ text: `${fmt(b.start)} - ${fmt(b.end)}`, quantity: b.quantity }));
}

module.exports = { loadBookings, peakBooked, freeUnits, nextFreeStart, shortageText, checkRental, bookingList };
