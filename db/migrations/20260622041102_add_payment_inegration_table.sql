-- migrate:up
drop table if exists public.wishlists;

create table if not exists public.payment_transactions (
  id uuid not null default gen_random_uuid(),
  party_id uuid not null,
  order_id uuid,
  cart_id uuid,
  razorpay_order_id character varying(255),
  razorpay_payment_id character varying(255),
  razorpay_signature text,
  amount numeric(12,2) not null,
  currency character varying(10) not null default 'INR',
  payment_method character varying(50),
  status character varying(50) not null default 'pending',
  order_created boolean not null default false,
  payment_verified boolean not null default false,
  gateway_response jsonb,
  notes jsonb,
  failure_reason text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint pk_payment_transactions primary key (id),
  constraint fk_payment_transactions_party_id
    foreign key (party_id) references public.parties (id),
  constraint fk_payment_transactions_order_id
    foreign key (order_id) references public.orders (id),
  constraint fk_payment_transactions_cart_id
    foreign key (cart_id) references public.carts (id)
);

create index if not exists idx_payment_transactions_party_id
  on public.payment_transactions (party_id);

create index if not exists idx_payment_transactions_order_id
  on public.payment_transactions (order_id);

create index if not exists idx_payment_transactions_cart_id
  on public.payment_transactions (cart_id);

create unique index if not exists uq_payment_transactions_razorpay_order_id
  on public.payment_transactions (razorpay_order_id)
  where razorpay_order_id is not null;

create index if not exists idx_payment_transactions_status
  on public.payment_transactions (status);

-- migrate:down


drop table if exists public.payment_transactions;
