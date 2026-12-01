-- Project documentation (Assignment #5, step 6): the Contractor keeps the paperwork of a project in one place:
-- delivery receipts, bills, QA checklists and site photos (a photo or a PDF), optionally linked to an order.
-- The table ProjectDocumentation is in the ERD since the start; here it gets what an upload needs.
--   doc_type:    one of five kinds (the table is still empty, so the column can become an ENUM)
--   doc_url:     where the file is stored on the server ("documents/<random name>"); never a public web address,
--                the app sends the file only to the project's Contractor
--   title:       a short name typed by the Contractor ("Delivery note cement 12 Dec")
--   file_name, mime_type, file_size: the original file's name, type and size in bytes
--   order_id:    the order this document belongs to, e.g. its delivery receipt (optional)
--   uploaded_at: when it was uploaded
USE projectflow;

ALTER TABLE ProjectDocumentation
  MODIFY doc_type ENUM('Delivery receipt', 'Bill / invoice', 'QA checklist', 'Site photo', 'Other') NOT NULL DEFAULT 'Other',
  MODIFY doc_url VARCHAR(500) NOT NULL,
  ADD COLUMN title VARCHAR(150) NOT NULL AFTER doc_type,
  ADD COLUMN file_name VARCHAR(255) NOT NULL AFTER doc_url,
  ADD COLUMN mime_type VARCHAR(100) NOT NULL AFTER file_name,
  ADD COLUMN file_size INT NOT NULL AFTER mime_type,
  ADD COLUMN order_id INT NULL AFTER proj_id,
  ADD COLUMN uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD CONSTRAINT fk_documents_order FOREIGN KEY (order_id) REFERENCES PurchaseOrders (order_id) ON DELETE SET NULL,
  ADD CONSTRAINT chk_documents_size CHECK (file_size > 0);
