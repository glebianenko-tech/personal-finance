-- Only in personal-finance-schema-test, after real Auth login and password reset.
do $$
declare
  a uuid := current_setting('pf.owner_id')::uuid;
  b uuid := current_setting('pf.other_id')::uuid;
  subject uuid;
  cash uuid;
  loan uuid;
  cat uuid;
  operation uuid;
  debt uuid;
  schedule uuid;
  car uuid;
  request uuid;
begin
  insert into public.profiles(id,display_name) values (b,'Test B');
  insert into public.user_settings(user_id) values (b);
  insert into public.exchange_rates(currency_code,rate_to_eur,rate_date,source)
    values ('USD',0.9,'2026-01-01','fixture');
  foreach subject in array array[a,b] loop
    insert into public.accounts(user_id,name,type,currency_code)
      values (subject,'Fixture','cash','EUR') returning id into cash;
    insert into public.accounts(user_id,name,type,currency_code)
      values (subject,'Fixture','loan','EUR') returning id into loan;
    insert into public.categories(user_id,name,type)
      values (subject,'Fixture','expense') returning id into cat;
    insert into public.transactions(user_id,type,from_account_id,from_amount,from_amount_eur,
      category_id,operation_date,fx_status,source)
      values (subject,'expense',cash,1,1,cat,'2026-01-10','complete','manual') returning id into operation;
    insert into public.debts(user_id,account_id,counterparty,principal_amount,start_date)
      values (subject,loan,'Fixture',10,'2026-01-01') returning id into debt;
    insert into public.debt_schedule(user_id,debt_id,due_date,planned_total)
      values (subject,debt,'2026-01-10',1) returning id into schedule;
    insert into public.debt_payments(user_id,debt_id,schedule_id,interest_transaction_id)
      values (subject,debt,schedule,operation);
    insert into public.vehicles(user_id,name,acquired_on)
      values (subject,'Fixture','2025-01-01') returning id into car;
    insert into public.vehicle_valuations(user_id,vehicle_id,amount,currency_code,valuation_date)
      values (subject,car,1,'EUR','2026-01-01');
    insert into public.categorization_rules(user_id,pattern,match_type,transaction_type,category_id,account_id)
      values (subject,'Fixture','exact','expense',cat,cash);
    insert into public.ai_usage(user_id,provider,model,input_tokens,output_tokens,reserved_cost_eur,billing_period,status)
      values (subject,'test','test',0,0,0,'2026-01-01','reserved');
    insert into public.operation_requests(user_id,idempotency_key,payload_hash)
      values (subject,gen_random_uuid(),'fixture') returning id into request;
    insert into public.audit_log(user_id,entity_type,entity_id,action,request_id)
      values (subject,'account',cash,'create',request);
    insert into public.backup_history(user_id,status) values (subject,'running');
    insert into public.notifications(user_id,debt_schedule_id,type,scheduled_at,status)
      values (subject,schedule,'debt_payment',now(),'scheduled');
  end loop;
end
$$;

-- Inject only synthetic claim combinations at PostgreSQL's trusted boundary.
-- Positive control uses the real session ID. No forged tokens or signing keys.
do $$
declare
  a uuid := current_setting('pf.owner_id')::uuid;
  b uuid := current_setting('pf.other_id')::uuid;
  sid uuid;
  other_sid uuid;
  claims jsonb;
  sample jsonb;
  n int := 0;
  count_rows integer;
begin
  select id into strict sid from auth.sessions where user_id=a;
  select id into strict other_sid from auth.sessions where user_id=b;
  claims := jsonb_build_object('role','authenticated','sub',a,'session_id',sid,
    'exp',extract(epoch from now())+3600,'app_metadata',jsonb_build_object('personal_finance_owner',true));
  foreach sample in array array[
    claims, claims - 'session_id', claims || jsonb_build_object('session_id','invalid'),
    claims || jsonb_build_object('session_id',other_sid), claims || jsonb_build_object('session_id',gen_random_uuid()),
    claims - 'sub', claims || jsonb_build_object('sub',b), claims - 'exp', claims || '{"exp":1}'::jsonb,
    claims - 'app_metadata', claims || '{"role":"anon"}'::jsonb
  ] loop
    perform set_config('request.jwt.claims',sample::text,true);
    set local role authenticated;
    select count(*) into count_rows from public.currencies;
    reset role;
    if count_rows <> (case when n=0 then 3 else 0 end) then raise exception 'PF_TEST_claims_%',n; end if;
    n := n+1;
  end loop;

  -- Roll back the temporary session deadline without changing Auth configuration.
  begin
    update auth.sessions set not_after=now() where id=sid;
    perform set_config('request.jwt.claims',claims::text,true);
    set local role authenticated;
    if exists (select from public.profiles) then raise exception 'PF_TEST_expired_session'; end if;
    raise sqlstate 'PT010';
  exception when sqlstate 'PT010' then null;
  end;
end
$$;
