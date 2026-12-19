exports.controller = async (req, res, next, db) => {
  try {
    await db.query(
      `
        UPDATE sessions
        SET is_deleted = TRUE, deleted_at = NOW()
        WHERE id = $1 AND party_id = $2
      `,
      [req.customer.session_id, req.customer.party_id],
    );

    return res.status(204).end();
  } catch (error) {
    next(error);
  }
};
