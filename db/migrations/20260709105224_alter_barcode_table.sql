-- migrate:up

ALTER TABLE barcodes
    ADD COLUMN IF NOT EXISTS is_existing boolean NOT NULL DEFAULT false;

-- migrate:down

ALTER TABLE barcodes DROP COLUMN IF EXISTS is_existing;
