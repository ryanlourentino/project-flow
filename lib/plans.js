// Plans (SaaS model): is this Contractor on the Professional plan? (table Contractors, column plan)
async function isProfessional(db, userId) {
  const [rows] = await db.execute('SELECT plan FROM Contractors WHERE user_id = ?', [userId]);
  return Boolean(rows[0]) && rows[0].plan === 'Professional';
}

module.exports = { isProfessional };
