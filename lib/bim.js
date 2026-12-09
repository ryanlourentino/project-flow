// BIM models of a project: where the files go, which files are allowed, and reading an IFC model's quantities
// into the database. Used by routes/bim.js (the Contractor), routes/projects.js and routes/site.js (site engineers).
// The files are NOT in public/: they live in uploads/bim/ and are sent only to the project's Contractor and site team.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const db = require('../db');
const { readIfc } = require('./ifc');

const UPLOAD_ROOT = path.join(__dirname, '..', 'uploads');
const BIM_DIR = path.join(UPLOAD_ROOT, 'bim');
fs.mkdirSync(BIM_DIR, { recursive: true }); // create the folder the first time

const MAX_BYTES = 100 * 1024 * 1024; // 100 MB: building models are bigger than receipts
const TITLE_MAX = 150;               // BimModels.title is VARCHAR(150)
const DISCIPLINES = ['Architecture', 'Structure', 'MEP', 'Other'];

// Allowed files, by the name's ending (browsers send no useful type for BIM files), and how a real one starts.
// Only IFC can be read; RVT is an OLE "compound file"; NWD / NWC have no published signature, so they are only
// size-checked. No file is ever shown in the browser: downloads are sent as attachments.
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const FORMATS = {
  '.ifc': { format: 'IFC', starts: (b) => b.toString('latin1').startsWith('ISO-10303-21') },
  '.rvt': { format: 'RVT', starts: (b) => b.subarray(0, 8).equals(OLE) },
  '.nwd': { format: 'NWD', starts: () => true },
  '.nwc': { format: 'NWC', starts: () => true },
};
const extOf = (name) => path.extname(String(name || '')).toLowerCase();

// multer reads the upload and saves it under a random name (the original name could contain "../").
const upload = multer({
  storage: multer.diskStorage({
    destination: BIM_DIR,
    filename: (req, file, done) => done(null, crypto.randomUUID() + extOf(file.originalname)),
  }),
  limits: { fileSize: MAX_BYTES, files: 1 },
  fileFilter: (req, file, done) => {
    if (FORMATS[extOf(file.originalname)]) return done(null, true);
    const err = new Error('Only IFC (.ifc), Revit (.rvt) and Navisworks (.nwd, .nwc) files can be uploaded.');
    err.code = 'WRONG_TYPE';
    return done(err);
  },
});

// Express middleware: read one file from the field "file". A problem goes to req.uploadError (the route shows it).
function receiveModel(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err) {
      req.uploadError = err.code === 'LIMIT_FILE_SIZE'
        ? `The file is too big (at most ${MAX_BYTES / 1024 / 1024} MB).`
        : err.message || 'The upload did not work.';
    }
    next();
  });
}

// Does the saved file really start like its kind? Returns the format ("IFC", ...) or null.
async function checkModelFile(file) {
  const kind = FORMATS[extOf(file.originalname)];
  if (!kind) return null;
  const handle = await fs.promises.open(file.path, 'r');
  try {
    const buffer = Buffer.alloc(16);
    await handle.read(buffer, 0, 16, 0);
    return kind.starts(buffer) ? kind.format : null;
  } finally {
    await handle.close();
  }
}

// The stored path in the database ("bim/<name>") <-> the file on disk.
const storedPath = (file) => `bim/${file.filename}`;
function diskPath(fileUrl) {
  const full = path.resolve(UPLOAD_ROOT, fileUrl);
  if (!full.startsWith(BIM_DIR + path.sep)) throw new Error('Bad model path'); // never outside the folder
  return full;
}
const removeFile = (fullPath) => fs.promises.rm(fullPath, { force: true });

// "84 MB", "512 KB".
function sizeText(bytes) {
  const n = Number(bytes);
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

// Read an IFC model and save what was found: its quantities (replacing earlier ones) and the facts about the file.
// Returns { summary } (a sentence for the page) or { error }.
async function readModel(model) {
  const result = await readIfc(diskPath(model.file_url));
  if (result.error) {
    await db.execute('UPDATE BimModels SET read_at = NOW(), read_error = ? WHERE model_id = ?', [result.error.slice(0, 255), model.model_id]);
    return { error: result.error };
  }
  const round = (v) => (v === null ? null : Math.round(v * 1000) / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('DELETE FROM BimQuantities WHERE model_id = ?', [model.model_id]);
    for (const g of result.groups) {
      await conn.execute(
        `INSERT INTO BimQuantities (model_id, element_group, element_count, volume_m3, area_m2, length_m)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [model.model_id, g.group, g.count, round(g.volume), round(g.area), round(g.length)]);
    }
    await conn.execute(
      `UPDATE BimModels SET ifc_schema = ?, ifc_project_name = ?, storey_count = ?, read_at = NOW(), read_error = NULL
        WHERE model_id = ?`,
      [result.schema, result.projectName, result.storeyCount, model.model_id]);
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
  const elements = result.groups.reduce((sum, g) => sum + g.count, 0);
  if (elements === 0) return { summary: 'The model was read, but it has no walls, slabs, columns or other building elements.' };
  return { summary: `The model was read: ${elements} building elements in ${result.groups.length} groups.` };
}

// READ: the models of a project with their quantities and who uploaded them.
async function loadModels(projectId) {
  const [models] = await db.execute(
    `SELECT b.model_id, b.title, b.discipline, b.file_name, b.file_size, b.file_format, b.uploaded_at, b.uploaded_by,
            b.ifc_schema, b.ifc_project_name, b.storey_count, b.read_at, b.read_error,
            COALESCE(se.full_name, u.company_name) AS uploader_name
       FROM BimModels b
       LEFT JOIN Users u ON u.user_id = b.uploaded_by
       LEFT JOIN SiteEngineers se ON se.user_id = b.uploaded_by
      WHERE b.proj_id = ?
      ORDER BY b.uploaded_at DESC, b.model_id DESC`,
    [projectId]
  );
  const quantities = new Map();
  if (models.length) {
    const [rows] = await db.execute(
      `SELECT model_id, element_group, element_count, volume_m3, area_m2, length_m
         FROM BimQuantities WHERE model_id IN (${models.map(() => '?').join(', ')})`,
      models.map((m) => m.model_id));
    rows.forEach((r) => quantities.set(r.model_id, [...(quantities.get(r.model_id) || []), r]));
  }
  // Keep the reader's order (structure first): the rows come back by primary key, so sort them like lib/ifc.js.
  const order = ['Footings', 'Piles', 'Slabs', 'Columns', 'Beams', 'Walls', 'Curtain walls', 'Stairs', 'Ramps', 'Roofs', 'Members',
    'Plates', 'Reinforcing bars', 'Reinforcing mesh', 'Doors', 'Windows', 'Railings', 'Coverings', 'Pipes', 'Ducts', 'Cables'];
  return models.map((m) => {
    const rows = (quantities.get(m.model_id) || []).sort((a, b) => order.indexOf(a.element_group) - order.indexOf(b.element_group));
    return {
      ...m,
      size: sizeText(m.file_size),
      isIfc: m.file_format === 'IFC',
      isRead: Boolean(m.read_at) && !m.read_error,
      quantities: rows,
      elementCount: rows.reduce((sum, r) => sum + r.element_count, 0),
    };
  });
}

module.exports = {
  MAX_BYTES, TITLE_MAX, DISCIPLINES, receiveModel, checkModelFile, storedPath, diskPath, removeFile, readModel, loadModels,
};
