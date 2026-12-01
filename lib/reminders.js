// Auxiliary material reminders: products that are usually needed together with the ones a Contractor
// is buying (table ReminderRules). Used on the product page, in the cart and at checkout.
const SUGGESTIONS_PER_RULE = 3;

// Reminders for some products (itemIds). Products in excludeIds (e.g. already in the cart) are not suggested,
// and a rule is left out completely when one of those products already fits it (tie wire is in the cart: done).
// Returns one entry per rule: { reason, triggers: [names], suggestions: [{ item_id, item_name, unit, from_price, offer_count }] }.
// Only products someone sells right now (in stock, seller not rejected) are suggested.
async function remindersFor(db, itemIds, excludeIds = []) {
  const ids = [...new Set(itemIds.map(Number))].filter((n) => Number.isInteger(n) && n > 0);
  if (ids.length === 0) return [];
  const exclude = [...new Set([...ids, ...excludeIds.map(Number)])];
  // One "?" per id: the list is sent as parameters, never pasted into the SQL text.
  const idMarks = ids.map(() => '?').join(', ');
  const excludeMarks = exclude.map(() => '?').join(', ');
  const [rows] = await db.execute(
    `SELECT r.rule_id, r.reason, t.item_name AS trigger_name,
            s.item_id, s.item_name, s.unit, s.is_rentable,
            MIN(l.price) AS from_price, COUNT(l.listing_id) AS offer_count
       FROM ReminderRules r
       JOIN Items t ON t.item_name LIKE r.trigger_pattern
                   AND (r.trigger_category_id IS NULL OR t.category_id = r.trigger_category_id)
       JOIN Items s ON s.item_name LIKE r.suggest_pattern
                   AND (r.suggest_category_id IS NULL OR s.category_id = r.suggest_category_id)
                   AND t.item_name NOT LIKE r.suggest_pattern      -- tie wire doesn't remind you of tie wire
       JOIN MarketListings l ON l.item_id = s.item_id AND l.stock > 0
      WHERE r.is_active AND t.item_id IN (${idMarks}) AND s.item_id NOT IN (${excludeMarks})
        AND NOT EXISTS (SELECT 1 FROM Items x                       -- the rule is already taken care of
                         WHERE x.item_id IN (${excludeMarks}) AND x.item_name LIKE r.suggest_pattern
                           AND (r.suggest_category_id IS NULL OR x.category_id = r.suggest_category_id))
      GROUP BY r.rule_id, r.reason, t.item_name, s.item_id, s.item_name, s.unit, s.is_rentable
      ORDER BY r.rule_id, offer_count DESC, from_price`,
    [...ids, ...exclude, ...exclude]
  );

  // Group by rule; each product is suggested once (by the first rule that finds it).
  const byRule = new Map();
  const suggested = new Set();
  for (const row of rows) {
    if (!byRule.has(row.rule_id)) byRule.set(row.rule_id, { reason: row.reason, triggers: [], suggestions: [] });
    const rule = byRule.get(row.rule_id);
    if (!rule.triggers.includes(row.trigger_name)) rule.triggers.push(row.trigger_name);
    if (!suggested.has(row.item_id) && rule.suggestions.length < SUGGESTIONS_PER_RULE) {
      suggested.add(row.item_id);
      rule.suggestions.push({
        item_id: row.item_id,
        item_name: row.item_name,
        unit: row.unit,
        isRental: Boolean(Number(row.is_rentable)),
        from_price: row.from_price,
        offer_count: Number(row.offer_count),
      });
    }
  }
  return [...byRule.values()].filter((rule) => rule.suggestions.length > 0);
}

module.exports = { remindersFor };
