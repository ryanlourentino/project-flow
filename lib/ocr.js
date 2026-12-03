// Reading the text on a delivery receipt photo with Tesseract (OCR = optical character recognition).
// Tesseract is a program that runs on OUR server, inside the Docker image (see Dockerfile): the photo never leaves
// the server and no internet is needed. It is called with execFile (no shell), with the path of a file we saved ourselves.
//
//   readText(path)    -> { text } or { error }    the text of a photo
//   findFacts(text)   -> { date, totalCents, orderIds }    what a person looks for on a receipt
const { execFile } = require('child_process');

const COMMAND = process.env.TESSERACT_CMD || 'tesseract';
const LANGUAGES = process.env.OCR_LANGS || 'eng'; // e.g. 'eng+chi_tra' once that language data is installed
const TIMEOUT_MS = 60 * 1000;
const TEXT_MAX = 20000;        // characters kept (ProjectDocumentation.ocr_text is TEXT, 65535 bytes)
const MAX_PARALLEL = 2;        // Tesseract uses a lot of processor: a third photo waits for a free place

// Pictures Tesseract can read here (PDF would need another program to turn pages into pictures).
const READABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);
const canRead = (mimeType) => READABLE.has(mimeType);

// A tiny waiting line so only MAX_PARALLEL photos are read at the same time.
let running = 0;
const waiting = [];
function takePlace() {
  if (running < MAX_PARALLEL) { running += 1; return Promise.resolve(); }
  return new Promise((resolve) => waiting.push(resolve));
}
function givePlace() {
  const next = waiting.shift();
  if (next) next(); else running -= 1;
}

// Tidy the raw text: no empty lines in a row, no spaces at the line ends, not too long.
function cleanText(raw) {
  return String(raw)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, TEXT_MAX);
}

// Read the text of one picture file. "--psm 6": the page is one block of text lines (what a receipt is).
async function readText(filePath) {
  await takePlace();
  try {
    return await new Promise((resolve) => {
      execFile(COMMAND, [filePath, 'stdout', '-l', LANGUAGES, '--psm', '6'],
        { timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
          if (err && err.code === 'ENOENT') return resolve({ error: 'The text reader (Tesseract) is not installed on this server.' });
          if (err && err.killed) return resolve({ error: 'Reading the picture took too long.' });
          if (err) return resolve({ error: 'The text of this picture could not be read (try a JPG or PNG).' });
          return resolve({ text: cleanText(stdout) });
        });
    });
  } finally {
    givePlace();
  }
}

// ---------- What is on the receipt? ----------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n) => String(n).padStart(2, '0');

// A real calendar day? ("2026-02-31" is not.)
function validDay(year, month, day) {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// The first date found, as "YYYY-MM-DD", or null. Understands 2026-12-09, 2026/12/09, 12/09/2026 (month first, as
// in the US; if the first number is above 12 it must be the day), 9 Dec 2026 and Dec 9, 2026.
function findDate(text) {
  const found = [];
  const add = (index, y, m, d) => { if (validDay(y, m, d)) found.push({ index, iso: `${y}-${pad(m)}-${pad(d)}` }); };
  let m;
  const iso = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g;
  while ((m = iso.exec(text))) add(m.index, +m[1], +m[2], +m[3]);
  const slash = /\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/g;
  while ((m = slash.exec(text))) {
    const [a, b] = [+m[1], +m[2]];
    if (a > 12) add(m.index, +m[3], b, a); else add(m.index, +m[3], a, b);
  }
  const dayFirst = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(20\d{2})\b/g;
  while ((m = dayFirst.exec(text))) {
    const month = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    if (month > 0) add(m.index, +m[3], month, +m[1]);
  }
  const monthFirst = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/g;
  while ((m = monthFirst.exec(text))) {
    const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    if (month > 0) add(m.index, +m[3], month, +m[2]);
  }
  found.sort((a, b) => a.index - b.index);
  return found.length > 0 ? found[0].iso : null;
}

// The amount on the LAST line that says "total" (not "subtotal"), in cents, or null.
function findTotalCents(text) {
  let cents = null;
  for (const line of text.split('\n')) {
    if (!/\b(grand\s+)?total\b|amount\s+due|balance\s+due/i.test(line) || /sub\s*-?\s*total/i.test(line)) continue;
    const amounts = [...line.matchAll(/(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})\b/g)];
    if (amounts.length === 0) continue;
    const last = amounts[amounts.length - 1];
    cents = Number(last[1].replace(/,/g, '')) * 100 + Number(last[2]);
  }
  return cents;
}

// Order numbers named on the receipt ("Order No: 33505", "PO #33505"), in the order they appear.
function findOrderIds(text) {
  const ids = [];
  const pattern = /\b(?:purchase\s+order|order|p\.?\s?o\.?)\s*(?:no\.?|number|nr\.?|#)?\s*[:#.-]?\s*#?\s*(\d{1,9})\b/gi;
  let m;
  while ((m = pattern.exec(text))) {
    const id = Number(m[1]);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

const findFacts = (text) => ({ date: findDate(text), totalCents: findTotalCents(text), orderIds: findOrderIds(text) });

module.exports = { readText, canRead, cleanText, findFacts, findDate, findTotalCents, findOrderIds, TEXT_MAX };
