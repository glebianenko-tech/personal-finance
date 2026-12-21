-- Runs after accounts.sql with synthetic data inside ROLLBACK.
create function pg_temp.fx_fail_audit() returns trigger language plpgsql as $$
begin
  if current_setting('pf.fail_fx',true)='yes' and new.entity_type='transactions' then
    raise exception 'test failure' using errcode='PF013';
  end if;
  return new;
end $$;
create trigger fx_fail_audit before insert on public.audit_log for each row execute function pg_temp.fx_fail_audit();

do $$
declare
  today date := (now() at time zone 'Europe/Nicosia')::date;
  input text;
  job uuid;
  q text;
  r jsonb;
  p jsonb;
  v jsonb;
  opening jsonb;
  known numeric;
  k uuid := gen_random_uuid();
  ts timestamptz;
begin
  if pf_internal.fx_inverse('3')<>0.333333333333 or pf_internal.fx_inverse('6')<>0.166666666667
    or pf_internal.fx_inverse('8192')<>0.000122070313
    or pf_internal.fx_inverse('8192.000000001')<>0.000122070312
    or pf_internal.fx_inverse('8191.999999999')<>0.000122070313
    or round(-0.005,2)<>-0.01 then raise exception 'PF_TEST_inverse'; end if;
  foreach q in array array['0','-1','1e3','NaN','Infinity','0.000000000001','99999999999999999','1.0000000000000000001'] loop
    begin
      perform pf_internal.fx_inverse(q);
      raise exception 'PF_TEST_bad_quote' using errcode='PF013';
    exception when raise_exception then if sqlerrm<>'invalid_quote' then raise; end if;
    end;
  end loop;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  set local role authenticated;
  r := public.read_account_overview();
  if r->>'total' is not null or r->>'known' is null or r#>>'{rates,USD,quote}' is not null
    then raise exception 'PF_TEST_incomplete'; end if;
  known := (r->>'known')::numeric;
  p := jsonb_build_object('fields','{"currency_code":"USD","name":"FX","institution":null,"description":null,"type":"bank"}'::jsonb,
    'amount','50','date',today-1);
  opening := public.create_account(gen_random_uuid(),p);
  if opening#>>'{opening,eur}' is not null then raise exception 'PF_TEST_no_history'; end if;
  reset role;
  input := format('{"result":"success","base_code":"EUR","time_last_update_unix":%s,"time_next_update_unix":%s,"time_eol_unix":0,"rates":{"EUR":1,"USD":1.25,"RUB":100}}',
    floor(extract(epoch from now())),floor(extract(epoch from now()))+86400);
  foreach q in array array[replace(input,'"RUB":100','"RUB":0'),replace(input,'"USD":1.25','"USD":"1.25"'),
    replace(input,'"RUB":100','"RUB":1,"RUB":100'),replace(input,'"base_code":"EUR"','"base_code":"USD"'),
    replace(input,',"RUB":100',''),'{'] loop
    insert into pf_internal.fx_runs default values returning id into job;
    if not public.claim_fx_run(job) or public.finish_fx_run(job,q,null) not in ('invalid_quote','invalid_response')
       or exists(select from exchange_rates where source='exchangerate-api') then raise exception 'PF_TEST_invalid_pair'; end if;
    delete from pf_internal.fx_runs where id=job;
  end loop;
  insert into pf_internal.fx_runs default values returning id into job;
  set local role service_role;
  if not public.claim_fx_run(job) then raise exception 'PF_TEST_claim'; end if;
  if public.claim_fx_run(job) then raise exception 'PF_TEST_duplicate_claim'; end if;
  if public.finish_fx_run(job,input,null)<>'success' then raise exception 'PF_TEST_finish'; end if;
  if public.finish_fx_run(job,input,null)<>'success' then raise exception 'PF_TEST_replay_fx'; end if;
  begin
    perform public.finish_fx_run(job,input||' ',null);
    raise exception 'PF_TEST_hash' using errcode='PF013';
  exception when raise_exception then if sqlerrm<>'payload_conflict' then raise; end if;
  end;
  reset role;
  select fetched_at into strict ts from exchange_rates where source='exchangerate-api' and currency_code='USD';
  if (select count(*) from exchange_rates where source='exchangerate-api' and rate_date=today)<>2
    then raise exception 'PF_TEST_pair'; end if;
  delete from pf_internal.fx_runs where id=job;
  insert into pf_internal.fx_runs default values returning id into job;
  perform public.claim_fx_run(job);
  if public.finish_fx_run(job,replace(input,'"RUB":100','"RUB":99'),null)<>'rate_conflict'
    or (select fetched_at from exchange_rates where source='exchangerate-api' and currency_code='USD')<>ts
    then raise exception 'PF_TEST_conflicting_pair'; end if;
  -- The feed supersedes an earlier manual quote on the same day for new estimates only.
  insert into exchange_rates(currency_code,rate_date,rate_to_eur,source) values('USD',today,0.3,'manual');
  if (pf_internal.fx_rate('USD',today)).source is distinct from 'exchangerate-api'
    then raise exception 'PF_TEST_tie'; end if;
  set local role authenticated;
  r := public.read_account_overview();
  -- Existing fixtures have a net RUB 180 and USD 0.
  if (r->>'total')::numeric is distinct from known+41.80 or r#>>'{rates,USD,quote,value}' is distinct from '0.800000000000'
    or r->>'state'<>'rate_conflict' then raise exception 'PF_TEST_total'; end if;
  r := public.read_account_overview((opening->>'id')::uuid);
  if r#>>'{accounts,0,eur}' is distinct from '40.00' or r#>>'{accounts,0,opening,eur}' is not null
    then raise exception 'PF_TEST_today_not_historical'; end if;
  r := public.create_account(gen_random_uuid(),p||jsonb_build_object('date',today,'amount','-50'));
  if r#>>'{opening,eur}' is distinct from '-40.00' then raise exception 'PF_TEST_priced_opening'; end if;
  foreach v in array array['0.5','"0"','"-1"','"1.0000000000001"','"1e1"','"1000000000000"']::jsonb[] loop
    begin
      perform public.add_manual_rate(gen_random_uuid(),jsonb_build_object('currency','USD','date',today-1,'value',v));
      raise exception 'PF_TEST_manual_validation' using errcode='PF013';
    exception when raise_exception then if sqlerrm<>'invalid_rate' then raise; end if;
    end;
  end loop;
  p := jsonb_build_object('currency','USD','date',today-2,'value','0.9');
  r := public.add_manual_rate(k,p);
  if public.add_manual_rate(k,p)<>r or public.add_manual_rate(gen_random_uuid(),p)<>r then raise exception 'PF_TEST_manual_repeat'; end if;
  begin
    perform public.add_manual_rate(gen_random_uuid(),p||jsonb_build_object('date',today));
    raise exception 'PF_TEST_override' using errcode='PF013';
  exception when raise_exception then if sqlerrm<>'rate_conflict' then raise; end if;
  end;
  select value into strict v from jsonb_array_elements(public.read_pending_fx()) where value->>'name'='FX';
  if v->>'eur' is distinct from '45.00' or v#>>'{quote,id}' is distinct from r->>'id' then raise exception 'PF_TEST_preview'; end if;
  p := jsonb_build_object('items',jsonb_build_array(jsonb_build_object('id',v->>'id','version',1,'side','to','rate',r->>'id')));
  k := gen_random_uuid();
  begin
    perform public.complete_missing_fx(k,jsonb_set(p,'{items,0,version}','2'));
    raise exception 'PF_TEST_bad_version' using errcode='PF013';
  exception when raise_exception then if sqlerrm<>'stale_fx' then raise; end if;
  end;
  perform set_config('pf.fail_fx','yes',true);
  begin
    perform public.complete_missing_fx(k,p);
    raise exception 'PF_TEST_rollback_fx';
  exception when sqlstate 'PF013' then null;
  end;
  reset role;
  if exists(select from operation_requests where idempotency_key=k)
    or exists(select from transactions where id=(v->>'id')::uuid and version<>1) then raise exception 'PF_TEST_fx_atomicity'; end if;
  perform set_config('pf.fail_fx','no',true);
  set local role authenticated;
  if public.complete_missing_fx(k,p) <> '{"changed":1}'::jsonb then raise exception 'PF_TEST_complete'; end if;
  perform public.complete_missing_fx(k,p);
  perform public.add_manual_rate(gen_random_uuid(),jsonb_build_object('currency','USD','date',today-1,'value','0.7'));
  r := public.read_account_overview((opening->>'id')::uuid);
  if r#>>'{accounts,0,opening,eur}' is distinct from '45.00' or r#>>'{accounts,0,historical,value}' is distinct from '0.900000000000'
    then raise exception 'PF_TEST_frozen'; end if;
  reset role;
  if (select count(*) from audit_log where entity_id=(v->>'id')::uuid and action='update'
    and new_data->>'version'='2' and new_data->>'to_amount_eur'='45.00')<>1 then raise exception 'PF_TEST_fx_audit'; end if;
  set local role authenticated;
  r := public.add_manual_rate(gen_random_uuid(),'{"currency":"RUB","date":"2026-01-01","value":"0.01"}');
  perform public.complete_missing_fx(gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(
    jsonb_build_object('id',pg_temp.k(68),'side','to','version',1,'rate',r->>'id'))));
  if not exists(select from public.transactions where id=pg_temp.k(68) and from_amount_eur=1 and to_amount_eur=1
    and version=2 and fx_status='complete') then raise exception 'PF_TEST_partial'; end if;
  reset role;
  delete from pf_internal.fx_runs;
  insert into pf_internal.fx_runs default values returning id into job;
  perform public.claim_fx_run(job);
  if public.finish_fx_run(job,null,'http_429')<>'http_429' then raise exception 'PF_TEST_429'; end if;
  if (public.read_account_overview()->>'state')<>'http_429' then raise exception 'PF_TEST_failure_state'; end if;
  -- Exercise the selection boundary on a past day without mutating any applied rate.
  if (pf_internal.fx_rate('USD',today-3)).id is not null then raise exception 'PF_TEST_future_fx'; end if;
  if round(0.01 * (pf_internal.fx_rate('RUB',today)).rate_to_eur,2)<>0.00
    then raise exception 'PF_TEST_known_zero'; end if;
  -- 0.03 x 0.5 = 0.015 historically. Today each account gives 0.024 rounded to 0.02.
  insert into public.exchange_rates(currency_code,rate_date,rate_to_eur,source)
    values ('USD',today-3,0.5,'manual');
  set local role authenticated;
  p := jsonb_build_object('fields','{"currency_code":"USD","name":"Half","institution":null,"description":null,"type":"bank"}'::jsonb,
    'amount','0.03','date',today-3);
  known := (public.read_account_overview()->>'total')::numeric;
  for i in 1..2 loop
    r := public.create_account(gen_random_uuid(),p);
    if r#>>'{opening,eur}' is distinct from '0.02' then raise exception 'PF_TEST_half_cent'; end if;
  end loop;
  if (public.read_account_overview()->>'total')::numeric is distinct from known+0.04
    then raise exception 'PF_TEST_sum_rounded'; end if;
  reset role;
end $$;
