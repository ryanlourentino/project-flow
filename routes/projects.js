// Projects: a Contractor's construction projects (name, site address, phase), and per project its orders and
// documents (delivery receipts, bills, QA checklists, site photos). app.js only lets Contractors in.
const express = require('express');
const db = require('../db');
const {
  DOC_TYPES, MAX_BYTES, receiveFile, looksLikeItsType, storedPath, diskPath, removeFile, sizeText,
} = require('../lib/documents');
const { readText, canRead, findFacts, TEXT_MAX } = require('../lib/ocr');
const { teamData } = require('../lib/project-team');

const router = express.Router();
const NAME_MAX = 255;    // Projects.proj_name is VARCHAR(255)
const ADDRESS_MAX = 255; // Projects.proj_address is VARCHAR(255)
const PHASES = ['Planning', 'Foundation', 'Structure', 'Finishing', 'Completed']; // in construction order
const TITLE_MAX = 150;   // ProjectDocumentation.title is VARCHAR(150)

// Every Contractor account has a row in Contractors; Projects point to that row, not to Users.
async function contractorIdOf(user) {
  const [rows] = await db.execute('SELECT contractor_id FROM Contractors WHERE user_id = ?', [user.user_id]);
  return rows[0] ? rows[0].contractor_id : null;
}

// The phase dropdown: every phase, with the chosen one marked.
const phaseOptions = (selected) => PHASES.map((name) => ({ name, selected: name === selected }));

// READ: the Contractor's projects, in construction order (Planning first, Completed last), then by name.
async function loadProjects(contractorId, opts = {}) {
  const [rows] = await db.execute(
    `SELECT proj_id, proj_name, proj_address, proj_phase
       FROM Projects
      WHERE contractor_id = ?
      ORDER BY FIELD(proj_phase, ${PHASES.map(() => '?').join(', ')}), proj_name`,
    [contractorId, ...PHASES]
  );
  return rows.map((p) => {
    if (p.proj_id !== opts.editId) return { ...p, isCompleted: p.proj_phase === 'Completed' };
    const typed = opts.editValues || {};
    return {
      ...p,
      editing: true,
      editName: typed.name ?? p.proj_name,
      editAddress: typed.address ?? p.proj_address ?? '',
      editPhases: phaseOptions(typed.phase ?? p.proj_phase),
    };
  });
}

// Send only the list fragment (the part HTMX swaps).
// opts: message / error, newName / newAddress / newPhase (keep the add form), editId / editValues (edit row).
async function renderList(req, res, opts = {}) {
  res.render('partials/project-list', { layout: false, ...(await pageData(req, opts)) });
}

async function pageData(req, opts = {}) {
  const projects = await loadProjects(req.contractorId, opts);
  return {
    projects,
    activeCount: projects.filter((p) => p.proj_phase !== 'Completed').length,
    message: opts.message,
    error: opts.error,
    newName: opts.newName,
    newAddress: opts.newAddress,
    newPhases: phaseOptions(opts.newPhase ?? 'Planning'),
    nameMax: NAME_MAX,
    addressMax: ADDRESS_MAX,
  };
}

// Name (required), site address (optional) and phase (one of PHASES): the same rules for adding and editing.
function cleanProject(body) {
  const name = String(body.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Project name is required.' };
  if (name.length > NAME_MAX) return { error: `Project name must be at most ${NAME_MAX} characters.` };
  const address = String(body.address ?? '').trim().replace(/\s+/g, ' ');
  if (address.length > ADDRESS_MAX) return { error: `Site address must be at most ${ADDRESS_MAX} characters.` };
  const phase = String(body.phase ?? '');
  if (!PHASES.includes(phase)) return { error: 'Please choose a phase from the list.' };
  return { project: { name, address: address || null, phase } };
}

// Wrap every handler: an unexpected error is logged and a short message is sent instead of crashing.
const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('Projects error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// Runs before every route in this file: find the Contractor row of the logged-in user.
router.use(async (req, res, next) => {
  try {
    req.contractorId = await contractorIdOf(req.user);
    if (!req.contractorId) return res.status(403).render('forbidden', { title: 'No access' });
    next();
  } catch (err) {
    next(err);
  }
});

// Full page
router.get('/', safe(async (req, res) => {
  res.render('projects/index', { title: 'Projects', ...(await pageData(req)) });
}));

// Fragment only (used by the Cancel button)
router.get('/list', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/projects'); // typed in the address bar
  await renderList(req, res);
}));

