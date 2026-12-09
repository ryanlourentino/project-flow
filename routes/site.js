// The site engineer's pages (app.js lets only SiteEngineer accounts in). A site engineer works on the projects whose
// site team they are on (ProjectMembers.user_id): they see the team, the orders (what is coming, without prices) and
// the documents, and they upload delivery receipts and site photos. Their dashboard is in routes/dashboard.js.
//   GET    /site/projects/:id                          the project page
//   POST   /site/projects/:id/documents                upload a document (OCR if the company is on Professional)
//   GET    /site/projects/:id/documents/:docId/file    open a document
//   DELETE /site/projects/:id/documents/:docId         delete a document they uploaded themselves
//   GET    /site/projects/:id/bim/:modelId/file        download a BIM model (they see the models, they don't upload)
//   POST   /site/join                                  join another project of the company with a new code
const express = require('express');
const db = require('../db');
const {
  DOC_TYPES, MAX_BYTES, receiveFile, looksLikeItsType, storedPath, diskPath, removeFile, sizeText,
} = require('../lib/documents');
const { canRead } = require('../lib/ocr');
const { scanReceipt } = require('../lib/receipt-scan');
const { engineerOf, companyIsPro, findEngineerProject, findInvite } = require('../lib/site-engineers');
const { notify } = require('../lib/notify');
const { loadModels, diskPath: modelPath } = require('../lib/bim');

const router = express.Router();
const TITLE_MAX = 150; // ProjectDocumentation.title is VARCHAR(150)
const alert = (text) => `<div class="alert alert-danger" role="alert">${text}</div>`;

// Wrap every handler: an unexpected error is logged and a short message is sent instead of crashing.
const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('Site engineer page error:', err);
    res.send(alert('Something went wrong. Please reload the page.'));
  }
};

// Runs before every route: the site engineer's row (name and company), and whether the company is on Professional.
router.use(async (req, res, next) => {
  try {
    req.engineer = await engineerOf(req.user.user_id);
    if (!req.engineer) return res.status(403).render('forbidden', { title: 'No access' });
    res.locals.isPro = await companyIsPro(req.engineer.contractor_id); // reading receipts is a Professional tool
    next();
  } catch (err) {
    next(err);
  }
});

// ---------- One project ----------

// READ: the project's team, orders (with their lines, no prices) and documents.
// opts: message / error, form (what was typed in the upload form, kept after an error).
async function projectData(req, project, opts = {}) {
  const [team] = await db.execute(
    `SELECT member_name, member_role, phone, email, user_id = ? AS is_me
       FROM ProjectMembers WHERE proj_id = ?
      ORDER BY FIELD(member_role, 'Project manager', 'Site engineer', 'Foreman', 'Safety officer', 'Procurement', 'Other'), member_name`,
    [req.user.user_id, project.proj_id]
  );
  const [orders] = await db.execute(
    `SELECT po.order_id, po.ordered_at, po.order_status, po.planned_date, po.seller_note, u.company_name AS seller_name
       FROM PurchaseOrders po JOIN Users u ON u.user_id = po.seller_id
      WHERE po.proj_id = ? AND po.contractor_id = ?
      ORDER BY po.ordered_at DESC, po.order_id DESC`,
    [project.proj_id, project.contractor_id]
  );
  const lines = new Map(); // order_id -> its lines
  if (orders.length) {
    const [rows] = await db.execute(
      `SELECT oi.order_id, oi.quantity, oi.line_status, oi.rent_start, oi.rent_end, i.item_name, i.unit, i.is_rentable
         FROM OrderItems oi JOIN Items i ON i.item_id = oi.item_id
        WHERE oi.order_id IN (${orders.map(() => '?').join(', ')})
        ORDER BY i.item_name`,
      orders.map((o) => o.order_id)
    );
    rows.forEach((r) => lines.set(r.order_id, [...(lines.get(r.order_id) || []), { ...r, declined: r.line_status === 'Declined' }]));
  }
  const [docs] = await db.execute(
    `SELECT d.doc_id, d.doc_type, d.title, d.file_name, d.mime_type, d.file_size, d.order_id, d.uploaded_at, d.uploaded_by,
            d.ocr_text IS NOT NULL AS has_text, se.full_name AS uploader_name
       FROM ProjectDocumentation d
       LEFT JOIN SiteEngineers se ON se.user_id = d.uploaded_by
      WHERE d.proj_id = ?
      ORDER BY d.uploaded_at DESC, d.doc_id DESC`,
    [project.proj_id]
  );
  const form = opts.form || {};
  const docType = form.doc_type ?? 'Delivery receipt';
  const orderId = Number(form.order_id);
  return {
    project,
    companyName: req.user.company_name,
    team,
    orders: orders.map((o) => ({ ...o, lines: lines.get(o.order_id) || [] })),
    documents: docs.map((d) => ({
      ...d,
      size: sizeText(d.file_size),
      isImage: d.mime_type.startsWith('image/'),
      isMine: d.uploaded_by === req.user.user_id,
    })),
    docTypeOptions: DOC_TYPES.map((t) => ({ name: t, selected: t === docType })),
    orderOptions: orders.map((o) => ({ ...o, selected: o.order_id === orderId })),
    typedTitle: form.title ?? '',
    titleMax: TITLE_MAX,
    maxMb: MAX_BYTES / 1024 / 1024,
    bimModels: await loadModels(project.proj_id), // read only (the Contractor uploads them)
    message: opts.message,
    error: opts.error,
  };
}

