-- migrate:up
-- transaction_items: line shape is box × box_quantity = total_quantity, unit price = rate; optional barcode_id; row id PK.

alter table public.transaction_items
    add column if not exists id uuid;

update public.transaction_items
set id = gen_random_uuid()
where id is null;

alter table public.transaction_items
    alter column id set default gen_random_uuid(),
    alter column id set not null;

do $$
begin
    if not exists (
        select 1 from pg_constraint c
        join pg_class t on c.conrelid = t.oid
        where t.relname = 'transaction_items' and c.conname = 'pk_transaction_items'
    ) then
        alter table public.transaction_items
            add constraint pk_transaction_items primary key (id);
    end if;
end $$;

alter table public.transaction_items
    add column if not exists barcode_id uuid references public.barcodes (id) on delete set null,
    add column if not exists box numeric(12, 2) default 1 not null,
    add column if not exists box_quantity numeric(12, 2) default 0 not null,
    add column if not exists total_quantity numeric(12, 2) default 0 not null,
    add column if not exists rate numeric(12, 2) default 0 not null;

update public.transaction_items ti
set
    rate = coalesce(ti.price, ti.rate, 0),
    box = 1,
    box_quantity = coalesce(ti.quantity, ti.box_quantity, 0),
    total_quantity = coalesce(ti.quantity, ti.total_quantity, 0)
where exists (
    select 1 from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'transaction_items' and c.column_name = 'price'
);

alter table public.transaction_items
    drop column if exists price,
    drop column if exists quantity;

do $$
begin
    if not exists (
        select 1 from pg_constraint c
        join pg_class t on c.conrelid = t.oid
        where t.relname = 'transaction_items' and c.conname = 'fk_transaction_items_barcode_id'
    ) then
        alter table public.transaction_items
            add constraint fk_transaction_items_barcode_id
            foreign key (barcode_id) references public.barcodes (id) on delete set null;
    end if;
end $$;

-- migrate:down
alter table public.transaction_items
    drop constraint if exists fk_transaction_items_barcode_id;

alter table public.transaction_items
    add column if not exists price numeric(12, 2) default 0 not null,
    add column if not exists quantity numeric(12, 2) default 0 not null;

update public.transaction_items
set
    price = coalesce(rate, 0),
    quantity = coalesce(total_quantity, 0)
where true;

alter table public.transaction_items
    drop column if exists barcode_id,
    drop column if exists box,
    drop column if exists box_quantity,
    drop column if exists total_quantity,
    drop column if exists rate;

alter table public.transaction_items
    drop constraint if exists pk_transaction_items;

alter table public.transaction_items
    drop column if exists id;
