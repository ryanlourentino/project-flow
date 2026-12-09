// Project site team (CRUD): the people working on one of the Contractor's projects, shown on the project page.
//   CREATE  add a person (name, job, phone, email)  POST   /projects/:projectId/team
//   READ    the team on the project page           GET    /projects/:projectId (routes/projects.js), /projects/:projectId/team
//   UPDATE  change a person                        PUT    /projects/:projectId/team/:memberId
//   DELETE  remove a person                        DELETE /projects/:projectId/team/:memberId
// app.js only lets Contractors in. Every query checks that the project belongs to the logged-in Contractor.
const express = require('express');
const db = require('../db');
const { cleanMember, teamData } = require('../lib/project-team');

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
    'SELECT member_id, member_name FROM ProjectMembers WHERE member_id = ? AND proj_id = ?',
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

module.exports = router;
