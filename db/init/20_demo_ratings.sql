-- Demo data for ratings: every seller with products gets 2 to 6 finished orders from the past
-- (Delivered for Suppliers, Returned for Rental partners), each with a rating. Without this history every
-- seller would start with "no ratings yet". The demo Contractor central_hardware is left out, so their
-- "My orders" page starts empty for the demo. Same CRC32 trick as in 07: the "random" choices are the same
-- on every computer. These orders are recognised by source_transaction_id 'D0000001', 'D0000002', ...
-- Safe to run again: nothing is added if demo orders already exist.
USE projectflow;
SET NAMES 'utf8mb4';

SET @already = (SELECT COUNT(*) FROM PurchaseOrders WHERE source_transaction_id LIKE 'D%');

-- Contractors who may appear as buyers (numbered 1..n), and every seller's listings (numbered per seller).
CREATE TEMPORARY TABLE demo_buyers AS
SELECT c.contractor_id, u.address, ROW_NUMBER() OVER (ORDER BY c.contractor_id) AS rn
  FROM Contractors c JOIN Users u ON u.user_id = c.user_id
 WHERE u.account_type = 'Contractor' AND u.username <> 'central_hardware_03028108';
SET @buyer_count = (SELECT COUNT(*) FROM demo_buyers);

CREATE TEMPORARY TABLE demo_offers AS
SELECT l.listing_id, l.seller_id, l.item_id, l.price, l.min_order, l.lead_days, i.unit, i.is_rentable,
       ROW_NUMBER() OVER (PARTITION BY l.seller_id ORDER BY l.listing_id) AS rn,
       COUNT(*) OVER (PARTITION BY l.seller_id) AS offer_count
  FROM Listings l JOIN Items i ON i.item_id = l.item_id;

