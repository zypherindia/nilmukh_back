-- migrate:up
ALTER TABLE angadiyas ADD COLUMN title TEXT;

-- migrate:down
ALTER TABLE angadiyas DROP COLUMN title;
