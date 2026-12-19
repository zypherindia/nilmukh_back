-- migrate:up
alter table public.order_items
    add column if not exists barcode_id uuid references public.barcodes (id) on delete set null,
    add column if not exists box numeric(12, 2) default 1 not null,
    add column if not exists box_quantity numeric(12, 2) default 0 not null,
    add column if not exists total_quantity numeric(12, 2) default 0 not null,
    add column if not exists rate numeric(12, 2) default 0 not null;

update public.order_items oi
set
    rate = coalesce(oi.price, oi.rate, 0),
    box = 1,
    box_quantity = coalesce(oi.quantity, oi.box_quantity, 0),
    total_quantity = coalesce(oi.quantity, oi.total_quantity, 0)
where exists (
    select 1 from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'order_items' and c.column_name = 'price'
);

alter table public.order_items
    drop column if exists price,
    drop column if exists quantity;

-- migrate:down
alter table public.order_items
    add column if not exists price numeric(12, 2) default 0 not null,
    add column if not exists quantity numeric(12, 2) default 0 not null;

update public.order_items
set
    price = coalesce(rate, 0),
    quantity = coalesce(total_quantity, 0)
where true;

alter table public.order_items
    drop column if exists barcode_id,
    drop column if exists box,
    drop column if exists box_quantity,
    drop column if exists total_quantity,
    drop column if exists rate;
