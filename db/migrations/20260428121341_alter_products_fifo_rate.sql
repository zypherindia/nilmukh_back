-- migrate:up

alter table products
add column if not exists purchase_fifo_rate numeric(12,2) default 0;

-- migrate:down

alter table products
drop column if exists purchase_fifo_rate;