-- The plan: one row per demo order (k = 1..6, kept when k <= the seller's number of orders).
CREATE TEMPORARY TABLE demo_plan (
  plan_id INT AUTO_INCREMENT PRIMARY KEY,
  seller_id INT, k INT, buyer_rn INT, offer_rn INT, days_ago INT, stars INT, comment_rn INT, has_comment BOOLEAN
);
INSERT INTO demo_plan (seller_id, k, buyer_rn, offer_rn, days_ago, stars, comment_rn, has_comment)
WITH RECURSIVE ks (k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM ks WHERE k < 6),
sellers AS (
  SELECT seller_id, MAX(offer_count) AS offer_count,
         2 + CRC32(CONCAT(seller_id, '-orders')) % 5 AS order_count,   -- 2..6 orders
         CRC32(CONCAT(seller_id, '-quality')) % 3 AS quality           -- 0 = a weaker seller
    FROM demo_offers GROUP BY seller_id
)
SELECT s.seller_id, ks.k,
       1 + CRC32(CONCAT(s.seller_id, '-', ks.k, '-buyer')) % @buyer_count,
       1 + CRC32(CONCAT(s.seller_id, '-', ks.k, '-offer')) % s.offer_count,
       20 + CRC32(CONCAT(s.seller_id, '-', ks.k, '-days')) % 300,
       -- mostly 4 and 5 stars, sometimes 3 or 2; a weaker seller gets one star less
       GREATEST(1, CASE WHEN CRC32(CONCAT(s.seller_id, '-', ks.k, '-stars')) % 10 < 1 THEN 2
                        WHEN CRC32(CONCAT(s.seller_id, '-', ks.k, '-stars')) % 10 < 3 THEN 3
                        WHEN CRC32(CONCAT(s.seller_id, '-', ks.k, '-stars')) % 10 < 6 THEN 4
                        ELSE 5 END - (s.quality = 0)),
       1 + CRC32(CONCAT(s.seller_id, '-', ks.k, '-comment')) % 3,
       CRC32(CONCAT(s.seller_id, '-', ks.k, '-has')) % 4 <> 0           -- 3 of 4 ratings have a comment
  FROM sellers s JOIN ks ON ks.k <= s.order_count
 WHERE @already = 0;

-- 1. The orders.
INSERT INTO PurchaseOrders (source_transaction_id, contractor_id, seller_id, proj_id, delivery_address,
                            order_date, ordered_at, answered_at, order_status, total_value, planned_date)
SELECT CONCAT('D', LPAD(p.plan_id, 7, '0')), b.contractor_id, p.seller_id, NULL, b.address,
       CURDATE() - INTERVAL p.days_ago DAY,
       TIMESTAMP(CURDATE() - INTERVAL p.days_ago DAY, '09:30:00'),
       TIMESTAMP(CURDATE() - INTERVAL p.days_ago DAY, '15:00:00'),
       IF(o.is_rentable, 'Returned', 'Delivered'),
       -- materials: min. order x (1..4); rentals: 1 machine for 3 days (8 h a day for hourly prices)
       IF(o.is_rentable, o.price * 3 * IF(o.unit = 'Hour', 8, 1), o.price * o.min_order * (1 + p.plan_id % 4)),
       IF(o.is_rentable, NULL, CURDATE() - INTERVAL p.days_ago DAY + INTERVAL GREATEST(o.lead_days, 1) DAY)
  FROM demo_plan p
  JOIN demo_buyers b ON b.rn = p.buyer_rn
  JOIN demo_offers o ON o.seller_id = p.seller_id AND o.rn = p.offer_rn;

-- 2. One line per order.
INSERT INTO OrderItems (order_id, item_id, listing_id, quantity, unit_price, discount_rate, line_status, rent_start, rent_end)
SELECT po.order_id, o.item_id, o.listing_id,
       IF(o.is_rentable, 1, o.min_order * (1 + p.plan_id % 4)), o.price, 0, 'Accepted',
       IF(o.is_rentable, po.order_date + INTERVAL 2 DAY, NULL),
       IF(o.is_rentable, po.order_date + INTERVAL 4 DAY, NULL)
  FROM demo_plan p
  JOIN PurchaseOrders po ON po.source_transaction_id = CONCAT('D', LPAD(p.plan_id, 7, '0'))
  JOIN demo_offers o ON o.seller_id = p.seller_id AND o.rn = p.offer_rn;

-- 3. The ratings, with a comment that fits the stars.
CREATE TEMPORARY TABLE demo_comments (stars INT, rn INT, comment VARCHAR(200));
INSERT INTO demo_comments VALUES
  (5, 1, 'Delivered on time and exactly as ordered. Will order again.'),
  (5, 2, 'Great quality and the driver called before arriving.'),
  (5, 3, 'Fast answer, fair price, no problems at all.'),
  (4, 1, 'Good products, delivery was half a day late.'),
  (4, 2, 'Everything fine, the paperwork took a bit long.'),
  (4, 3, 'Solid seller. Packaging could be better.'),
  (3, 1, 'Okay, but we had to call twice about the delivery time.'),
  (3, 2, 'Average. A few pieces were damaged and replaced later.'),
  (3, 3, 'Price was good, communication was slow.'),
  (2, 1, 'Arrived two days late and the crew was waiting.'),
  (2, 2, 'Part of the order was missing, sent a week later.'),
  (2, 3, 'Hard to reach by phone, delivery not as planned.'),
  (1, 1, 'Wrong material delivered, had to return it.'),
  (1, 2, 'Very late and no answer to our messages.'),
  (1, 3, 'Would not order again.');

INSERT INTO Ratings (order_id, seller_id, contractor_id, stars, comment, created_at)
SELECT po.order_id, p.seller_id, po.contractor_id, p.stars,
       IF(p.has_comment, dc.comment, NULL),
       TIMESTAMP(po.order_date + INTERVAL 6 DAY, '18:00:00')
  FROM demo_plan p
  JOIN PurchaseOrders po ON po.source_transaction_id = CONCAT('D', LPAD(p.plan_id, 7, '0'))
  JOIN demo_comments dc ON dc.stars = p.stars AND dc.rn = p.comment_rn;

DROP TEMPORARY TABLE demo_buyers, demo_offers, demo_plan, demo_comments;

-- As in 15: the next order placed in the app gets the next free number (no jump after this big INSERT ... SELECT).
ALTER TABLE PurchaseOrders AUTO_INCREMENT = 1;
