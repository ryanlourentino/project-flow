// Project site team: the people on one project (name, job, phone, email). Used by routes/project-team.js
// (add, edit, remove) and routes/projects.js (the project page shows the team).
const db = require('../db');

const ROLES = ['Project manager', 'Site engineer', 'Foreman', 'Safety officer', 'Procurement', 'Other']; // ProjectMembers.member_role
const NAME_MAX = 100;  // ProjectMembers.member_name is VARCHAR(100)
const PHONE_MAX = 30;  // ProjectMembers.phone is VARCHAR(30)
const EMAIL_MAX = 255; // ProjectMembers.email is VARCHAR(255)

// The job dropdown: every job, with the chosen one marked.
const roleOptions = (selected) => ROLES.map((name) => ({ name, selected: name === selected }));

// Name (required), job (one of ROLES), phone and email (optional): the same rules for adding and editing.
// Returns { member } or { error }.
function cleanMember(body) {
  const name = String(body.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Please type the person\'s name.' };
  if (name.length > NAME_MAX) return { error: `The name can have at most ${NAME_MAX} characters.` };

  const role = String(body.role ?? '');
  if (!ROLES.includes(role)) return { error: 'Please choose a job from the list.' };

  // Phone: digits with the usual signs (+ - ( ) . and spaces), at least 6 digits.
  const phone = String(body.phone ?? '').trim().replace(/\s+/g, ' ');
  if (phone.length > PHONE_MAX) return { error: `The phone number can have at most ${PHONE_MAX} characters.` };
  if (phone && (!/^[0-9+()\-. ]+$/.test(phone) || phone.replace(/\D/g, '').length < 6)) {
    return { error: 'Please type a phone number with digits only (+, -, ( ) and spaces are allowed).' };
  }

  const email = String(body.email ?? '').trim();
  if (email.length > EMAIL_MAX) return { error: `The email can have at most ${EMAIL_MAX} characters.` };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Please type a valid email address (name@company.com).' };

  return { member: { name, role, phone: phone || null, email: email || null } };
}

// READ: the team of one project, in the order of ROLES (project manager first), then by name.
async function loadMembers(projectId) {
  const [rows] = await db.execute(
    `SELECT member_id, member_name, member_role, phone, email, added_at
       FROM ProjectMembers
      WHERE proj_id = ?
      ORDER BY FIELD(member_role, ${ROLES.map(() => '?').join(', ')}), member_name`,
    [projectId, ...ROLES]
  );
  return rows;
}

// The data of the team part (views/partials/project-team.hbs).
// opts: message / error, typed (what was typed in the add form, kept after an error),
// editId + editValues (the row shown as an edit form, with what was typed after an error).
async function teamData(project, opts = {}) {
  const members = (await loadMembers(project.proj_id)).map((m) => {
    if (m.member_id !== opts.editId) return m;
    const typed = opts.editValues || {};
    return {
      ...m,
      editing: true,
      editName: typed.name ?? m.member_name,
      editRoles: roleOptions(typed.role ?? m.member_role),
      editPhone: typed.phone ?? m.phone ?? '',
      editEmail: typed.email ?? m.email ?? '',
    };
  });
  const typed = opts.typed || {};
  return {
    project,
    members,
    message: opts.message,
    error: opts.error,
    newName: typed.name,
    newPhone: typed.phone,
    newEmail: typed.email,
    newRoles: roleOptions(typed.role ?? 'Site engineer'),
    nameMax: NAME_MAX,
    phoneMax: PHONE_MAX,
    emailMax: EMAIL_MAX,
  };
}

module.exports = { ROLES, cleanMember, loadMembers, teamData };
