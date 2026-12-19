-- migrate:up
ALTER TABLE notes 
ADD COLUMN date DATE,
ADD COLUMN expenses NUMERIC(15,2);

-- migrate:down
ALTER TABLE notes
DROP COLUMN date,
DROP COLUMN expenses;
