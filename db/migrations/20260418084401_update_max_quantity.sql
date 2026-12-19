-- migrate:up

UPDATE inventories
SET
  max_quantity = stock,
  updated_at = CURRENT_TIMESTAMP;


-- migrate:down
