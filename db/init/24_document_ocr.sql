-- Receipt OCR: the text Tesseract read from a document's picture (the Contractor can correct it).
-- It is used to search the documents. ocr_at = when it was read or last saved.
USE projectflow;

ALTER TABLE ProjectDocumentation
  ADD COLUMN ocr_text TEXT NULL,
  ADD COLUMN ocr_at   DATETIME NULL;
