-- Ratings (Assignment #5, step 5): after an order is Delivered (materials) or Returned (rentals), the Contractor
-- gives the seller 1 to 5 stars and an optional comment. This is the proposal's "Supplier Scoring Engine":
-- the average is shown on the seller page and next to every offer.
--   order_id:      one rating per order (UNIQUE); the Contractor can change it later
--   seller_id:     copied from the order, so the average of a seller needs no JOIN with PurchaseOrders
--   contractor_id: who rated
USE projectflow;

CREATE TABLE Ratings (
  rating_id     INT AUTO_INCREMENT PRIMARY KEY,
  order_id      INT NOT NULL UNIQUE,
  seller_id     INT NOT NULL,
  contractor_id INT NOT NULL,
  stars         TINYINT NOT NULL,
  comment       VARCHAR(500) NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NULL,
  CONSTRAINT fk_ratings_order      FOREIGN KEY (order_id)      REFERENCES PurchaseOrders (order_id) ON DELETE CASCADE,
  CONSTRAINT fk_ratings_seller     FOREIGN KEY (seller_id)     REFERENCES Users (user_id),
  CONSTRAINT fk_ratings_contractor FOREIGN KEY (contractor_id) REFERENCES Contractors (contractor_id),
  CONSTRAINT chk_ratings_stars CHECK (stars BETWEEN 1 AND 5),
  INDEX idx_ratings_seller (seller_id)
);
