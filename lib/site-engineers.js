// Site engineers: their own login for the projects they work on. Used by routes/project-team.js (the Contractor
// invites a team member), routes/site-register.js (sign up with the code), routes/site.js (their pages)
// and routes/dashboard.js (their dashboard).
const crypto = require('crypto');
const db = require('../db');

const INVITE_DAYS = 7;
// Letters and digits that can't be mixed up when read aloud or typed (no 0/O, 1/I/L).
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// A new one-time code, e.g. "K7QP-3MZD" (8 random characters: about a trillion possibilities).
function newInviteCode() {
  const chars = Array.from({ length: 8 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

// Only the hash of a code is stored. Case, spaces and the dash don't matter when it is typed.
const normalizeCode = (raw) => String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashInviteCode = (raw) => crypto.createHash('sha256').update(normalizeCode(raw)).digest('hex');

// The open invitation for a code: the team entry, its project and the company. null = wrong, used or expired.
// conn: the pool or a connection in a transaction; forUpdate locks the row so a code can be used only once.
async function findInvite(conn, rawCode, forUpdate = false) {
  if (normalizeCode(rawCode).length !== 8) return null;
  const [rows] = await conn.execute(
    `SELECT m.member_id, m.member_name, m.member_role, m.phone, m.email,
            p.proj_id, p.proj_name, p.contractor_id, c.user_id AS contractor_user_id, cu.company_name
       FROM ProjectMembers m
       JOIN Projects p     ON p.proj_id = m.proj_id
       JOIN Contractors c  ON c.contractor_id = p.contractor_id
       JOIN Users cu       ON cu.user_id = c.user_id
      WHERE m.invite_hash = ? AND m.invite_expires > NOW() AND m.user_id IS NULL
      ${forUpdate ? 'FOR UPDATE' : ''}`,
    [hashInviteCode(rawCode)]
  );
  return rows[0] || null;
}

// The SiteEngineers row of a login (full name and the company they work for).
async function engineerOf(userId) {
  const [rows] = await db.execute(
    'SELECT site_engineer_id, contractor_id, full_name FROM SiteEngineers WHERE user_id = ?', [userId]);
  return rows[0] || null;
}

// Is the company the site engineer works for on the Professional plan? (OCR for receipts is a Professional tool.)
async function companyIsPro(contractorId) {
  const [rows] = await db.execute('SELECT plan FROM Contractors WHERE contractor_id = ?', [contractorId]);
  return Boolean(rows[0]) && rows[0].plan === 'Professional';
}

// READ: the projects a site engineer is on (through their team entries), with their job there and a few numbers.
async function engineerProjects(userId) {
  const [rows] = await db.execute(
    `SELECT p.proj_id, p.proj_name, p.proj_address, p.proj_phase, m.member_role,
            (SELECT COUNT(*) FROM PurchaseOrders po
              WHERE po.proj_id = p.proj_id AND po.order_status IN ('Accepted', 'Dispatched', 'On site')) AS coming,
            (SELECT MIN(po.planned_date) FROM PurchaseOrders po
              WHERE po.proj_id = p.proj_id AND po.order_status IN ('Accepted', 'Dispatched') AND po.planned_date >= CURDATE()) AS next_delivery,
            (SELECT COUNT(*) FROM ProjectDocumentation d WHERE d.proj_id = p.proj_id) AS doc_count
       FROM ProjectMembers m
       JOIN Projects p ON p.proj_id = m.proj_id
      WHERE m.user_id = ?
      ORDER BY p.proj_phase = 'Completed', p.proj_name`,
    [userId]
  );
  return rows;
}

// One project the site engineer is on, or undefined (another project gives "not found").
async function findEngineerProject(userId, projectId) {
  const [rows] = await db.execute(
    `SELECT p.proj_id, p.proj_name, p.proj_address, p.proj_phase, p.contractor_id, m.member_role
       FROM ProjectMembers m
       JOIN Projects p ON p.proj_id = m.proj_id
      WHERE m.user_id = ? AND p.proj_id = ?`,
    [userId, projectId]
  );
  return rows[0];
}

module.exports = {
  INVITE_DAYS, newInviteCode, hashInviteCode, findInvite, engineerOf, companyIsPro, engineerProjects, findEngineerProject,
};
