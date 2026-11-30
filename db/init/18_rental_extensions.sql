-- Rental extensions (Assignment #5, step 4): while a rental is running, the Contractor can ask to keep a machine
-- longer. The Rental partner accepts (the end date moves, the extra days are added to the order total) or declines.
--   order_id + item_id: the rental line (OrderItems has the key (order_id, item_id))
--   old_end / new_end:  the end date before and the end date asked for (new_end is later)
--   extra_value:        the price of the extra days (worked out when the request is made)
--   status:             Pending -> Accepted or Declined; one Pending request per line at a time (checked by the app)
USE projectflow;

CREATE TABLE RentalExtensions (
  extension_id   INT AUTO_INCREMENT PRIMARY KEY,
  order_id       INT NOT NULL,
  item_id        INT NOT NULL,
  old_end        DATE NOT NULL,
  new_end        DATE NOT NULL,
  extra_value    DECIMAL(12,2) NOT NULL,
  status         ENUM('Pending', 'Accepted', 'Declined') NOT NULL DEFAULT 'Pending',
  decline_reason VARCHAR(255) NULL,
  requested_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  answered_at    DATETIME NULL,
  CONSTRAINT fk_extensions_line FOREIGN KEY (order_id, item_id) REFERENCES OrderItems (order_id, item_id) ON DELETE CASCADE,
  CONSTRAINT chk_extension_later CHECK (new_end > old_end),
  CONSTRAINT chk_extension_value CHECK (extra_value >= 0)
);
