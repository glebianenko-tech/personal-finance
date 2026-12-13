-- Client permissions remain closed until DEV-010. No changes to Supabase-owned schemas.
create table public.currencies (
  code char(3) primary key,
  name varchar(100) not null,
  symbol varchar(10) not null,
  decimal_places smallint not null,
  is_active boolean not null default true,
  constraint currencies_code check (code ~ '^[A-Z]{3}$'),
  constraint currencies_name check (btrim(name) <> '' and btrim(symbol) <> ''),
  constraint currencies_scale check (decimal_places between 0 and 4)
);
alter table public.currencies enable row level security;
revoke all on public.currencies from public, anon, authenticated, service_role;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  display_name varchar(150) not null,
  created_at timestamptz not null default now(),
  constraint profiles_name check (btrim(display_name) <> '')
);
alter table public.profiles enable row level security;
revoke all on public.profiles from public, anon, authenticated, service_role;

create table public.user_settings (
  user_id uuid primary key references public.profiles(id),
  base_currency char(3) not null default 'EUR' references public.currencies(code),
  language varchar(5) not null default 'ru',
  timezone varchar(64) not null default 'Europe/Nicosia',
  ai_monthly_limit_eur numeric(16,8) not null default 0,
  notifications_enabled boolean not null default true,
  debt_reminder_days integer not null default 3,
  constraint settings_locale check (base_currency = 'EUR' and language = 'ru' and timezone = 'Europe/Nicosia'),
  constraint settings_budget check (ai_monthly_limit_eur >= 0 and ai_monthly_limit_eur not in ('NaN','Infinity','-Infinity')),
  constraint settings_reminder check (debt_reminder_days >= 0)
);
alter table public.user_settings enable row level security;
revoke all on public.user_settings from public, anon, authenticated, service_role;