// CREATE
router.post('/', safe(async (req, res) => {
  const keep = { newName: req.body.name, newAddress: req.body.address, newPhase: req.body.phase };
  const { project, error } = cleanProject(req.body);
  if (error) return renderList(req, res, { error, ...keep });
  await db.execute(
    'INSERT INTO Projects (contractor_id, proj_name, proj_address, proj_phase) VALUES (?, ?, ?, ?)',
    [req.contractorId, project.name, project.address, project.phase]
  );
  await renderList(req, res, { message: `Project "${project.name}" was added.` });
}));

// Find one of the Contractor's OWN projects (another contractor's id gives "not found").
async function findOwnProject(req, id) {
  const [rows] = await db.execute(
    'SELECT proj_id, proj_name FROM Projects WHERE proj_id = ? AND contractor_id = ?',
    [id, req.contractorId]
  );
  return rows[0];
}

// Show one row as an edit form
router.get('/:id(\\d+)/edit', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect('/projects');
  const project = await findOwnProject(req, Number(req.params.id));
  if (!project) return renderList(req, res, { error: 'That project no longer exists.' });
  await renderList(req, res, { editId: project.proj_id });
}));

// UPDATE
router.put('/:id(\\d+)', safe(async (req, res) => {
  const found = await findOwnProject(req, Number(req.params.id));
  if (!found) return renderList(req, res, { error: 'That project no longer exists.' });
  const { project, error } = cleanProject(req.body);
  if (error) return renderList(req, res, { error, editId: found.proj_id, editValues: req.body });
  await db.execute(
    `UPDATE Projects SET proj_name = ?, proj_address = ?, proj_phase = ?
      WHERE proj_id = ? AND contractor_id = ?`,
    [project.name, project.address, project.phase, found.proj_id, req.contractorId]
  );
  await renderList(req, res, { message: `Project "${project.name}" was saved.` });
}));

// DELETE (refused while documents still belong to the project)
router.delete('/:id(\\d+)', safe(async (req, res) => {
  const project = await findOwnProject(req, Number(req.params.id));
  if (!project) return renderList(req, res, { error: 'That project no longer exists.' });
  try {
    await db.execute('DELETE FROM Projects WHERE proj_id = ? AND contractor_id = ?', [project.proj_id, req.contractorId]);
  } catch (err) {
    if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      return renderList(req, res, { error: `Cannot delete "${project.proj_name}": it still has documents or orders.` });
    }
    throw err;
  }
  await renderList(req, res, { message: `Project "${project.proj_name}" was deleted.` });
}));

// ---------- One project: its orders and documents ----------

