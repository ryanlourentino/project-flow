-- Site engineer login: a person on a project's site team gets their own login. The Contractor invites them from the
-- project page with a one-time code; the site engineer signs up with that code at /register/site-engineer.
-- After logging in, a site engineer sees the projects they are on: the team, the orders (read only) and the
-- documents, and can upload delivery receipts and site photos. They cannot order or see the cart.
USE projectflow;
SET NAMES 'utf8mb4';

-- 1. A new account type.
ALTER TABLE Users
  MODIFY account_type ENUM('Contractor', 'Supplier', 'Rental', 'Admin', 'SiteEngineer') NOT NULL;

-- 2. The role table, like Contractors / Suppliers / EquipmentRentals.
--   user_id:       the login (one row per user)
--   contractor_id: the company the site engineer works for (only that company's projects can be joined)
--   full_name:     the person's name (Users.company_name holds the company's name, as for every account)
CREATE TABLE IF NOT EXISTS SiteEngineers (
  site_engineer_id INT AUTO_INCREMENT PRIMARY KEY,
  user_id          INT NOT NULL UNIQUE,
  contractor_id    INT NOT NULL,
  full_name        VARCHAR(100) NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_site_engineers_user FOREIGN KEY (user_id) REFERENCES Users (user_id),
  CONSTRAINT fk_site_engineers_contractor FOREIGN KEY (contractor_id) REFERENCES Contractors (contractor_id)
);

-- 3. Which team entry is which login, and the open invitation.
--   user_id:        the site engineer's login (NULL = no login). A login opens every project it is linked to.
--   invite_hash:    SHA-256 of the one-time code (the code itself is shown once to the Contractor, never stored)
--   invite_expires: the code works until then (7 days)
-- UNIQUE (proj_id, user_id): a login is on a project's team at most once.
ALTER TABLE ProjectMembers
  ADD COLUMN user_id INT NULL AFTER proj_id,
  ADD COLUMN invite_hash CHAR(64) NULL,
  ADD COLUMN invite_expires DATETIME NULL,
  ADD CONSTRAINT uq_member_login UNIQUE (proj_id, user_id),
  ADD CONSTRAINT uq_member_invite UNIQUE (invite_hash),
  ADD CONSTRAINT fk_members_user FOREIGN KEY (user_id) REFERENCES Users (user_id) ON DELETE SET NULL;

-- 4. Who uploaded a document (NULL = the Contractor, or uploaded before this change).
ALTER TABLE ProjectDocumentation
  ADD COLUMN uploaded_by INT NULL,
  ADD CONSTRAINT fk_documents_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES Users (user_id) ON DELETE SET NULL;

-- Demo: Kevin Chen, the site engineer of Contractor A (central_hardware_03028108), already has a login:
-- username kevin_chen_site, password kevin1234 (SHA-256, like every demo account). He is on the team of
-- Riverside Apartments (28_project_members.sql) and of Northgate Warehouse (added here).
INSERT INTO Users (source_company_id, username, company_name, email, password, phone, address, account_type)
SELECT 'NDEMOSE1', 'kevin_chen_site', u.company_name, 'kevin.chen@example.com', SHA2('kevin1234', 256),
       '(217) 555-0178', NULL, 'SiteEngineer'
  FROM Users u
 WHERE u.username = 'central_hardware_03028108'
   AND NOT EXISTS (SELECT 1 FROM Users x WHERE x.username = 'kevin_chen_site');

INSERT INTO SiteEngineers (user_id, contractor_id, full_name)
SELECT se.user_id, c.contractor_id, 'Kevin Chen'
  FROM Users se
  JOIN Users cu ON cu.username = 'central_hardware_03028108'
  JOIN Contractors c ON c.user_id = cu.user_id
 WHERE se.username = 'kevin_chen_site'
   AND NOT EXISTS (SELECT 1 FROM SiteEngineers x WHERE x.user_id = se.user_id);

-- Link his team entry on Riverside Apartments ...
UPDATE ProjectMembers m
  JOIN Projects p ON p.proj_id = m.proj_id AND p.proj_name = 'Riverside Apartments, Block A'
  JOIN SiteEngineers se ON se.contractor_id = p.contractor_id AND se.full_name = 'Kevin Chen'
   SET m.user_id = se.user_id
 WHERE m.member_name = 'Kevin Chen';

-- ... and put him on the Northgate Warehouse team too.
INSERT INTO ProjectMembers (proj_id, user_id, member_name, member_role, phone, email)
SELECT p.proj_id, se.user_id, 'Kevin Chen', 'Site engineer', '(217) 555-0178', 'kevin.chen@example.com'
  FROM Projects p
  JOIN SiteEngineers se ON se.contractor_id = p.contractor_id AND se.full_name = 'Kevin Chen'
 WHERE p.proj_name = 'Northgate Warehouse'
   AND NOT EXISTS (SELECT 1 FROM ProjectMembers x WHERE x.proj_id = p.proj_id AND x.user_id = se.user_id);
