-- migrate:up

alter table users add column store_id uuid[] default '{}'::uuid[];

-- migrate:down

alter table users drop column store_id;

