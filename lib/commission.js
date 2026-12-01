// Project Flow's fee (business proposal, revenue model): 2% of every materials order and 10% of every rental.
// The fee is earned once the seller accepts the order: from then on it goes through Project Flow
// (the same moment buyer and seller see each other's email and phone, lib/orders.js CONTACT_SHARED).
// An order goes to one seller, and a seller is either a Supplier (materials) or a Rental partner (rentals),
// so the seller's account type decides the rate of the whole order.
const { STATUS_GROUPS, toCents } = require('./orders');


const PERCENT = { material: 2, rental: 10 }; // whole percents, so the money math stays exact

// Statuses that earn the fee: in progress (expected) and finished (earned). Declined, Cancelled and
// Pending (not answered yet) earn nothing.
const EXPECTED = STATUS_GROUPS.active;                       // Accepted, Dispatched, On site
const EARNED = ['Delivered', 'Returned'];

const percentFor = (isRental) => (isRental ? PERCENT.rental : PERCENT.material);

// The fee in cents for an order value (decimal from MySQL) and its kind, rounded to the cent.
// Same result as feeSql below, so the pages and the totals always agree.
const commissionCents = (totalValue, isRental) => Math.round((toCents(totalValue) * percentFor(isRental)) / 100);

// The same fee in SQL, for lists and totals: po = PurchaseOrders, seller = the seller's Users row.
const feeSql = `ROUND(po.total_value * IF(seller.account_type = 'Rental', ${PERCENT.rental}, ${PERCENT.material}) / 100, 2)`;

// "2%" / "10%"
const percentText = (isRental) => `${percentFor(isRental)}%`;

// The numbers for the Admin's tiles (Manage > Orders and the dashboard): commission earned (finished orders)
// and expected (in progress), the order value through the platform, and the orders still waiting for a seller.
// Only orders with a seller: the historical orders from the source data are not Project Flow's.
async function loadSummary(db) {
  const [rows] = await db.execute(
    `SELECT po.order_status, seller.account_type = 'Rental' AS is_rental,
            COUNT(*) AS orders, SUM(po.total_value) AS value, SUM(${feeSql}) AS fee
       FROM PurchaseOrders po JOIN Users seller ON seller.user_id = po.seller_id
      GROUP BY po.order_status, is_rental`
  );
  const pick = (statuses, rental) => rows
    .filter((r) => statuses.includes(r.order_status) && (rental === undefined || Boolean(Number(r.is_rental)) === rental));
  // Money is added up in cents, counts as whole numbers.
  const sum = (statuses, field, rental) => (field === 'orders'
    ? pick(statuses, rental).reduce((total, r) => total + Number(r.orders), 0)
    : pick(statuses, rental).reduce((total, r) => total + toCents(r[field]), 0) / 100);
  const counted = [...EXPECTED, ...EARNED];
  return {
    earned: sum(EARNED, 'fee'),
    earnedOrders: sum(EARNED, 'orders'),
    earnedMaterials: sum(EARNED, 'fee', false),
    earnedRentals: sum(EARNED, 'fee', true),
    expected: sum(EXPECTED, 'fee'),
    expectedOrders: sum(EXPECTED, 'orders'),
    value: sum(counted, 'value'),
    valueOrders: sum(counted, 'orders'),
    waitingOrders: sum(STATUS_GROUPS.new, 'orders'),
    waitingValue: sum(STATUS_GROUPS.new, 'value'),
    percent: PERCENT,
  };
}

module.exports = { PERCENT, EXPECTED, EARNED, percentFor, commissionCents, feeSql, percentText, loadSummary };
