const Joi = require("joi");
const bcrypt = require("bcryptjs");
const Schema = require("@/config/validationSchema");
const Database = require("@/service/database");

exports.validationSchema = {
  body: Joi.object({
    name: Schema.name().required(),
    phone_number: Schema.phoneNumber().required(),
    password: Schema.password().required(),
    email: Schema.email().optional().allow('', null),
    store_id: Schema.uuid().optional().allow('' , null),
    type: Schema.user.type(),
  }),
};

exports.controller = async (req, res, next) => {
  const { name, phone_number, email, password, store_id, type = 'manager' } = req.body;
  const normalizedEmail = email && String(email).trim() ? String(email).trim() : null;

  const db = await Database.getConnection();

  req.user.permissionCheck(store_id, 'user.create');

  try {
    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await db.queryOne(
      `
        INSERT INTO users (name, phone_number, email, password, store_id, type)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING *
      `,
      [name, phone_number, normalizedEmail, hashedPassword, [store_id], type]
    );

    delete user.password;

    res.status(200).json(user);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
