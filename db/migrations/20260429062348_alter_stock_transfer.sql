-- migrate:up
alter table public.stock_transfers
    drop column if exists is_requested,
    drop column if exists requested_products;


-- migrate:down
alter table public.stock_transfers
    add column if not exists requested_products jsonb[] default '{}'::jsonb[],
    add column if not exists is_requested boolean default false;