// Send the documents part again (#site-documents) after an upload or delete.
async function renderDocuments(req, res, project, opts = {}) {
  res.render('partials/site-documents', { layout: false, ...(await projectData(req, project, opts)) });
}

const findProject = (req) => findEngineerProject(req.user.user_id, Number(req.params.id));

// The project page (full page).
router.get('/projects/:id(\\d+)', safe(async (req, res) => {
  const project = await findProject(req);
  if (!project) return res.status(404).render('orders/missing', { title: 'Project not found', backLink: '/dashboard' });
  res.render('site/project', { title: project.proj_name, ...(await projectData(req, project)) });
}));

// Check the kind, title and order of an upload. Returns { values } or { error }.
async function cleanFields(project, body, fallbackTitle) {
  const docType = String(body.doc_type ?? '');
  if (!DOC_TYPES.includes(docType)) return { error: 'Please choose what kind of document it is.' };
  const title = String(body.title ?? '').trim().replace(/\s+/g, ' ') || String(fallbackTitle ?? '').slice(0, TITLE_MAX);
  if (!title) return { error: 'Please type a title.' };
  if (title.length > TITLE_MAX) return { error: `The title can have at most ${TITLE_MAX} characters.` };
  let orderId = null;
  if (body.order_id) {
    const [orders] = await db.execute(
      'SELECT order_id FROM PurchaseOrders WHERE order_id = ? AND proj_id = ? AND contractor_id = ?',
      [Number(body.order_id) || 0, project.proj_id, project.contractor_id]);
    if (orders.length === 0) return { error: 'Please choose one of this project\'s orders (or none).' };
    orderId = orders[0].order_id;
  }
  return { values: { docType, title, orderId } };
}

