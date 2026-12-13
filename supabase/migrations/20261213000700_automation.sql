create table public.categorization_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  pattern text not null,
  match_type varchar(20) not null,
  transaction_type varchar(30) not null,
  category_id uuid,
  account_id uuid,
  priority integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (user_id, category_id, transaction_type) references public.categories(user_id, id, type),
  foreign key (user_id, account_id) references public.accounts(user_id, id),
  constraint rules_pattern check (btrim(pattern) <> ''),
  constraint rules_target check (category_id is not null or account_id is not null),
  constraint rules_match check (match_type in ('exact','contains')),
  constraint rules_type check (transaction_type in ('income','expense','transfer','opening','adjustment','asset_sale'))
);
alter table public.categorization_rules enable row level security;
revoke all on public.categorization_rules from public, anon, authenticated, service_role;
create index rules_active on public.categorization_rules(user_id, is_active);

create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  provider varchar(50) not null,
  model varchar(100) not null,
  input_tokens integer not null,
  output_tokens integer not null,
  reserved_cost_eur numeric(16,8) not null,
  actual_cost_eur numeric(16,8),
  billing_period date not null,
  status varchar(20) not null,
  created_at timestamptz not null default now(),
  constraint usage_provider check (btrim(provider) <> '' and btrim(model) <> ''),
  constraint usage_tokens check (input_tokens >= 0 and output_tokens >= 0),
  constraint usage_reserved check (reserved_cost_eur >= 0 and reserved_cost_eur not in ('NaN','Infinity','-Infinity')),
  constraint usage_actual check (actual_cost_eur >= 0 and actual_cost_eur not in ('NaN','Infinity','-Infinity')),
  constraint usage_period check (extract(day from billing_period) = 1),
  constraint usage_status check (status in ('reserved','completed','failed','unknown'))
);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from public, anon, authenticated, service_role;
create index usage_month on public.ai_usage(user_id, billing_period);
