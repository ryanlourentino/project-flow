// The rules for a listing's price and stock, shared by the My Products pages (routes/listings.js)
// and the stock API (routes/api.js), so both accept exactly the same values.
const STOCK_MAX = 1000000; // largest stock or minimum order

// Price: up to 10 digits before the point and 2 after (DECIMAL(12,2)), more than 0.
function cleanPrice(raw) {
  const text = String(raw ?? '').trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text) || Number(text) <= 0) {
    return { error: 'Price must be more than 0, with at most 2 decimals (e.g. 120 or 99.50).' };
  }
  return { price: text };
}

// Stock, minimum order and lead time: a whole number between min and max.
function cleanWhole(raw, label, min, max) {
  const text = String(raw ?? '').trim();
  if (!/^\d+$/.test(text) || Number(text) < min || Number(text) > max) {
    return { error: `${label} must be a whole number from ${min} to ${max}.` };
  }
  return { value: Number(text) };
}

module.exports = { cleanPrice, cleanWhole, STOCK_MAX };
