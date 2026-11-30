-- The seller's answer to an order (Assignment #5, step 3: partial accept).
--   answered_at: when the seller accepted / declined the lines (NULL while the order is Pending)
--   seller_note: the seller's message to the Contractor (e.g. "Delivery between 8 and 10 am")
USE projectflow;

ALTER TABLE PurchaseOrders
  ADD COLUMN answered_at DATETIME NULL AFTER ordered_at,
  ADD COLUMN seller_note VARCHAR(500) NULL AFTER note;
