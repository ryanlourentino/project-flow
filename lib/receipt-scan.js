// Reading a receipt picture (OCR) and saving what was found. Shared by the Contractor's project page
// (routes/projects.js) and the site engineer's project page (routes/site.js). Moved here from routes/projects.js.
const db = require('../db');
const { diskPath } = require('./documents');
const { readText, findFacts } = require('./ocr');

// "$2,684.88" for a number of cents.
const dollars = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Read the picture of a document with Tesseract and save the text. If linkOrder is true and the text names an order
// of THIS project (for example "Order No: 33505"), the document is linked to that order.
// contractorId: the project's Contractor (only their orders can be linked).
// Returns { summary } (a sentence for the page) or { error }.
async function scanReceipt(contractorId, project, doc, linkOrder) {
  const { text, error } = await readText(diskPath(doc.doc_url));
  if (error) return { error };
  if (!text) return { summary: 'No text was found on the picture.', empty: true };
  const facts = findFacts(text);
  let linked = null;
  if (linkOrder && facts.orderIds.length > 0) {
    const [own] = await db.execute(
      `SELECT order_id FROM PurchaseOrders WHERE proj_id = ? AND contractor_id = ? AND order_id IN (${facts.orderIds.map(() => '?').join(', ')})`,
      [project.proj_id, contractorId, ...facts.orderIds]
    );
    const ownIds = new Set(own.map((o) => o.order_id));
    linked = facts.orderIds.find((id) => ownIds.has(id)) ?? null;
  }
  await db.execute(
    'UPDATE ProjectDocumentation SET ocr_text = ?, ocr_at = NOW(), order_id = COALESCE(?, order_id) WHERE doc_id = ?',
    [text, linked, doc.doc_id]
  );
  const found = [];
  if (facts.date) found.push(`date ${facts.date}`);
  if (facts.totalCents !== null) found.push(`total ${dollars(facts.totalCents)}`);
  if (linked) found.push(`linked to order #${linked}`);
  return { summary: found.length > 0 ? `Read the receipt: ${found.join(', ')}.` : 'The text was read (no date or total found).' };
}

module.exports = { dollars, scanReceipt };
