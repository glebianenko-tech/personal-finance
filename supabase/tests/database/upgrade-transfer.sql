begin;
create function pg_temp.k(i int) returns uuid language sql immutable as $$
  select md5('dev008-test-' || i)::uuid
$$;
do $$ begin perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
  'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
  jsonb_build_object('personal_finance_owner',true))::text,true); end $$;
select public.create_transaction(pg_temp.k(910),jsonb_build_object('owner',pg_temp.k(1),
  'account',pg_temp.k(18),'currency','EUR','category',pg_temp.k(31),
  'version',1,'type','expense','amount','25.51','date','2026-01-15','description',null));
commit;
