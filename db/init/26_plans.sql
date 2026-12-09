-- Plans (the SaaS model of the business proposal): a Contractor is on the Starter plan (free) or the
-- Professional plan ($50/month in the proposal). Professional unlocks the receipt OCR, the auxiliary material
-- reminders and the supplier scorecard (the written ratings). There is no real payment in this version:
-- a Contractor can switch plan on My account (a demonstration).
USE projectflow;

ALTER TABLE Contractors
    ADD COLUMN plan       ENUM('Starter', 'Professional') NOT NULL DEFAULT 'Starter',
    ADD COLUMN plan_since DATE NULL;

-- Half of the Contractors are on Professional (every second one) ...
UPDATE Contractors SET plan = 'Professional', plan_since = CURDATE() WHERE MOD(contractor_id, 2) = 0;

-- ... except the two demo accounts: A is Professional, B is Starter, so the demo shows both plans.
UPDATE Contractors c JOIN Users u ON u.user_id = c.user_id
   SET c.plan = 'Professional', c.plan_since = CURDATE()
 WHERE u.username = 'central_hardware_03028108';
UPDATE Contractors c JOIN Users u ON u.user_id = c.user_id
   SET c.plan = 'Starter', c.plan_since = NULL
 WHERE u.username = 'premier_construction_19549147';
