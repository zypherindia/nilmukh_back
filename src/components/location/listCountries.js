exports.validationSchema = {};

exports.controller = async (req, res, next, db) => {
  const countries = await db.queryAll('SELECT id, name FROM countries ORDER BY name');
  res.status(200).json(countries);
};
