create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  name varchar(150) not null,
  type varchar(30) not null,
  institution varchar(150),
  currency_code char(3) not null references public.currencies(code),
  description text,
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (user_id, id),
  constraint accounts_name check (btrim(name) <> ''),
  constraint accounts_type check (type in ('bank','cash','wallet','savings','credit_card','loan','mortgage','debt','receivable'))
);
alter table public.accounts enable row level security;
revoke all on public.accounts from public, anon, authenticated, service_role;
create index accounts_currency on public.accounts(user_id, currency_code);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  parent_id uuid,
  name varchar(100) not null,
  type varchar(10) not null,
  icon varchar(50),
  color varchar(20),
  archived_at timestamptz,
  unique (user_id, id, type),
  foreign key (user_id, parent_id, type) references public.categories(user_id, id, type),
  constraint categories_name check (btrim(name) <> ''),
  constraint categories_type check (type in ('income','expense')),
  constraint categories_not_self check (parent_id <> id)
);
alter table public.categories enable row level security;
revoke all on public.categories from public, anon, authenticated, service_role;
create index categories_parent on public.categories(user_id, parent_id);

create table public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  currency_code char(3) not null references public.currencies(code),
  rate_to_eur numeric(24,12) not null,
  rate_date date not null,
  source varchar(100) not null,
  fetched_at timestamptz not null default now(),
  unique (currency_code, rate_date, source),
  constraint rates_non_eur check (currency_code <> 'EUR'),
  constraint rates_value check (rate_to_eur > 0 and rate_to_eur not in ('NaN','Infinity','-Infinity')),
  constraint rates_source check (btrim(source) <> '')
);
alter table public.exchange_rates enable row level security;
revoke all on public.exchange_rates from public, anon, authenticated, service_role;
