-- migrate:up

create table stock_counts (
    id uuid DEFAULT gen_random_uuid(),
    store_id uuid not null,
    date timestamp with time zone default now(),
    created_at timestamp with time zone default now(),
    updated_at timestamp with time zone default now(),
    created_by uuid not null,
    updated_by uuid not null,
    is_completed boolean default false not null,
  constraint fk_stock_counts_created_by foreign key (created_by) references users(id),
  constraint fk_stock_counts_updated_by foreign key (updated_by) references users(id),
  constraint fk_stock_counts_store_id foreign key (store_id) references stores(id),
  constraint pk_stock_counts primary key (id)
);

create table stock_count_items (
    id uuid DEFAULT gen_random_uuid(),
    stock_count_id uuid not null,
    product_id uuid not null,
    expected_quantity numeric(12,2) default 0 not null,
    actual_quantity numeric(12,2) default null,
    created_at timestamp with time zone default now(),
    updated_at timestamp with time zone default now(),
    constraint fk_stock_count_items_stock_count_id foreign key (stock_count_id) references stock_counts(id),
    constraint fk_stock_count_items_product_id foreign key (product_id) references products(id),
    constraint pk_stock_count_items primary key (id)
);

-- migrate:down

drop table stock_count_items;
drop table stock_counts;