// READ: the project page's data. form: what was typed in the upload form (kept after an error);
// without it, ?order=<id> pre-selects an order and "Delivery receipt" (the link from an order page).
// edit: { docId, values }: show that document as an edit form (values = what was typed, after an error).
// view: q (search words), textDocId / textValue (show that document's text as an editor).
async function projectData(req, project, form = {}, edit = {}, view = {}) {
  const [orders] = await db.execute(
    `SELECT po.order_id, po.ordered_at, po.order_status, po.total_value, u.company_name AS seller_name
       FROM PurchaseOrders po JOIN Users u ON u.user_id = po.seller_id
      WHERE po.proj_id = ? AND po.contractor_id = ?
      ORDER BY po.ordered_at DESC, po.order_id DESC`,
    [project.proj_id, req.contractorId]
  );
  // Search: the words may be in the title, the file name or the text read from the picture (% and _ are plain letters).
  const q = String(view.q ?? '').trim().slice(0, 100);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const [[{ doc_count: docCount }]] = await db.execute(
    'SELECT COUNT(*) AS doc_count FROM ProjectDocumentation WHERE proj_id = ?', [project.proj_id]);
  const [docs] = await db.execute(
    `SELECT d.doc_id, d.doc_type, d.title, d.file_name, d.mime_type, d.file_size, d.order_id, d.uploaded_at, d.ocr_text
       FROM ProjectDocumentation d
      WHERE d.proj_id = ?
        ${q ? 'AND (d.title LIKE ? OR d.file_name LIKE ? OR d.ocr_text LIKE ?)' : ''}
      ORDER BY d.uploaded_at DESC, d.doc_id DESC`,
    q ? [project.proj_id, like, like, like] : [project.proj_id]
  );
  const orderId = Number(form.order_id);
  const docType = form.doc_type ?? 'Delivery receipt';
  const spentCents = orders
    .filter((o) => !['Declined', 'Cancelled'].includes(o.order_status))
    .reduce((sum, o) => sum + Math.round(Number(o.total_value) * 100), 0);
  return {
    project,
    orders,
    spent: spentCents / 100,
    docCount,
    q,
    documents: docs.map((d) => {
      const doc = {
        ...d,
        ocr_text: undefined, // the long text is sent to the page only for the document being edited
        size: sizeText(d.file_size),
        isImage: d.mime_type.startsWith('image/'),
        canRead: canRead(d.mime_type) && req.res.locals.isPro, // reading receipts is a Professional tool
        hasText: Boolean(d.ocr_text),
        facts: d.ocr_text ? factsForList(d.ocr_text) : null,
        foundInText: Boolean(q && d.ocr_text && d.ocr_text.toLowerCase().includes(q.toLowerCase())
          && !`${d.title} ${d.file_name}`.toLowerCase().includes(q.toLowerCase())),
      };
      if (d.doc_id === view.textDocId) {
        return { ...doc, textEditing: true, textValue: view.textValue ?? d.ocr_text ?? '', textMax: TEXT_MAX };
      }
      if (d.doc_id !== edit.docId) return doc;
      // The edit form starts with the saved values, or with what was typed when something was wrong.
      const typed = edit.values || {};
      const typedOrder = typed.order_id !== undefined ? Number(typed.order_id) : d.order_id;
      const typedType = typed.doc_type ?? d.doc_type;
      return {
        ...doc,
        editing: true,
        editTitle: typed.title ?? d.title,
        editTypeOptions: DOC_TYPES.map((t) => ({ name: t, selected: t === typedType })),
        editOrderOptions: orders.map((o) => ({ ...o, selected: o.order_id === typedOrder })),
      };
    }),
    docTypeOptions: DOC_TYPES.map((t) => ({ name: t, selected: t === docType })),
    orderOptions: orders.map((o) => ({ ...o, selected: o.order_id === orderId })),
    typedTitle: form.title ?? '',
    titleMax: TITLE_MAX,
    maxMb: MAX_BYTES / 1024 / 1024,
  };
}

async function findProject(req, id) {
  const [rows] = await db.execute(
    'SELECT proj_id, proj_name, proj_address, proj_phase FROM Projects WHERE proj_id = ? AND contractor_id = ?',
    [id, req.contractorId]
  );
  return rows[0];
}

// Send the documents part (#documents) after an upload, edit or delete.
async function renderDocuments(req, res, project, opts = {}) {
  res.render('partials/project-documents', {
    layout: false, ...(await projectData(req, project, opts.form, opts.edit, opts.view)), message: opts.message, error: opts.error,
  });
}

// "$2,684.88" for a number of cents.
const dollars = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// The short line under a document in the list: the date and total found in its text.
function factsForList(text) {
  const { date, totalCents } = findFacts(text);
  if (!date && totalCents === null) return null;
  return { date, total: totalCents === null ? null : dollars(totalCents) };
}

