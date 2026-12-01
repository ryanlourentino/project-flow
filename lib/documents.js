// Project documents on disk: where uploads go, which files are allowed, and how they are checked.
// The files are NOT in public/ (everything there can be opened by anyone with the address). They live in
// uploads/documents/, and the app sends a file only to the Contractor who owns the project.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const UPLOAD_ROOT = path.join(__dirname, '..', 'uploads');
const DOCUMENT_DIR = path.join(UPLOAD_ROOT, 'documents');
fs.mkdirSync(DOCUMENT_DIR, { recursive: true }); // create the folder the first time

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB
const DOC_TYPES = ['Delivery receipt', 'Bill / invoice', 'QA checklist', 'Site photo', 'Other'];

// Allowed files: the browser's type -> the file name ending we give it, and the first bytes every real file
// of that kind starts with ("magic number"). The browser's type alone could be faked by renaming a file.
const ALLOWED = {
  'application/pdf': { ext: '.pdf', starts: (b) => b.subarray(0, 4).toString('latin1') === '%PDF' },
  'image/jpeg': { ext: '.jpg', starts: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { ext: '.png', starts: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': {
    ext: '.webp',
    starts: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
};

// multer reads the "multipart/form-data" upload and saves the file under a random name
// (the original name could contain "../" or clash with another file).
const upload = multer({
  storage: multer.diskStorage({
    destination: DOCUMENT_DIR,
    filename: (req, file, done) => done(null, crypto.randomUUID() + ALLOWED[file.mimetype].ext),
  }),
  limits: { fileSize: MAX_BYTES, files: 1 },
  fileFilter: (req, file, done) => {
    if (ALLOWED[file.mimetype]) return done(null, true);
    const err = new Error('Only PDF, JPG, PNG or WEBP files can be uploaded.');
    err.code = 'WRONG_TYPE';
    return done(err);
  },
});

// Express middleware: read one file from the field "file". An upload problem doesn't stop the request:
// it is put in req.uploadError, so the route can show a friendly message with the form.
function receiveFile(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err) {
      req.uploadError = err.code === 'LIMIT_FILE_SIZE'
        ? `The file is too big (at most ${MAX_BYTES / 1024 / 1024} MB).`
        : err.message || 'The upload did not work.';
    }
    next();
  });
}

// Does the saved file really start like its type says? (Reads only the first 12 bytes.)
async function looksLikeItsType(file) {
  const handle = await fs.promises.open(file.path, 'r');
  try {
    const buffer = Buffer.alloc(12);
    await handle.read(buffer, 0, 12, 0);
    return ALLOWED[file.mimetype].starts(buffer);
  } finally {
    await handle.close();
  }
}

// The stored path in the database ("documents/<name>") <-> the file on disk.
const storedPath = (file) => `documents/${file.filename}`;
function diskPath(docUrl) {
  const full = path.resolve(UPLOAD_ROOT, docUrl);
  if (!full.startsWith(DOCUMENT_DIR + path.sep)) throw new Error('Bad document path'); // never outside the folder
  return full;
}

// Delete a file; a file that is already gone is fine.
async function removeFile(fullPath) {
  await fs.promises.rm(fullPath, { force: true });
}

// "2.4 MB" / "180 KB"
function sizeText(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

module.exports = {
  DOC_TYPES, MAX_BYTES, receiveFile, looksLikeItsType, storedPath, diskPath, removeFile, sizeText,
};
