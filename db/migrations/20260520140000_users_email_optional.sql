-- migrate:up
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;

-- migrate:down
UPDATE users SET email = phone_number || '@placeholder.local' WHERE email IS NULL;
ALTER TABLE users ALTER COLUMN email SET NOT NULL;
