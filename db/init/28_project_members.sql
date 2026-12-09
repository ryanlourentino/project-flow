-- Project site team: the people who work on one of a Contractor's projects, so everybody's phone number is on the
-- project page (the site engineer to call about a delivery, the foreman who receives the machine, ...).
-- They are contact entries, not logins: a separate Site Engineer login stays future work.
--   proj_id:     the project (-> Projects). ON DELETE CASCADE: deleting a project removes its team list too
--   member_name: the person's name
--   member_role: one of six jobs on a site
--   phone, email: how to reach them (both optional)
--   added_at:    when the person was added
USE projectflow;
SET NAMES 'utf8mb4';

CREATE TABLE IF NOT EXISTS ProjectMembers (
  member_id   INT AUTO_INCREMENT PRIMARY KEY,
  proj_id     INT NOT NULL,
  member_name VARCHAR(100) NOT NULL,
  member_role ENUM('Project manager', 'Site engineer', 'Foreman', 'Safety officer', 'Procurement', 'Other') NOT NULL DEFAULT 'Other',
  phone       VARCHAR(30) NULL,
  email       VARCHAR(255) NULL,
  added_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_members_project FOREIGN KEY (proj_id) REFERENCES Projects (proj_id) ON DELETE CASCADE
);

-- Demo: a team for two of the demo projects of Contractor A (central_hardware_03028108, see 10_demo_projects.sql).
INSERT INTO ProjectMembers (proj_id, member_name, member_role, phone, email)
SELECT p.proj_id, m.member_name, m.member_role, m.phone, m.email
  FROM Projects p
  JOIN Contractors c ON c.contractor_id = p.contractor_id
  JOIN Users u ON u.user_id = c.user_id AND u.username = 'central_hardware_03028108'
  JOIN (
         SELECT 'Riverside Apartments, Block A' AS proj_name, 'Maria Lopez' AS member_name, 'Project manager' AS member_role,
                '(217) 555-0142' AS phone, 'maria.lopez@example.com' AS email
   UNION SELECT 'Riverside Apartments, Block A', 'Kevin Chen', 'Site engineer', '(217) 555-0178', 'kevin.chen@example.com'
   UNION SELECT 'Riverside Apartments, Block A', 'Tom Baker', 'Foreman', '(217) 555-0193', NULL
   UNION SELECT 'Northgate Warehouse', 'Aisha Khan', 'Site engineer', '(614) 555-0110', 'aisha.khan@example.com'
   UNION SELECT 'Northgate Warehouse', 'Luis Romero', 'Safety officer', '(614) 555-0136', NULL
       ) AS m ON m.proj_name = p.proj_name
 WHERE NOT EXISTS (SELECT 1 FROM ProjectMembers x WHERE x.proj_id = p.proj_id AND x.member_name = m.member_name);