// Read the picture of a document with Tesseract and save the text. If linkOrder is true and the text names an order
// of THIS project (for example "Order No: 33505"), the document is linked to that order.
// Returns { summary } (a sentence for the page) or { error }.
async function scanDocument(req, project, doc, linkOrder) {
  const { text, error } = await readText(diskPath(doc.doc_url));
  if (error) return { error };
  if (!text) return { summary: 'No text was found on the picture.', empty: true };
  const facts = findFacts(text);
  let linked = null;
  if (linkOrder && facts.orderIds.length > 0) {
    const [own] = await db.execute(
      `SELECT order_id FROM PurchaseOrders WHERE proj_id = ? AND contractor_id = ? AND order_id IN (${facts.orderIds.map(() => '?').join(', ')})`,
      [project.proj_id, req.contractorId, ...facts.orderIds]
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

// Check the kind, title and order typed in the upload or edit form. Returns { values } or { error }.
// fallbackTitle: used when the title is empty (the file name).
async function cleanDocumentFields(req, project, body, fallbackTitle) {
  const docType = String(body.doc_type ?? '');
  if (!DOC_TYPES.includes(docType)) return { error: 'Please choose what kind of document it is.' };
  const title = String(body.title ?? '').trim().replace(/\s+/g, ' ') || String(fallbackTitle ?? '').slice(0, TITLE_MAX);
  if (!title) return { error: 'Please type a title.' };
  if (title.length > TITLE_MAX) return { error: `The title can have at most ${TITLE_MAX} characters.` };
  // The linked order (optional) must be an order of this project.
  let orderId = null;
  if (body.order_id) {
    const [orders] = await db.execute(
      'SELECT order_id FROM PurchaseOrders WHERE order_id = ? AND proj_id = ? AND contractor_id = ?',
      [Number(body.order_id) || 0, project.proj_id, req.contractorId]
    );
    if (orders.length === 0) return { error: 'Please choose one of this project\'s orders (or none).' };
    orderId = orders[0].order_id;
  }
  return { values: { docType, title, orderId } };
}

// The project page (full page).
router.get('/:id(\\d+)', safe(async (req, res) => {
  const project = await findProject(req, Number(req.params.id));
  if (!project) return res.status(404).render('orders/missing', { title: 'Project not found', backLink: '/projects' });
  res.render('projects/show', {
    title: project.proj_name,
    ...(await projectData(req, project, { order_id: req.query.order })),
    team: await teamData(project), // the site team (views/partials/project-team.hbs, routes/project-team.js)
  });
}));

// CREATE: upload a document. receiveFile (multer) saves the file first; if anything is wrong afterwards,
// the saved file is deleted again, so no file stays on disk without its row in the database.
router.post('/:id(\\d+)/documents', receiveFile, safe(async (req, res) => {
  const fail = async (project, error) => {
    if (req.file) await removeFile(req.file.path);
    if (!project) return res.send(`<div class="alert alert-danger" role="alert">${error}</div>`);
    return renderDocuments(req, res, project, { error, form: req.body });
  };
  const project = await findProject(req, Number(req.params.id));
  if (!project) return fail(null, 'That project no longer exists.');
  if (req.uploadError) return fail(project, req.uploadError);
  if (!req.file) return fail(project, 'Please choose a file (PDF, JPG, PNG or WEBP).');
  if (!(await looksLikeItsType(req.file))) return fail(project, 'This file is not a real PDF or picture.');

  const { values, error } = await cleanDocumentFields(req, project, req.body, req.file.originalname);
  if (error) return fail(project, error);
  const { docType, title, orderId } = values;

  const [saved] = await db.execute(
    `INSERT INTO ProjectDocumentation (proj_id, order_id, doc_type, title, doc_url, file_name, mime_type, file_size)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [project.proj_id, orderId, docType, title, storedPath(req.file), req.file.originalname.slice(0, 255),
      req.file.mimetype, req.file.size]
  );
  // A picture with the "read the text" box ticked is read now. If that does not work, the upload still counts.
  if (req.body.ocr && canRead(req.file.mimetype) && res.locals.isPro) {
    const scan = await scanDocument(req, project, { doc_id: saved.insertId, doc_url: storedPath(req.file) }, !orderId);
    if (scan.error) return renderDocuments(req, res, project, { message: `"${title}" was uploaded.`, error: scan.error });
    return renderDocuments(req, res, project, { message: `"${title}" was uploaded. ${scan.summary}` });
  }
  await renderDocuments(req, res, project, { message: `"${title}" was uploaded.` });
}));

// One document of one of the Contractor's own projects.
async function findDocument(req, projectId, docId) {
  const [rows] = await db.execute(
    `SELECT d.doc_id, d.title, d.doc_url, d.file_name, d.mime_type, d.order_id
       FROM ProjectDocumentation d JOIN Projects p ON p.proj_id = d.proj_id
      WHERE d.doc_id = ? AND d.proj_id = ? AND p.contractor_id = ?`,
    [docId, projectId, req.contractorId]
  );
  return rows[0];
}

// READ: open the file (only for the project's own Contractor).
router.get('/:id(\\d+)/documents/:docId(\\d+)/file', safe(async (req, res) => {
  const doc = await findDocument(req, Number(req.params.id), Number(req.params.docId));
  if (!doc) return res.status(404).send('Document not found.');
  res.set({
    'Content-Type': doc.mime_type,
    // inline: the browser shows it (PDF viewer / picture); the name is used when the user saves it
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`,
    'X-Content-Type-Options': 'nosniff', // the browser must trust Content-Type, never guess
  });
  res.sendFile(diskPath(doc.doc_url), (err) => {
    if (err && !res.headersSent) res.status(404).send('The file is missing on the server.');
  });
}));

// The documents part again (the "Cancel" of an edit form).
router.get('/:id(\\d+)/documents', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/projects/${req.params.id}`);
  const project = await findProject(req, Number(req.params.id));
  if (!project) return res.send('<div class="alert alert-danger" role="alert">That project no longer exists.</div>');
  await renderDocuments(req, res, project);
}));

// SEARCH: only the table, for the words typed in the search box (title, file name or the text read from the picture).
router.get('/:id(\\d+)/documents/search', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/projects/${req.params.id}`);
  const project = await findProject(req, Number(req.params.id));
  if (!project) return res.send('<div class="alert alert-danger" role="alert">That project no longer exists.</div>');
  res.render('partials/document-table', { layout: false, ...(await projectData(req, project, {}, {}, { q: req.query.q })) });
}));

