begin;
create function pg_temp.k(i int) returns uuid language sql immutable as $$
  select md5('dev008-test-' || i)::uuid
$$;
do $$ begin perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
  'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
  jsonb_build_object('personal_finance_owner',true))::text,true); end $$;
select public.initialize_categories();
select public.create_account(pg_temp.k(2210),'{"fields":{"name":"Legacy account","currency_code":"EUR","type":"bank","institution":null,"description":null},"amount":"100","date":"2026-01-01"}');
select public.create_category(pg_temp.k(2211),'{"name":"Legacy category","type":"expense","parent_id":null}');
select public.add_manual_rate(pg_temp.k(2212),'{"date":"2026-02-11","currency":"RUB","value":"0.02"}');
commit;
