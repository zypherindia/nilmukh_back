-- migrate:up
ALTER TABLE parties
  ADD COLUMN IF NOT EXISTS country varchar(100) DEFAULT 'India',
  ADD COLUMN IF NOT EXISTS state_id uuid REFERENCES states(id),
  ADD COLUMN IF NOT EXISTS city_id uuid REFERENCES cities(id);

-- migrate:down
ALTER TABLE parties
  DROP COLUMN IF EXISTS city_id,
  DROP COLUMN IF EXISTS state_id,
  DROP COLUMN IF EXISTS country;
