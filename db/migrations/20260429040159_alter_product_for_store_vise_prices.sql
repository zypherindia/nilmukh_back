-- migrate:up
-- Per-store pricing moves from products to product_store_details; products becomes a global catalog row.

create table if not exists public.product_store_details (
    id uuid primary key default gen_random_uuid(),
    product_id uuid not null references public.products (id) on delete cascade,
    store_id uuid not null references public.stores (id),
    purchase_price numeric(12, 2) not null default 0,
    price numeric(12, 2) not null default 0,
    wholes_saller_price numeric(12, 2) not null default 0,
    retailer_price numeric(12, 2) not null default 0,
    resailer_price numeric(12, 2) not null default 0,
    purchase_fifo_rate numeric(12, 2) not null default 0,
    is_active boolean not null default true,
    created_by uuid references public.users (id) on delete set null,
    updated_by uuid references public.users (id) on delete set null,
    created_at timestamp with time zone default current_timestamp,
    updated_at timestamp with time zone default current_timestamp,
    constraint uq_product_store_details_product_store unique (product_id, store_id)
);

create index if not exists idx_product_store_details_store_id
    on public.product_store_details using btree (store_id);

create index if not exists idx_product_store_details_product_id
    on public.product_store_details using btree (product_id);

insert into public.product_store_details (
    product_id,
    store_id,
    purchase_price,
    price,
    wholes_saller_price,
    retailer_price,
    resailer_price,
    purchase_fifo_rate,
    is_active
)
select
    p.id,
    p.store_id,
    p.purchase_price,
    p.price,
    p.wholes_saller_price,
    p.retailer_price,
    p.resailer_price,
    coalesce(p.purchase_fifo_rate, p.purchase_price, 0),
    true
from public.products p;

alter table public.products drop constraint if exists fk_products_store_id;

drop index if exists public.idx_products_store_id;

alter table public.products
    drop column if exists store_id,
    drop column if exists purchase_price,
    drop column if exists price,
    drop column if exists wholes_saller_price,
    drop column if exists retailer_price,
    drop column if exists resailer_price,
    drop column if exists purchase_fifo_rate;

-- migrate:down
alter table public.products
    add column if not exists store_id uuid,
    add column if not exists purchase_price numeric(12, 2) default 0 not null,
    add column if not exists price numeric(12, 2) default 0 not null,
    add column if not exists wholes_saller_price numeric(12, 2) default 0 not null,
    add column if not exists retailer_price numeric(12, 2) default 0 not null,
    add column if not exists resailer_price numeric(12, 2) default 0 not null,
    add column if not exists purchase_fifo_rate numeric(12, 2) default 0;

update public.products p
set
    store_id = s.store_id,
    purchase_price = s.purchase_price,
    price = s.price,
    wholes_saller_price = s.wholes_saller_price,
    retailer_price = s.retailer_price,
    resailer_price = s.resailer_price,
    purchase_fifo_rate = s.purchase_fifo_rate
from (
    select distinct on (psd.product_id)
        psd.product_id,
        psd.store_id,
        psd.purchase_price,
        psd.price,
        psd.wholes_saller_price,
        psd.retailer_price,
        psd.resailer_price,
        psd.purchase_fifo_rate
    from public.product_store_details psd
    order by psd.product_id, psd.store_id
) s
where p.id = s.product_id;

alter table public.products alter column store_id set not null;

alter table public.products
    add constraint fk_products_store_id foreign key (store_id) references public.stores (id);

create index if not exists idx_products_store_id on public.products using btree (store_id);

drop table if exists public.product_store_details cascade;
