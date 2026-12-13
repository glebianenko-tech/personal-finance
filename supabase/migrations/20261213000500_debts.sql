create table public.debts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  account_id uuid not null unique,
  counterparty varchar(150) not null,
  principal_amount numeric(20,4) not null,
  interest_rate numeric(9,6),
  start_date date not null,
  due_date date,
  terms text,
  closed_at timestamptz,
  unique (user_id, id),
  foreign key (user_id, account_id) references public.accounts(user_id, id),
  constraint debts_counterparty check (btrim(counterparty) <> ''),
  constraint debts_principal check (principal_amount > 0 and principal_amount not in ('NaN','Infinity','-Infinity')),
  constraint debts_interest check (interest_rate >= 0 and interest_rate not in ('NaN','Infinity','-Infinity')),
  constraint debts_dates check (due_date >= start_date)
);
alter table public.debts enable row level security;
revoke all on public.debts from public, anon, authenticated, service_role;
create index debts_owner_account on public.debts(user_id, account_id);

create table public.debt_schedule (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null,
  user_id uuid not null references public.profiles(id),
  due_date date not null,
  planned_principal numeric(20,4),
  planned_interest numeric(20,4),
  planned_total numeric(20,4) not null,
  cancelled_at timestamptz,
  unique (user_id, id),
  unique (user_id, debt_id, id),
  foreign key (user_id, debt_id) references public.debts(user_id, id),
  constraint schedule_total check (planned_total > 0 and planned_total not in ('NaN','Infinity','-Infinity')),
  constraint schedule_principal check (planned_principal between 0 and planned_total and planned_principal not in ('NaN','Infinity','-Infinity')),
  constraint schedule_interest check (planned_interest between 0 and planned_total and planned_interest not in ('NaN','Infinity','-Infinity')),
  constraint schedule_sum check (planned_principal + planned_interest = planned_total)
);
alter table public.debt_schedule enable row level security;
revoke all on public.debt_schedule from public, anon, authenticated, service_role;
create index schedule_due on public.debt_schedule(debt_id, due_date);

create table public.debt_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  debt_id uuid not null,
  schedule_id uuid,
  principal_transaction_id uuid unique,
  interest_transaction_id uuid unique,
  created_at timestamptz not null default now(),
  foreign key (user_id, debt_id) references public.debts(user_id, id),
  foreign key (user_id, debt_id, schedule_id) references public.debt_schedule(user_id, debt_id, id),
  foreign key (user_id, principal_transaction_id) references public.transactions(user_id, id),
  foreign key (user_id, interest_transaction_id) references public.transactions(user_id, id),
  constraint payments_operations check (principal_transaction_id is distinct from interest_transaction_id)
);
alter table public.debt_payments enable row level security;
revoke all on public.debt_payments from public, anon, authenticated, service_role;
create index payments_schedule on public.debt_payments(debt_id, schedule_id);
