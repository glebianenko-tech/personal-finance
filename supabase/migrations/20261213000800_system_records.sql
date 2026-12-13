create table public.operation_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  idempotency_key uuid not null,
  payload_hash text not null,
  result jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, id),
  unique (user_id, idempotency_key),
  constraint requests_hash check (btrim(payload_hash) <> ''),
  constraint requests_dates check (completed_at >= created_at)
);
alter table public.operation_requests enable row level security;
revoke all on public.operation_requests from public, anon, authenticated, service_role;

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  entity_type varchar(50) not null,
  entity_id uuid not null,
  action varchar(20) not null,
  old_data jsonb,
  new_data jsonb,
  request_id uuid,
  created_at timestamptz not null default now(),
  foreign key (user_id, request_id) references public.operation_requests(user_id, id),
  constraint audit_action check (action in ('create','update','delete','restore','archive'))
);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from public, anon, authenticated, service_role;
create index audit_history on public.audit_log(user_id, entity_type, entity_id, created_at);

create table public.backup_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  status varchar(20) not null,
  storage_ref text,
  checksum text,
  size_bytes bigint,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  error_code varchar(100),
  constraint backup_status check (status in ('running','completed','failed')),
  constraint backup_size check (size_bytes >= 0),
  constraint backup_dates check (completed_at >= started_at)
);
alter table public.backup_history enable row level security;
revoke all on public.backup_history from public, anon, authenticated, service_role;
create index backup_started on public.backup_history(user_id, started_at);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  debt_schedule_id uuid not null,
  type varchar(30) not null,
  scheduled_at timestamptz not null,
  status varchar(20) not null,
  read_at timestamptz,
  delivered_at timestamptz,
  foreign key (user_id, debt_schedule_id) references public.debt_schedule(user_id, id),
  constraint notifications_type check (type = 'debt_payment'),
  constraint notifications_status check (status in ('scheduled','delivered','read','cancelled','failed'))
);
alter table public.notifications enable row level security;
revoke all on public.notifications from public, anon, authenticated, service_role;
create index notifications_queue on public.notifications(user_id, status, scheduled_at);
