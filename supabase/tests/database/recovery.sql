-- Only in the isolated fixture transaction. Compare full records, including IDs and versions.
create function pg_temp.ledger() returns jsonb language sql as $$
  select jsonb_build_array(
    (select jsonb_agg(a order by id) from accounts a),
    (select jsonb_agg(c order by id) from categories c),
    (select jsonb_agg(q order by id) from exchange_rates q),
    (select jsonb_agg(t order by id) from transactions t),
    (select jsonb_agg(l order by id) from audit_log l),
    (select jsonb_agg(r order by id) from operation_requests r))
$$;
create function pg_temp.interrupt_020() returns trigger language plpgsql as $$
begin
  if current_setting('pf.fail',true)=tg_table_name then raise exception 'test' using errcode='PF020'; end if;
  return new;
end $$;
create trigger fail_result before update on operation_requests for each row execute function pg_temp.interrupt_020();
create trigger fail_audit before insert on audit_log for each row execute function pg_temp.interrupt_020();
grant execute on function pg_temp.k(integer) to authenticated;

do $$
declare
  who jsonb := jsonb_build_object('owner',pg_temp.k(1));
  acct jsonb := who || '{"family":"account"}';
  cat jsonb := who || '{"family":"category"}';
  fx jsonb := who || '{"family":"fx"}';
  creation jsonb := '{"fields":{"name":"Recovery","currency_code":"EUR","type":"bank","institution":null,"description":null},"amount":"100","date":"2026-01-01"}';
  node jsonb := '{"name":" Recovery ","type":"expense","parent_id":null}';
  quote jsonb := '{"date":"2026-02-11","currency":"RUB","value":"0.02"}';
  expense jsonb := who || jsonb_build_object('type','expense','category',pg_temp.k(31),'version',1,
    'amount','12.50','date','2026-02-12','description',null,'currency','EUR','account',pg_temp.k(18));
  initial jsonb;
  saved jsonb;
  before_data jsonb;
  failure text;
  i integer;
  a uuid;
  b uuid;
  t uuid;
  f uuid;
  c uuid;
  tr jsonb;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  before_data:=pg_temp.ledger();
  foreach failure in array array['audit_log','operation_requests'] loop
    perform set_config('pf.fail',failure,true);
    for i in 1..4 loop
      begin
        case i
          when 1 then perform public.create_account(pg_temp.k(2001),creation);
          when 2 then perform public.create_category(pg_temp.k(2001),node);
          when 3 then perform public.add_manual_rate(pg_temp.k(2001),quote);
          when 4 then perform public.create_transaction(pg_temp.k(2001),expense);
        end case;
        raise exception 'PF_TEST_missing_failure_%',i;
      exception when sqlstate 'PF020' then null;
      end;
      if pg_temp.ledger() is distinct from before_data then raise exception 'PF_TEST_020_rollback'; end if;
    end loop;
  end loop;
  perform set_config('pf.fail','',true);
  set local role authenticated;
  initial:=public.create_account(pg_temp.k(2001),creation);
  a:=(initial->>'id')::uuid;
  b:=(public.create_account(pg_temp.k(2002),creation||'{"amount":"50"}')->>'id')::uuid;
  c:=(public.create_category(pg_temp.k(2003),node)->>'id')::uuid;
  if public.create_category(pg_temp.k(2003),node||'{"name":"Recovery"}') is distinct from jsonb_build_object('id',c,'version',1)
    then raise exception 'PF_TEST_category_normalization'; end if;
  perform public.update_category(pg_temp.k(2004),jsonb_build_object('id',c,'version',1,'name','Recovery','parent_id',null));
  saved:=public.add_manual_rate(pg_temp.k(2005),quote);
  if public.add_manual_rate(pg_temp.k(2006),quote) is distinct from saved then raise exception 'PF_TEST_020_rate'; end if;
  tr:=who || jsonb_build_object('type','transfer','date','2026-02-11','description',null,
    'account',a,'toAccount',b,'amount','20','toAmount','20','expected',initial->'snapshot','toExpected',initial->'snapshot',
    'fee',jsonb_build_object('account',a,'category',c,'version',2,'amount','1'));
  saved:=public.create_transaction(pg_temp.k(2007),tr);
  t:=(saved->>'id')::uuid;
  f:=(saved#>>'{fee,id}')::uuid;
  if t is null or f is null or f=t or public.read_accounts(a)#>>'{0,balance}' is distinct from '79.00'
    or public.read_accounts(b)#>>'{0,balance}' is distinct from '70.00'
    then raise exception 'PF_TEST_020_money'; end if;
  reset role;
  if (select count(*) from operation_requests)<>9 or (select count(*) from audit_log)<>10
    or exists(select from operation_requests where id not in (pg_temp.k(90),pg_temp.k(91)) and (completed_at is null or request_family is null))
    or (select count(*) from audit_log l join operation_requests r on r.id=l.request_id
      join transactions x on x.id=l.entity_id where x.id in (t,f) and x.version=1
      and r.idempotency_key=pg_temp.k(2007) and l.action='create' and l.old_data is null
      and l.new_data=pf_internal.fx_snapshot(x))<>2
    or not exists(select from transactions where id=f and parent_transaction_id=t and from_amount=1)
    or not exists(select from audit_log l join categories x on x.id=l.entity_id where x.id=c and x.version=2
      and l.action='update' and l.new_data=to_jsonb(x) and l.old_data=to_jsonb(x)||'{"version":1}'::jsonb)
    or exists(select from audit_log l join operation_requests r on r.id=l.request_id where r.idempotency_key=pg_temp.k(2006))
    then raise exception 'PF_TEST_020_audit'; end if;
  insert into operation_requests(user_id,idempotency_key,payload_hash,result,completed_at)
    values(pg_temp.k(1),pg_temp.k(2010),'legacy','{"id":"ambiguous"}',now());
  insert into operation_requests(user_id,idempotency_key,payload_hash,request_family)
    values(pg_temp.k(1),pg_temp.k(2011),'incomplete','account');
  before_data:=pg_temp.ledger();
  set local role authenticated;
  if public.create_account(pg_temp.k(2001),creation) is distinct from initial
    or public.create_transaction(pg_temp.k(2007),tr) is distinct from saved
    or public.resolve_transaction(pg_temp.k(2007),who) is distinct from saved
    or public.resolve_command(pg_temp.k(2001),acct) is distinct from '{"family":"account","state":"saved"}'::jsonb
    or public.resolve_command(pg_temp.k(2003),cat) is distinct from '{"family":"category","state":"saved"}'::jsonb
    or public.resolve_command(pg_temp.k(2005),fx) is distinct from '{"family":"fx","state":"saved"}'::jsonb
    or public.resolve_command(pg_temp.k(2006),fx) is distinct from '{"family":"fx","state":"unchanged"}'::jsonb
    then raise exception 'PF_TEST_020_replay'; end if;
  for i in 1..13 loop
    begin
      case i
        when 1 then perform public.resolve_command(pg_temp.k(2001),fx);
        when 2 then perform public.resolve_command(pg_temp.k(2007),acct);
        when 3 then perform public.resolve_transaction(pg_temp.k(2003),who);
        when 4 then perform public.add_manual_rate(pg_temp.k(2001),quote);
        when 5 then perform public.create_account(pg_temp.k(2001),creation||'{"amount":"100.00"}');
        when 6 then perform public.resolve_command(pg_temp.k(2010),acct);
        when 7 then perform public.resolve_command(pg_temp.k(2011),acct);
        when 8 then perform public.resolve_command(pg_temp.k(2012),acct||jsonb_build_object('owner',pg_temp.k(2)));
        when 9 then perform public.resolve_command(pg_temp.k(2012),acct||'{"extra":true}');
        when 10 then perform public.resolve_command(pg_temp.k(2012),who||'{"family":"manual"}');
        when 11 then perform public.resolve_command(null,acct);
        when 12 then perform public.resolve_command('7017fe07-f777-45af-82a4-4f281feaa871',cat);
        when 13 then perform public.resolve_command(pg_temp.k(2012),null);
      end case;
      raise exception 'PF_TEST_020_negative_%',i;
    exception when raise_exception then
      if sqlerrm<>(case when i<=5 then 'payload_conflict' when i=6 then 'legacy_unresolved'
        when i=7 then 'incomplete_request' else 'invalid_request' end) then raise; end if;
    end;
  end loop;
  reset role;
  if pg_temp.ledger() is distinct from before_data then raise exception 'PF_TEST_020_replay_effect'; end if;
  for i in 1..3 loop
    saved:=(array[acct,cat,fx])[i];
    if public.resolve_command(pg_temp.k(2020+i),saved)->>'state' is distinct from 'not_saved'
      or public.resolve_command(pg_temp.k(2020+i),saved)->>'state' is distinct from 'not_saved'
      then raise exception 'PF_TEST_020_tombstone'; end if;
    begin
      case i
        when 1 then perform public.create_account(pg_temp.k(2021),creation);
        when 2 then perform public.create_category(pg_temp.k(2022),node);
        when 3 then perform public.add_manual_rate(pg_temp.k(2023),quote);
      end case;
      raise exception 'PF_TEST_020_late';
    exception when raise_exception then if sqlerrm<>'payload_conflict' then raise; end if; end;
  end loop;
  if (select count(*) from operation_requests)<>14 or pg_temp.ledger()-5 is distinct from before_data-5 then
    raise exception 'PF_TEST_020_partial'; end if;

  -- Resolve before delivery, then deliberately submit the same expense under a fresh key.
  a:=(public.create_account(pg_temp.k(2030),creation)->>'id')::uuid;
  expense:=expense||jsonb_build_object('account',a);
  if public.resolve_transaction(pg_temp.k(2031),who)->>'manual_transaction' is distinct from 'not_saved'
    then raise exception 'PF_TEST_020_manual_marker'; end if;
  begin
    perform public.create_transaction(pg_temp.k(2031),expense);
    raise exception 'PF_TEST_020_late_expense';
  exception when raise_exception then if sqlerrm<>'payload_conflict' then raise; end if; end;
  if public.read_accounts(a)#>>'{0,balance}' is distinct from '100.00' then raise exception 'PF_TEST_020_before'; end if;
  saved:=public.create_transaction(pg_temp.k(2032),expense);
  t:=(saved->>'id')::uuid;
  before_data:=pg_temp.ledger();
  if public.resolve_transaction(pg_temp.k(2032),who) is distinct from saved
    or public.create_transaction(pg_temp.k(2032),expense) is distinct from saved
    or public.read_accounts(a)#>>'{0,balance}' is distinct from '87.50'
    then raise exception 'PF_TEST_020_after'; end if;
  if pg_temp.ledger() is distinct from before_data or (select count(*) from operation_requests)<>17
    or (select count(*) from audit_log)<>13
    or not exists(select from operation_requests r join audit_log l on l.request_id=r.id
      join transactions x on x.id=l.entity_id where x.id=t and x.version=1 and x.from_account_id=a
      and x.from_amount=12.50 and x.from_amount_eur=12.50 and l.new_data=pf_internal.fx_snapshot(x)
      and r.idempotency_key=pg_temp.k(2032) and r.result=saved and r.completed_at is not null)
    then raise exception 'PF_TEST_020_expense_snapshot'; end if;

  perform public.add_manual_rate(pg_temp.k(2033),'{"currency":"USD","date":"2026-03-01","value":"0.90"}');
  b:=(public.create_account(pg_temp.k(2034),jsonb_set(creation,'{fields,currency_code}','"USD"')||
    '{"date":"2026-03-01"}')->>'id')::uuid;
  perform public.add_manual_rate(pg_temp.k(2035),'{"currency":"USD","date":"2026-03-02","value":"0.80"}');
  saved:=public.read_account_overview(b);
  if saved#>>'{accounts,0,opening,eur}' is distinct from '90.00'
    or saved#>>'{accounts,0,historical,value}' is distinct from '0.900000000000'
    or (select count(*) from operation_requests)<>20 or (select count(*) from audit_log)<>17
    or not exists(select from transactions x join audit_log l on l.entity_id=x.id
      where x.to_account_id=b and x.version=1 and x.to_amount=100 and x.to_amount_eur=90
      and l.new_data=pf_internal.fx_snapshot(x))
    then raise exception 'PF_TEST_020_historical'; end if;
end $$;
