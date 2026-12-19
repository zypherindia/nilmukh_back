-- migrate:up
ALTER TABLE parties
ADD COLUMN transport VARCHAR(255),
ADD COLUMN party_source VARCHAR(255) DEFAULT 'store' CHECK (party_source IN ('ecommarce', 'store'));

-- migrate:down
ALTER TABLE parties
DROP COLUMN IF EXISTS transport,
DROP COLUMN IF EXISTS party_source;
