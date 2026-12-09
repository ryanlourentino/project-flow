// BIM models of a project (the Contractor's side), shown on the project page.
//   CREATE  upload a model (IFC, RVT, NWD, NWC, at most 100 MB)       POST   /projects/:projectId/bim
//   READ    the list with the quantities read from IFC models          GET    /projects/:projectId (routes/projects.js)
//           download the file                                          GET    /projects/:projectId/bim/:modelId/file
//   UPDATE  title, discipline, replace the file                         PUT    /projects/:projectId/bim/:modelId
//           read the quantities (again)                                 POST   /projects/:projectId/bim/:modelId/read
//   DELETE  the model and its file                                      DELETE /projects/:projectId/bim/:modelId
// Uploading is for every Contractor; reading the quantities is a Professional plan tool (res.locals.isPro).
// app.js only lets Contractors in. Every query checks that the project belongs to the logged-in Contractor.
const express = require('express');
const db = require('../db');
const {
  MAX_BYTES, TITLE_MAX, DISCIPLINES, receiveModel, checkModelFile, storedPath, diskPath, removeFile, readModel, loadModels,
} = require('../lib/bim');

const router = express.Router({ mergeParams: true }); // mergeParams: read :projectId from the path in app.js

const gone = '<div class="alert alert-danger" role="alert">That project no longer exists.</div>';

// Wrap every handler: an unexpected error is logged and a short message is sent instead of crashing.
const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('BIM error:', err);
    if (req.file) await removeFile(req.file.path).catch(() => {});
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// Runs before every route: the project must be one of the logged-in Contractor's OWN projects.
router.use(async (req, res, next) => {
  try {
    const [rows] = await db.execute(
      `SELECT p.proj_id, p.proj_name
         FROM Projects p JOIN Contractors c ON c.contractor_id = p.contractor_id
        WHERE p.proj_id = ? AND c.user_id = ?`,
      [Number(req.params.projectId), req.user.user_id]
    );
    if (!rows[0]) return req.get('HX-Request') ? res.send(gone) : res.redirect('/projects');
    req.project = rows[0];
    next();
  } catch (err) {
    next(err);
  }
});

// The data of the BIM part (views/partials/project-bim.hbs). Also used by routes/projects.js for the full page.
// opts: message / error, form (what was typed in the upload form), editId + editValues (the row shown as an edit form).
async function bimData(project, isPro, opts = {}) {
  const models = (await loadModels(project.proj_id)).map((m) => {
    if (m.model_id !== opts.editId) return m;
    const typed = opts.editValues || {};
    const discipline = typed.discipline ?? m.discipline;
    return {
      ...m,
      editing: true,
      editTitle: typed.title ?? m.title,
      editDisciplines: DISCIPLINES.map((name) => ({ name, selected: name === discipline })),
    };
  });
  const form = opts.form || {};
  const discipline = form.discipline ?? 'Architecture';
  return {
    project,
    isPro,
    models,
    disciplines: DISCIPLINES.map((name) => ({ name, selected: name === discipline })),
    typedTitle: form.title ?? '',
    titleMax: TITLE_MAX,
    maxMb: MAX_BYTES / 1024 / 1024,
    message: opts.message,
    error: opts.error,
  };
}

async function renderBim(req, res, opts = {}) {
  res.render('partials/project-bim', { layout: false, ...(await bimData(req.project, res.locals.isPro, opts)) });
}

// Title (empty = the file name) and discipline: the same rules for uploading and editing. Returns { values } or { error }.
function cleanFields(body, fallbackTitle) {
  const title = String(body.title ?? '').trim().replace(/\s+/g, ' ') || String(fallbackTitle ?? '').slice(0, TITLE_MAX);
  if (!title) return { error: 'Please type a title.' };
  if (title.length > TITLE_MAX) return { error: `The title can have at most ${TITLE_MAX} characters.` };
  const discipline = String(body.discipline ?? '');
  if (!DISCIPLINES.includes(discipline)) return { error: 'Please choose a discipline from the list.' };
  return { values: { title, discipline } };
}

// One model of THIS project.
async function findModel(req, modelId) {
  const [rows] = await db.execute(
    'SELECT model_id, title, file_url, file_name, file_format FROM BimModels WHERE model_id = ? AND proj_id = ?',
    [modelId, req.project.proj_id]);
  return rows[0];
}

// The part again (the Cancel button of an edit form).
router.get('/', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/projects/${req.project.proj_id}#bim`);
  await renderBim(req, res);
}));