// READ OCR: read (or read again) the text on a picture.
router.post('/:id(\\d+)/documents/:docId(\\d+)/ocr', safe(async (req, res) => {
  const project = await findProject(req, Number(req.params.id));
  if (!project) return res.send('<div class="alert alert-danger" role="alert">That project no longer exists.</div>');
  const doc = await findDocument(req, project.proj_id, Number(req.params.docId));
  if (!doc) return renderDocuments(req, res, project, { error: 'That document no longer exists.' });
  if (!res.locals.isPro) {
    return renderDocuments(req, res, project, { error: 'Reading receipts automatically is a Professional plan tool. You can still type the text yourself.' });
  }
  if (!canRead(doc.mime_type)) {
    return renderDocuments(req, res, project, { error: 'Only pictures (JPG, PNG, WEBP) can be read. For a PDF you can type the text yourself.' });
  }
  const scan = await scanDocument(req, project, doc, !doc.order_id);
  if (scan.error) return renderDocuments(req, res, project, { error: scan.error });
  await renderDocuments(req, res, project, scan.empty
    ? { error: `"${doc.title}": ${scan.summary}` }
    : { message: `"${doc.title}": ${scan.summary}`, view: { textDocId: doc.doc_id } });
}));

// Show the text of one document in an editor (the Contractor checks what the reader got wrong).
router.get('/:id(\\d+)/documents/:docId(\\d+)/text', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/projects/${req.params.id}`);
  const project = await findProject(req, Number(req.params.id));
  if (!project) return res.send('<div class="alert alert-danger" role="alert">That project no longer exists.</div>');
  const doc = await findDocument(req, project.proj_id, Number(req.params.docId));
  if (!doc) return renderDocuments(req, res, project, { error: 'That document no longer exists.' });
  await renderDocuments(req, res, project, { view: { textDocId: doc.doc_id } });
}));

// UPDATE the text (typed or corrected). Empty = remove the text.
router.put('/:id(\\d+)/documents/:docId(\\d+)/text', safe(async (req, res) => {
  const project = await findProject(req, Number(req.params.id));
  if (!project) return res.send('<div class="alert alert-danger" role="alert">That project no longer exists.</div>');
  const doc = await findDocument(req, project.proj_id, Number(req.params.docId));
  if (!doc) return renderDocuments(req, res, project, { error: 'That document no longer exists.' });
  const text = String(req.body.text ?? '').replace(/\r\n/g, '\n').trim();
  if (text.length > TEXT_MAX) {
    return renderDocuments(req, res, project, { error: `The text can have at most ${TEXT_MAX} characters.`, view: { textDocId: doc.doc_id, textValue: text } });
  }
  await db.execute('UPDATE ProjectDocumentation SET ocr_text = ?, ocr_at = NOW() WHERE doc_id = ?', [text || null, doc.doc_id]);
  await renderDocuments(req, res, project, { message: text ? `The text of "${doc.title}" was saved.` : `The text of "${doc.title}" was removed.` });
}));

// Show one document as an edit form.
router.get('/:id(\\d+)/documents/:docId(\\d+)/edit', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/projects/${req.params.id}`);
  const project = await findProject(req, Number(req.params.id));
  if (!project) return res.send('<div class="alert alert-danger" role="alert">That project no longer exists.</div>');
  const doc = await findDocument(req, project.proj_id, Number(req.params.docId));
  if (!doc) return renderDocuments(req, res, project, { error: 'That document no longer exists.' });
  await renderDocuments(req, res, project, { edit: { docId: doc.doc_id } });
}));

