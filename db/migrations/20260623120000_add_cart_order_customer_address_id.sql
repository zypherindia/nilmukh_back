-- migrate:up
alter table public.carts
  add column if not exists customer_address_id uuid,
  add constraint fk_carts_customer_address_id
    foreign key (customer_address_id) references public.customer_addresses (id);

create index if not exists idx_carts_customer_address_id
  on public.carts (customer_address_id);

alter table public.orders
  add column if not exists customer_address_id uuid,
  add constraint fk_orders_customer_address_id
    foreign key (customer_address_id) references public.customer_addresses (id);

create index if not exists idx_orders_customer_address_id
  on public.orders (customer_address_id);

-- migrate:down
alter table public.orders drop constraint if exists fk_orders_customer_address_id;
drop index if exists idx_orders_customer_address_id;
alter table public.orders drop column if exists customer_address_id;

alter table public.carts drop constraint if exists fk_carts_customer_address_id;
drop index if exists idx_carts_customer_address_id;
alter table public.carts drop column if exists customer_address_id;