// CREATE: upload. receiveModel (multer) saves the file first; if anything is wrong afterwards, it is deleted again.
// A Professional account's IFC model is read at once; a problem while reading doesn't undo the upload.
router.post('/', receiveModel, safe(async (req, res) => {
  const fail = async (error) => {
    if (req.file) await removeFile(req.file.path);
    return renderBim(req, res, { error, form: req.body });
  };
  if (req.uploadError) return fail(req.uploadError);
  if (!req.file) return fail('Please choose a BIM file (IFC, RVT, NWD or NWC).');
  const format = await checkModelFile(req.file);
  if (!format) return fail('This file is not a real IFC, Revit or Navisworks file (its content does not match the name).');
  const { values, error } = cleanFields(req.body, req.file.originalname);
  if (error) return fail(error);

  const [saved] = await db.execute(
    `INSERT INTO BimModels (proj_id, title, discipline, file_url, file_name, file_size, file_format, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.project.proj_id, values.title, values.discipline, storedPath(req.file), req.file.originalname.slice(0, 255),
      req.file.size, format, req.user.user_id]);
  const done = `"${values.title}" was uploaded.`;
  if (format === 'IFC' && res.locals.isPro) {
    const read = await readModel({ model_id: saved.insertId, file_url: storedPath(req.file) });
    if (read.error) return renderBim(req, res, { message: done, error: read.error });
    return renderBim(req, res, { message: `${done} ${read.summary}` });
  }
  await renderBim(req, res, { message: done });
}));

// READ: download the file. Always as an attachment ("save as"), never shown in the browser.
router.get('/:modelId(\\d+)/file', safe(async (req, res) => {
  const model = await findModel(req, Number(req.params.modelId));
  if (!model) return res.status(404).send('Model not found.');
  res.set('X-Content-Type-Options', 'nosniff');
  res.download(diskPath(model.file_url), model.file_name, { headers: { 'Content-Type': 'application/octet-stream' } }, (err) => {
    if (err && !res.headersSent) res.status(404).send('The file is missing on the server.');
  });
}));

// Show one model as an edit form.
router.get('/:modelId(\\d+)/edit', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/projects/${req.project.proj_id}#bim`);
  const model = await findModel(req, Number(req.params.modelId));
  if (!model) return renderBim(req, res, { error: 'That model no longer exists.' });
  await renderBim(req, res, { editId: model.model_id });
}));

// UPDATE: title and discipline, and optionally a new file (checked like an upload). With a new file the old
// quantities are removed; a Professional account's new IFC file is read again. The old file is deleted at the end.
router.put('/:modelId(\\d+)', receiveModel, safe(async (req, res) => {
  const modelId = Number(req.params.modelId);
  const model = await findModel(req, modelId);
  const fail = async (error) => {
    if (req.file) await removeFile(req.file.path);
    return renderBim(req, res, model ? { error, editId: modelId, editValues: req.body } : { error });
  };
  if (!model) return fail('That model no longer exists.');
  if (req.uploadError) return fail(req.uploadError);
  let format = null;
  if (req.file) {
    format = await checkModelFile(req.file);
    if (!format) return fail('This file is not a real IFC, Revit or Navisworks file (its content does not match the name).');
  }
  const { values, error } = cleanFields(req.body, null);
  if (error) return fail(error);

  if (!req.file) {
    await db.execute('UPDATE BimModels SET title = ?, discipline = ? WHERE model_id = ? AND proj_id = ?',
      [values.title, values.discipline, model.model_id, req.project.proj_id]);
    return renderBim(req, res, { message: `"${values.title}" was saved.` });
  }
  await db.execute('DELETE FROM BimQuantities WHERE model_id = ?', [model.model_id]);
  await db.execute(
    `UPDATE BimModels SET title = ?, discipline = ?, file_url = ?, file_name = ?, file_size = ?, file_format = ?,
            ifc_schema = NULL, ifc_project_name = NULL, storey_count = NULL, read_at = NULL, read_error = NULL
      WHERE model_id = ? AND proj_id = ?`,
    [values.title, values.discipline, storedPath(req.file), req.file.originalname.slice(0, 255), req.file.size, format,
      model.model_id, req.project.proj_id]);
  await removeFile(diskPath(model.file_url)); // the old file is not needed any more
  const done = `"${values.title}" was saved with the new file.`;
  if (format === 'IFC' && res.locals.isPro) {
    const read = await readModel({ model_id: model.model_id, file_url: storedPath(req.file) });
    if (read.error) return renderBim(req, res, { message: done, error: read.error });
    return renderBim(req, res, { message: `${done} ${read.summary}` });
  }
  await renderBim(req, res, { message: done });
}));

// UPDATE: read an IFC model's quantities (again), e.g. after upgrading to Professional.
router.post('/:modelId(\\d+)/read', safe(async (req, res) => {
  const model = await findModel(req, Number(req.params.modelId));
  if (!model) return renderBim(req, res, { error: 'That model no longer exists.' });
  if (!res.locals.isPro) return renderBim(req, res, { error: 'Reading the quantities of a model is a Professional plan tool.' });
  if (model.file_format !== 'IFC') return renderBim(req, res, { error: 'Only IFC models can be read. Export an IFC file from your BIM program.' });
  const read = await readModel(model);
  if (read.error) return renderBim(req, res, { error: `"${model.title}": ${read.error}` });
  await renderBim(req, res, { message: `"${model.title}": ${read.summary}` });
}));

// DELETE: the row (its quantities go with it, ON DELETE CASCADE) and the file.
router.delete('/:modelId(\\d+)', safe(async (req, res) => {
  const model = await findModel(req, Number(req.params.modelId));
  if (!model) return renderBim(req, res, { error: 'That model no longer exists.' });
  await db.execute('DELETE FROM BimModels WHERE model_id = ? AND proj_id = ?', [model.model_id, req.project.proj_id]);
  await removeFile(diskPath(model.file_url));
  await renderBim(req, res, { message: `"${model.title}" was deleted.` });
}));

module.exports = router;
module.exports.bimData = bimData;
