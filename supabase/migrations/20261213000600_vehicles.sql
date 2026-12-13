create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  name varchar(150) not null,
  brand varchar(100),
  model varchar(100),
  manufacture_year smallint,
  acquired_on date not null,
  sold_transaction_id uuid unique,
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (user_id, id),
  foreign key (user_id, sold_transaction_id) references public.transactions(user_id, id),
  constraint vehicles_name check (btrim(name) <> '')
);
alter table public.vehicles enable row level security;
revoke all on public.vehicles from public, anon, authenticated, service_role;

create table public.vehicle_valuations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  vehicle_id uuid not null,
  amount numeric(20,4) not null,
  currency_code char(3) not null references public.currencies(code),
  valuation_date date not null,
  comment text,
  created_at timestamptz not null default now(),
  foreign key (user_id, vehicle_id) references public.vehicles(user_id, id),
  constraint valuations_amount check (amount >= 0 and amount not in ('NaN','Infinity','-Infinity'))
);
alter table public.vehicle_valuations enable row level security;
revoke all on public.vehicle_valuations from public, anon, authenticated, service_role;
create index valuations_history on public.vehicle_valuations(vehicle_id, valuation_date);