// CREATE: upload a document (the same checks as the Contractor's upload). If anything is wrong, the saved file is deleted.
router.post('/projects/:id(\\d+)/documents', receiveFile, safe(async (req, res) => {
  const project = await findProject(req);
  const fail = async (error) => {
    if (req.file) await removeFile(req.file.path);
    if (!project) return res.send(alert(error));
    return renderDocuments(req, res, project, { error, form: req.body });
  };
  if (!project) return fail('You are no longer on this project\'s team.');
  if (req.uploadError) return fail(req.uploadError);
  if (!req.file) return fail('Please choose a file (PDF, JPG, PNG or WEBP).');
  if (!(await looksLikeItsType(req.file))) return fail('This file is not a real PDF or picture.');
  const { values, error } = await cleanFields(project, req.body, req.file.originalname);
  if (error) return fail(error);

  const [saved] = await db.execute(
    `INSERT INTO ProjectDocumentation (proj_id, order_id, doc_type, title, doc_url, file_name, mime_type, file_size, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [project.proj_id, values.orderId, values.docType, values.title, storedPath(req.file), req.file.originalname.slice(0, 255),
      req.file.mimetype, req.file.size, req.user.user_id]
  );
  const done = `"${values.title}" was uploaded.`;
  if (req.body.ocr && canRead(req.file.mimetype) && res.locals.isPro) {
    const scan = await scanReceipt(project.contractor_id, project, { doc_id: saved.insertId, doc_url: storedPath(req.file) }, !values.orderId);
    if (scan.error) return renderDocuments(req, res, project, { message: done, error: scan.error });
    return renderDocuments(req, res, project, { message: `${done} ${scan.summary}` });
  }
  await renderDocuments(req, res, project, { message: done });
}));

// One document of a project the site engineer is on.
async function findDocument(project, docId) {
  const [rows] = await db.execute(
    'SELECT doc_id, title, doc_url, file_name, mime_type, uploaded_by FROM ProjectDocumentation WHERE doc_id = ? AND proj_id = ?',
    [docId, project.proj_id]);
  return rows[0];
}

// READ: open a file (any document of the project, like the Contractor).
router.get('/projects/:id(\\d+)/documents/:docId(\\d+)/file', safe(async (req, res) => {
  const project = await findProject(req);
  const doc = project && await findDocument(project, Number(req.params.docId));
  if (!doc) return res.status(404).send('Document not found.');
  res.set({
    'Content-Type': doc.mime_type,
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.sendFile(diskPath(doc.doc_url), (err) => {
    if (err && !res.headersSent) res.status(404).send('The file is missing on the server.');
  });
}));

// DELETE: only a document this site engineer uploaded (a wrong photo, for example). The Contractor can delete any.
router.delete('/projects/:id(\\d+)/documents/:docId(\\d+)', safe(async (req, res) => {
  const project = await findProject(req);
  if (!project) return res.send(alert('You are no longer on this project\'s team.'));
  const doc = await findDocument(project, Number(req.params.docId));
  if (!doc) return renderDocuments(req, res, project, { error: 'That document no longer exists.' });
  if (doc.uploaded_by !== req.user.user_id) return renderDocuments(req, res, project, { error: 'You can only delete documents you uploaded.' });
  await db.execute('DELETE FROM ProjectDocumentation WHERE doc_id = ? AND uploaded_by = ?', [doc.doc_id, req.user.user_id]);
  await removeFile(diskPath(doc.doc_url));
  await renderDocuments(req, res, project, { message: `"${doc.title}" was deleted.` });
}));

// READ: download a BIM model of the project (always as an attachment, never shown in the browser).
router.get('/projects/:id(\\d+)/bim/:modelId(\\d+)/file', safe(async (req, res) => {
  const project = await findProject(req);
  if (!project) return res.status(404).send('Model not found.');
  const [rows] = await db.execute('SELECT file_url, file_name FROM BimModels WHERE model_id = ? AND proj_id = ?',
    [Number(req.params.modelId), project.proj_id]);
  if (!rows[0]) return res.status(404).send('Model not found.');
  res.set('X-Content-Type-Options', 'nosniff');
  res.download(modelPath(rows[0].file_url), rows[0].file_name, { headers: { 'Content-Type': 'application/octet-stream' } }, (err) => {
    if (err && !res.headersSent) res.status(404).send('The file is missing on the server.');
  });
}));

// ---------- Join another project with a code (box on the dashboard) ----------

router.post('/join', safe(async (req, res) => {
  const box = (opts) => res.render('partials/site-join', { layout: false, ...opts });
  const code = String(req.body.code ?? '').trim().slice(0, 20);
  let joinedProjectId;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const invite = await findInvite(conn, code, true);
    if (!invite) {
      await conn.rollback();
      return box({ code, error: 'This code is wrong, was already used, or is older than 7 days. Ask for a new one.' });
    }
    if (invite.contractor_id !== req.engineer.contractor_id) {
      await conn.rollback();
      return box({ code, error: `This code is from another company (${invite.company_name}). Your login belongs to ${req.user.company_name}.` });
    }
    try {
      await conn.execute('UPDATE ProjectMembers SET user_id = ?, invite_hash = NULL, invite_expires = NULL WHERE member_id = ?',
        [req.user.user_id, invite.member_id]);
    } catch (err) {
      if (err.code !== 'ER_DUP_ENTRY') throw err;
      await conn.rollback(); // UNIQUE (proj_id, user_id): already on this project's team
      return box({ code, error: `You are already on the team of "${invite.proj_name}".` });
    }
    await notify(conn, invite.contractor_user_id,
      `${req.engineer.full_name} joined the project "${invite.proj_name}" with your code.`);
    await conn.commit();
    joinedProjectId = invite.proj_id;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
  res.set('HX-Redirect', `/site/projects/${joinedProjectId}`); // HTMX opens the project page
  res.status(200).end();
}));

module.exports = router;
