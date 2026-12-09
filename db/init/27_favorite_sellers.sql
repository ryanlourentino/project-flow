-- Favorite sellers: a Contractor keeps a short list of Suppliers and Rental partners they like to buy from,
-- each with a private note ("Fast delivery to the Riverside site", "Call Tom before 10 am").
-- Only the Contractor sees their own list; the seller is not told.
--   contractor_id: who saved the seller (-> Contractors)
--   seller_id:     the saved Supplier or Rental partner (-> Users)
--   note:          the Contractor's own note (optional)
--   added_at:      when the seller was saved
-- UNIQUE (contractor_id, seller_id): a seller is on a Contractor's list at most once.
USE projectflow;
SET NAMES 'utf8mb4';

CREATE TABLE IF NOT EXISTS FavoriteSellers (
  favorite_id   INT AUTO_INCREMENT PRIMARY KEY,
  contractor_id INT NOT NULL,
  seller_id     INT NOT NULL,
  note          VARCHAR(255) NULL,
  added_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_favorite_seller UNIQUE (contractor_id, seller_id),
  CONSTRAINT fk_favorites_contractor FOREIGN KEY (contractor_id) REFERENCES Contractors (contractor_id) ON DELETE CASCADE,
  CONSTRAINT fk_favorites_seller FOREIGN KEY (seller_id) REFERENCES Users (user_id) ON DELETE CASCADE
);

-- Demo: Contractor A (central_hardware_03028108) has already saved the two demo sellers.
INSERT IGNORE INTO FavoriteSellers (contractor_id, seller_id, note)
SELECT c.contractor_id, s.user_id, f.note
  FROM Contractors c
  JOIN Users u ON u.user_id = c.user_id AND u.username = 'central_hardware_03028108'
 CROSS JOIN (
         SELECT 'superior_foundations_99_28001683' AS seller_username,
                'Our usual cement and rebar supplier. Ask for the site discount on large orders.' AS note
   UNION SELECT 'atlas_foundations_51794209',
                'Motor grader for road works. Book at least one week ahead.'
       ) AS f
  JOIN Users s ON s.username = f.seller_username AND s.account_type IN ('Supplier', 'Rental');
