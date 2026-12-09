// Project site team (CRUD): the people working on one of the Contractor's projects, shown on the project page.
//   CREATE  add a person (name, job, phone, email)  POST   /projects/:projectId/team
//   READ    the team on the project page           GET    /projects/:projectId (routes/projects.js), /projects/:projectId/team
//   UPDATE  change a person                        PUT    /projects/:projectId/team/:memberId
//   DELETE  remove a person                        DELETE /projects/:projectId/team/:memberId
// Site engineer login: give a person a one-time code to sign up (POST .../:memberId/invite), or take the access
// back (DELETE .../:memberId/login). See lib/site-engineers.js and routes/site-register.js.
// app.js only lets Contractors in. Every query checks that the project belongs to the logged-in Contractor.
const express = require('express');
const db = require('../db');
const { cleanMember, teamData } = require('../lib/project-team');
const { INVITE_DAYS, newInviteCode, hashInviteCode } = require('../lib/site-engineers');
const { notify } = require('../lib/notify');

const router = express.Router({ mergeParams: true }); // mergeParams: read :projectId from the path in app.js

const gone = '<div class="alert alert-danger" role="alert">That project no longer exists.</div>';

// Wrap every handler: an unexpected error is logged and a short message is sent instead of crashing.
const safe = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('Project team error:', err);
    res.send('<div class="alert alert-danger" role="alert">Something went wrong. Please reload the page.</div>');
  }
};

// Runs before every route in this file: the project must be one of the logged-in Contractor's OWN projects.
router.use(async (req, res, next) => {
  try {
    const [rows] = await db.execute(
      `SELECT p.proj_id, p.proj_name
         FROM Projects p JOIN Contractors c ON c.contractor_id = p.contractor_id
        WHERE p.proj_id = ? AND c.user_id = ?`,
      [Number(req.params.projectId), req.user.user_id]
    );
    if (!rows[0]) return req.get('HX-Request') ? res.send(gone) : res.redirect('/projects');
    req.project = rows[0];
    next();
  } catch (err) {
    next(err);
  }
});

// Send the team part again (#project-team), which HTMX swaps.
async function renderTeam(req, res, opts = {}) {
  res.render('partials/project-team', { layout: false, ...(await teamData(req.project, opts)) });
}

// One person of THIS project (a person of another project gives "not found").
async function findMember(req, memberId) {
  const [rows] = await db.execute(
    'SELECT member_id, member_name, user_id FROM ProjectMembers WHERE member_id = ? AND proj_id = ?',
    [memberId, req.project.proj_id]
  );
  return rows[0];
}

// READ: only the team part (the Cancel button of an edit form).
router.get('/', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/projects/${req.project.proj_id}#project-team`); // typed in the address bar
  await renderTeam(req, res);
}));

// CREATE
router.post('/', safe(async (req, res) => {
  const { member, error } = cleanMember(req.body);
  if (error) return renderTeam(req, res, { error, typed: req.body });
  await db.execute(
    'INSERT INTO ProjectMembers (proj_id, member_name, member_role, phone, email) VALUES (?, ?, ?, ?, ?)',
    [req.project.proj_id, member.name, member.role, member.phone, member.email]
  );
  await renderTeam(req, res, { message: `${member.name} (${member.role}) was added to the team.` });
}));

// Show one row as an edit form.
router.get('/:memberId(\\d+)/edit', safe(async (req, res) => {
  if (!req.get('HX-Request')) return res.redirect(`/projects/${req.project.proj_id}#project-team`);
  const found = await findMember(req, Number(req.params.memberId));
  if (!found) return renderTeam(req, res, { error: 'That person is no longer on the team.' });
  await renderTeam(req, res, { editId: found.member_id });
}));

// UPDATE
router.put('/:memberId(\\d+)', safe(async (req, res) => {
  const found = await findMember(req, Number(req.params.memberId));
  if (!found) return renderTeam(req, res, { error: 'That person is no longer on the team.' });
  const { member, error } = cleanMember(req.body);
  if (error) return renderTeam(req, res, { error, editId: found.member_id, editValues: req.body });
  await db.execute(
    `UPDATE ProjectMembers SET member_name = ?, member_role = ?, phone = ?, email = ?
      WHERE member_id = ? AND proj_id = ?`,
    [member.name, member.role, member.phone, member.email, found.member_id, req.project.proj_id]
  );
  await renderTeam(req, res, { message: `${member.name} was saved.` });
}));

// DELETE
router.delete('/:memberId(\\d+)', safe(async (req, res) => {
  const found = await findMember(req, Number(req.params.memberId));
  if (!found) return renderTeam(req, res, { error: 'That person is no longer on the team.' });
  await db.execute('DELETE FROM ProjectMembers WHERE member_id = ? AND proj_id = ?', [found.member_id, req.project.proj_id]);
  await renderTeam(req, res, { message: `${found.member_name} was removed from the team.` });
}));

// INVITE: a one-time code for this person's site engineer login. It is shown once (only its hash is saved) and works
// for INVITE_DAYS days. A new code replaces the old one. Someone who already has a login can't be invited again.
router.post('/:memberId(\\d+)/invite', safe(async (req, res) => {
  const found = await findMember(req, Number(req.params.memberId));
  if (!found) return renderTeam(req, res, { error: 'That person is no longer on the team.' });
  if (found.user_id) return renderTeam(req, res, { error: `${found.member_name} can already log in.` });
  let code;
  for (let attempt = 0; !code; attempt += 1) {
    const candidate = newInviteCode();
    try {
      await db.execute(
        `UPDATE ProjectMembers SET invite_hash = ?, invite_expires = NOW() + INTERVAL ${INVITE_DAYS} DAY
          WHERE member_id = ? AND proj_id = ?`,
        [hashInviteCode(candidate), found.member_id, req.project.proj_id]);
      code = candidate;
    } catch (err) {
      if (err.code !== 'ER_DUP_ENTRY' || attempt >= 2) throw err; // the same code exists already (very rare): try another
    }
  }
  const [[{ expires }]] = await db.execute('SELECT invite_expires AS expires FROM ProjectMembers WHERE member_id = ?', [found.member_id]);
  await renderTeam(req, res, { invite: { name: found.member_name, code, expires } });
}));

// TAKE BACK: the person can no longer open this project (and an open code stops working). Their login stays,
// so they keep the other projects they are on.
router.delete('/:memberId(\\d+)/login', safe(async (req, res) => {
  const found = await findMember(req, Number(req.params.memberId));
  if (!found) return renderTeam(req, res, { error: 'That person is no longer on the team.' });
  await db.execute(
    'UPDATE ProjectMembers SET user_id = NULL, invite_hash = NULL, invite_expires = NULL WHERE member_id = ? AND proj_id = ?',
    [found.member_id, req.project.proj_id]);
  if (found.user_id) {
    await notify(db, found.user_id, `You can no longer open the project "${req.project.proj_name}".`);
    return renderTeam(req, res, { message: `${found.member_name} can no longer open this project.` });
  }
  await renderTeam(req, res, { message: `The code for ${found.member_name} was cancelled.` });
}));

module.exports = router;
