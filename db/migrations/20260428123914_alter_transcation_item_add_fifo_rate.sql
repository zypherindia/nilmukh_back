-- migrate:up
alter table transaction_items
add column if not exists purchase_fifo_rate numeric(12,2) default 0;

-- migrate:down

alter table transaction_items
drop column if exists purchase_fifo_rate;
