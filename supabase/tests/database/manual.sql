grant execute on function pg_temp.k(integer) to authenticated;
create function pg_temp.reject_manual() returns trigger language plpgsql as $$
begin
  if new.new_data->>'description'='Rollback' then raise exception 'test' using errcode='PF015'; end if;
  return new;
end $$;
create trigger reject_manual before insert on audit_log for each row execute function pg_temp.reject_manual();

do $$
declare
  d date := (statement_timestamp() at time zone 'Europe/Nicosia')::date;
  who jsonb := jsonb_build_object('owner',pg_temp.k(1));
  p jsonb := who || jsonb_build_object('account',pg_temp.k(18),'currency','EUR','category',pg_temp.k(31),
    'version',1,'type','expense','amount','25.51','date',d,'description','Тест');
  usd jsonb := p || jsonb_build_object('account',pg_temp.k(17),'currency','USD','amount','0.01');
  saved jsonb;
  patch jsonb;
  future jsonb;
  n integer;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  set local role authenticated;
  saved := public.create_transaction(pg_temp.k(600),p);
  if saved->>'eur' is distinct from '25.51' or public.create_transaction(pg_temp.k(600),p)<>saved
    or public.resolve_transaction(pg_temp.k(600),who)<>saved
    or public.read_accounts(pg_temp.k(18))#>>'{0,balance}' is distinct from '-25.51'
    then raise exception 'PF_TEST_manual_replay'; end if;
  begin
    perform public.create_transaction(pg_temp.k(600),p||'{"amount":"2"}');
    raise exception 'PF_TEST_conflict';
  exception when raise_exception then if sqlerrm<>'payload_conflict' then raise; end if;
  end;
  if public.resolve_transaction(pg_temp.k(601),who)->>'manual_transaction' is distinct from 'not_saved'
    then raise exception 'PF_TEST_missing_request'; end if;
  begin
    perform public.create_transaction(pg_temp.k(601),p);
    raise exception 'PF_TEST_late';
  exception when raise_exception then if sqlerrm<>'payload_conflict' then raise; end if;
  end;
  begin
    perform public.resolve_transaction(pg_temp.k(600),jsonb_build_object('owner',pg_temp.k(2)));
    raise exception 'PF_TEST_owner_recovery';
  exception when raise_exception then if sqlerrm<>'invalid_request' then raise; end if;
  end;
  foreach patch in array array['{"amount":1}'::jsonb,'{"amount":"0"}','{"amount":"-1"}','{"amount":"1.001"}',
    '{"amount":"1e2"}','{"amount":"99999999999999999"}','{"type":"transfer"}','{"version":2}','{"date":"2026-02-30"}',
    '{"currency":"USD"}','{"category":null}','{"account":null}','{"eur":"1"}',
    jsonb_build_object('description',repeat('а',501)),jsonb_build_object('account',pg_temp.k(20)),
    jsonb_build_object('account',pg_temp.k(14)),jsonb_build_object('category',pg_temp.k(32)),
    jsonb_build_object('category',pg_temp.k(30)),jsonb_build_object('account',pg_temp.k(10),'date','2026-01-09')] loop
    begin
      perform public.create_transaction(gen_random_uuid(),p||patch);
      raise exception 'PF_TEST_manual_validation' using errcode='PF016';
    exception when raise_exception or datetime_field_overflow then null;
    end;
  end loop;
  perform public.create_transaction(gen_random_uuid(),p||jsonb_build_object('account',pg_temp.k(10),
    'date','2026-01-10','description',repeat('я',500)));
  perform public.create_transaction(gen_random_uuid(),p||jsonb_build_object('date','2000-01-01',
    'amount','0.01','type','income','category',pg_temp.k(30)));
  perform public.create_transaction(gen_random_uuid(),p||jsonb_build_object('date',d+1,
    'amount','30','type','income','category',pg_temp.k(30)));
  if public.read_accounts(pg_temp.k(18))#>>'{0,balance}' is distinct from '-25.50'
    then raise exception 'PF_TEST_future_balance'; end if;
  begin
    perform public.create_transaction(pg_temp.k(602),usd||'{"description":"Rollback"}');
    raise exception 'PF_TEST_manual_rollback';
  exception when sqlstate 'PF015' then null;
  end;
  if public.read_accounts(pg_temp.k(17))#>>'{0,balance}' is distinct from '0.00'
    then raise exception 'PF_TEST_manual_balance_rollback'; end if;
  saved := public.create_transaction(pg_temp.k(603),usd);
  if saved->'eur' is distinct from 'null'::jsonb then raise exception 'PF_TEST_manual_missing'; end if;
  perform public.add_manual_rate(gen_random_uuid(),jsonb_build_object('currency','USD','date',d-1,'value','0.5'));
  future := public.create_transaction(gen_random_uuid(),usd||jsonb_build_object('date',d+1));
  perform public.add_manual_rate(gen_random_uuid(),jsonb_build_object('currency','USD','date',d,'value','0.1'));
  if future->>'eur' is distinct from '0.01'
    or not exists(select from transactions where id=(future->>'id')::uuid and from_amount_eur=0.01)
    or not exists(select from transactions where id=(saved->>'id')::uuid and fx_status='missing' and from_amount_eur is null)
    then raise exception 'PF_TEST_manual_fx'; end if;
  reset role;
  select count(*) into n from audit_log l join operation_requests q on q.id=l.request_id
    where q.idempotency_key=pg_temp.k(600) and l.new_data->>'description'='Тест'
      and jsonb_typeof(l.new_data->'from_amount')='string';
  if n<>1 or exists(select from operation_requests where idempotency_key=pg_temp.k(602))
    then raise exception 'PF_TEST_manual_audit'; end if;

  -- Advance only the clock expression in the actual balance query, in this rolled-back fixture.
  execute replace(pg_get_functiondef('pf_internal.accounts_at(uuid,date)'::regprocedure),
    'statement_timestamp()', '(statement_timestamp() + interval ''1 day'')');
  if public.read_accounts(pg_temp.k(18))#>>'{0,balance}' is distinct from '4.50'
    then raise exception 'PF_TEST_next_day'; end if;
end $$;
