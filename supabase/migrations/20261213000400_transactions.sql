create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  type varchar(30) not null,
  from_account_id uuid,
  to_account_id uuid,
  from_amount numeric(20,4),
  to_amount numeric(20,4),
  from_fx_rate_id uuid references public.exchange_rates(id),
  to_fx_rate_id uuid references public.exchange_rates(id),
  from_amount_eur numeric(20,2),
  to_amount_eur numeric(20,2),
  fx_status varchar(20) not null,
  category_id uuid,
  description text,
  operation_date date not null,
  source varchar(20) not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, id),
  foreign key (user_id, from_account_id) references public.accounts(user_id, id),
  foreign key (user_id, to_account_id) references public.accounts(user_id, id),
  foreign key (user_id, category_id, type) references public.categories(user_id, id, type),
  constraint transactions_source check (source in ('manual','text','ai','restore')),
  constraint transactions_version check (version >= 1),
  constraint transactions_category check ((type in ('income','expense')) = (category_id is not null)),
  constraint transactions_sides check (
    case type
      when 'income' then from_account_id is null and to_account_id is not null
      when 'expense' then from_account_id is not null and to_account_id is null
      when 'asset_sale' then from_account_id is null and to_account_id is not null
      when 'transfer' then from_account_id is not null and to_account_id is not null and from_account_id <> to_account_id
      when 'opening' then num_nonnulls(from_account_id, to_account_id) = 1
      when 'adjustment' then num_nonnulls(from_account_id, to_account_id) = 1
      else false
    end
  ),
  constraint transactions_from check (
    (from_account_id is null) = (from_amount is null)
    and (from_account_id is not null or (from_fx_rate_id is null and from_amount_eur is null))
  ),
  constraint transactions_to check (
    (to_account_id is null) = (to_amount is null)
    and (to_account_id is not null or (to_fx_rate_id is null and to_amount_eur is null))
  ),
  constraint transactions_from_amount check (from_amount > 0 and from_amount not in ('NaN','Infinity','-Infinity')),
  constraint transactions_to_amount check (to_amount > 0 and to_amount not in ('NaN','Infinity','-Infinity')),
  constraint transactions_from_eur check (from_amount_eur >= 0 and from_amount_eur not in ('NaN','Infinity','-Infinity')),
  constraint transactions_to_eur check (to_amount_eur >= 0 and to_amount_eur not in ('NaN','Infinity','-Infinity')),
  constraint transactions_fx_status check (
    fx_status = case
      when num_nonnulls(from_amount_eur, to_amount_eur) = 0 then 'missing'
      when num_nonnulls(from_amount_eur, to_amount_eur) = num_nonnulls(from_account_id, to_account_id) then 'complete'
      else 'partial'
    end
  )
);
alter table public.transactions enable row level security;
revoke all on public.transactions from public, anon, authenticated, service_role;

create unique index transactions_opening on public.transactions(user_id, coalesce(from_account_id, to_account_id))
  where type = 'opening' and deleted_at is null;
create index transactions_history on public.transactions(user_id, operation_date) where deleted_at is null;
create index transactions_from_history on public.transactions(from_account_id, operation_date) where deleted_at is null;
create index transactions_to_history on public.transactions(to_account_id, operation_date) where deleted_at is null;
create index transactions_by_category on public.transactions(user_id, category_id, operation_date) where deleted_at is null;