// UPDATE: change the kind, title and order, and (optionally) replace the file.
// A new file is checked like an upload; the old file is deleted only after the database row is updated.
router.put('/:id(\\d+)/documents/:docId(\\d+)', receiveFile, safe(async (req, res) => {
  const docId = Number(req.params.docId);
  const project = await findProject(req, Number(req.params.id));
  const fail = async (error) => {
    if (req.file) await removeFile(req.file.path);
    if (!project) return res.send(`<div class="alert alert-danger" role="alert">${error}</div>`);
    return renderDocuments(req, res, project, { error, edit: { docId, values: req.body } });
  };
  if (!project) return fail('That project no longer exists.');
  const doc = await findDocument(req, project.proj_id, docId);
  if (!doc) {
    if (req.file) await removeFile(req.file.path);
    return renderDocuments(req, res, project, { error: 'That document no longer exists.' });
  }
  if (req.uploadError) return fail(req.uploadError);
  if (req.file && !(await looksLikeItsType(req.file))) return fail('This file is not a real PDF or picture.');
  const { values, error } = await cleanDocumentFields(req, project, req.body, null); // editing: a title is required
  if (error) return fail(error);

  if (req.file) {
    await db.execute(
      `UPDATE ProjectDocumentation
          SET doc_type = ?, title = ?, order_id = ?, doc_url = ?, file_name = ?, mime_type = ?, file_size = ?,
              ocr_text = NULL, ocr_at = NULL
        WHERE doc_id = ?`,
      [values.docType, values.title, values.orderId, storedPath(req.file), req.file.originalname.slice(0, 255),
        req.file.mimetype, req.file.size, doc.doc_id]
    );
    await removeFile(diskPath(doc.doc_url)); // the old file is not needed any more
  } else {
    await db.execute('UPDATE ProjectDocumentation SET doc_type = ?, title = ?, order_id = ? WHERE doc_id = ?',
      [values.docType, values.title, values.orderId, doc.doc_id]);
  }
  await renderDocuments(req, res, project, { message: `"${values.title}" was saved${req.file ? ' with the new file (read its text again if you need it)' : ''}.` });
}));

// DELETE: the row and the file.
router.delete('/:id(\\d+)/documents/:docId(\\d+)', safe(async (req, res) => {
  const project = await findProject(req, Number(req.params.id));
  if (!project) return res.send('<div class="alert alert-danger" role="alert">That project no longer exists.</div>');
  const doc = await findDocument(req, project.proj_id, Number(req.params.docId));
  if (!doc) return renderDocuments(req, res, project, { error: 'That document no longer exists.' });
  await db.execute('DELETE FROM ProjectDocumentation WHERE doc_id = ?', [doc.doc_id]);
  await removeFile(diskPath(doc.doc_url));
  await renderDocuments(req, res, project, { message: `"${doc.title}" was deleted.` });
}));

module.exports = router;
