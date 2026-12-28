grant execute on function pg_temp.k(integer) to authenticated;
insert into transactions(user_id,type,to_account_id,to_amount,to_amount_eur,operation_date,fx_status,source,category_id,deleted_at)
select pg_temp.k(1),kind,pg_temp.k(18),amt,amt,d,'complete','manual',pg_temp.k(cat),removed
from (values ('opening',1240,date '2026-01-01',null,null::timestamptz),
 ('income',10,date '2026-01-02',30,null),('income',50,current_date+3,30,null),
 ('income',20,date '2026-01-01',30,now())) v(kind,amt,d,cat,removed);
insert into exchange_rates(currency_code,rate_date,rate_to_eur,source) values('USD','2026-01-02',0.905,'manual');
create function pg_temp.fail_adjustment() returns trigger language plpgsql as $$
begin
  if current_setting('pf.fail',true)=tg_table_name then
    raise exception 'rollback' using errcode='PF017';
  end if;
  return new;
end $$;
create trigger fail_adjustment_audit before insert on audit_log for each row execute function pg_temp.fail_adjustment();
create trigger fail_adjustment_result before update on operation_requests for each row execute function pg_temp.fail_adjustment();
do $$
declare
  who jsonb := jsonb_build_object('owner',pg_temp.k(1));
  p jsonb;
  patch jsonb;
  req jsonb;
  receipt jsonb;
  reason text;
  n integer;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  set local role authenticated;
  p:=who || jsonb_build_object('account',pg_temp.k(18),'type','adjustment','actual','1200',
    'date','2026-01-01','expected',read_accounts(pg_temp.k(18))#>'{0,snapshot}');
  for patch,reason in select * from (values
    ('{"actual":1}'::jsonb,'invalid_amount'),('{"actual":"1.001"}','invalid_amount'),
    ('{"actual":"-9999999999999999.99"}','invalid_difference'),('{"expected":{}}','stale_account'),
    ('{"date":"2025-12-31"}','before_opening'),(jsonb_build_object('date',current_date+3),'future_date'),
    (jsonb_build_object('account',pg_temp.k(20)),'stale_account'),(jsonb_build_object('owner',pg_temp.k(2)),'invalid_request'),
    ('{"category":null}','invalid_request')) v(a,b) loop
    begin
      perform preview_reconciliation(p||patch);
      raise exception 'PF_TEST_preview_accepted';
    exception when raise_exception then
      if sqlerrm<>reason then raise exception 'PF_TEST_preview_%',reason; end if;
    end;
  end loop;
  req:=p||jsonb_build_object('preview',preview_reconciliation(p));
  if req#>>'{preview,balance}' is distinct from '1240.00' or req#>>'{preview,difference}' is distinct from '-40.00'
    then raise exception 'PF_TEST_difference'; end if;
  foreach reason in array array['audit_log','operation_requests'] loop
    perform set_config('pf.fail',reason,true);
    begin
      perform create_transaction(pg_temp.k(934),req);
      raise exception 'PF_TEST_missing_failure';
    exception when sqlstate 'PF017' then null; end;
    perform set_config('pf.fail','',true);
    if preview_reconciliation(p)<>req->'preview' then raise exception 'PF_TEST_partial_adjustment'; end if;
  end loop;
  receipt:=create_transaction(pg_temp.k(930),req);
  begin
    perform create_transaction(pg_temp.k(930),req||'{"actual":"1199"}');
    raise exception 'PF_TEST_replay_changed';
  exception when raise_exception then if sqlerrm<>'payload_conflict' then raise; end if; end;
  if create_transaction(pg_temp.k(930),req)<>receipt or resolve_transaction(pg_temp.k(930),who)<>receipt
    or read_accounts(pg_temp.k(18))#>>'{0,balance}' is distinct from '1210.00'
    or not exists(select from transactions where id=(receipt->>'id')::uuid and type='adjustment'
      and from_amount=40 and from_amount_eur=40 and to_account_id is null and category_id is null and operation_date='2026-01-01')
    then raise exception 'PF_TEST_adjustment'; end if;
  begin
    perform create_transaction(pg_temp.k(931),req);
    raise exception 'PF_TEST_stale_accepted';
  exception when raise_exception then if sqlerrm<>'stale_preview' then raise; end if; end;
  select count(*) into n from transactions;
  req:=p||jsonb_build_object('preview',preview_reconciliation(p));
  receipt:=create_transaction(pg_temp.k(931),req);
  if receipt->>'manual_transaction' is distinct from 'unchanged' or receipt->>'id' is not null
    or resolve_transaction(pg_temp.k(931),who)<>receipt or (select count(*) from transactions)<>n
    then raise exception 'PF_TEST_zero'; end if;
  p:=p||jsonb_build_object('account',pg_temp.k(17),'actual','-1','expected',read_accounts(pg_temp.k(17))#>'{0,snapshot}');
  receipt:=create_transaction(pg_temp.k(932),p||jsonb_build_object('preview',preview_reconciliation(p)));
  if not exists(select from transactions where id=(receipt->>'id')::uuid and from_amount=1 and fx_status='missing'
    and from_amount_eur is null) then raise exception 'PF_TEST_missing'; end if;
  p:=p||'{"date":"2026-01-02","actual":"0"}';
  receipt:=create_transaction(pg_temp.k(933),p||jsonb_build_object('preview',preview_reconciliation(p)));
  if not exists(select from transactions where id=(receipt->>'id')::uuid and to_amount=1 and to_amount_eur=.91
    and to_fx_rate_id is not null and from_account_id is null) then raise exception 'PF_TEST_valuation'; end if;
  -- Offsetting changes still invalidate the preview even though the balance is the same.
  req:=p||jsonb_build_object('preview',preview_reconciliation(p));
  p:=p||'{"actual":"1"}';
  perform create_transaction(pg_temp.k(935),p||jsonb_build_object('preview',preview_reconciliation(p)));
  p:=p||'{"actual":"0"}';
  perform create_transaction(pg_temp.k(936),p||jsonb_build_object('preview',preview_reconciliation(p)));
  begin
    perform create_transaction(pg_temp.k(937),req);
    raise exception 'PF_TEST_offsets_accepted';
  exception when raise_exception then if sqlerrm<>'stale_preview' then raise; end if; end;
  reset role;
  if exists(select from operation_requests where idempotency_key in (pg_temp.k(934),pg_temp.k(937)))
    then raise exception 'PF_TEST_request_rollback'; end if;
  if (select count(*) from audit_log a join operation_requests r on r.id=a.request_id
    where r.idempotency_key=pg_temp.k(930) and new_data->>'balance'='1240.00' and new_data->>'actual'='1200')<>1
    or exists(select from audit_log a join operation_requests r on r.id=a.request_id where r.idempotency_key=pg_temp.k(931))
    or exists(select from operation_requests where completed_at is null and idempotency_key<>pg_temp.k(93))
    then raise exception 'PF_TEST_adjustment_audit'; end if;
end $$;

-- VER-017-02. Keep both ordinary flows nonzero so a missing side cannot pass.
create function pg_temp.flow_totals(account uuid) returns numeric[]
language sql stable security invoker as $$
  select array[count(*) filter (where type='income'),sum(to_amount) filter (where type='income'),
               count(*) filter (where type='expense'),sum(from_amount) filter (where type='expense')]
  from public.transactions
  where user_id=auth.uid() and account in (from_account_id,to_account_id)
    and operation_date='2026-01-03' and deleted_at is null
$$;
grant execute on function pg_temp.flow_totals(uuid) to authenticated;
insert into accounts(id,user_id,name,type,currency_code) values(pg_temp.k(949),pg_temp.k(1),'Test','cash','RUB');
do $$
declare
  eur uuid := pg_temp.k(19);
  rub uuid := pg_temp.k(949);
  base jsonb := jsonb_build_object('owner',pg_temp.k(1),'account',eur,'date','2026-01-03');
  p jsonb;
  saved jsonb;
  quote jsonb;
  fill jsonb;
  adjustment_id uuid;
  original numeric[];
  target text;
begin
  -- The authenticated claims from the preceding block are transaction-local.
  set local role authenticated;
  p:=base||'{"currency":"EUR","version":1,"description":null}';
  perform create_transaction(pg_temp.k(940),p||jsonb_build_object('type','income','category',pg_temp.k(30),'amount','25'));
  perform create_transaction(pg_temp.k(941),p||jsonb_build_object('type','expense','category',pg_temp.k(31),'amount','9'));
  original:=pg_temp.flow_totals(eur);
  if original is distinct from array[1,25,1,9]::numeric[] or read_accounts(eur)#>>'{0,balance}' is distinct from '16.00'
    then raise exception 'PF_TEST_flow_baseline'; end if;
  foreach target in array array['21.25','13.00'] loop
    p:=base||jsonb_build_object('type','adjustment','actual',target,'expected',read_accounts(eur)#>'{0,snapshot}');
    saved:=create_transaction(gen_random_uuid(),p||jsonb_build_object('preview',preview_reconciliation(p)));
    if saved#>>'{preview,difference}' is distinct from (case when target='21.25' then '5.25' else '-8.25' end)
      or read_accounts(eur)#>>'{0,balance}' is distinct from target
      or pg_temp.flow_totals(eur) is distinct from original
      then raise exception 'PF_TEST_adjustment_flow_totals'; end if;
  end loop;

  p:=base||jsonb_build_object('account',rub,'type','adjustment','expected',read_accounts(rub)#>'{0,snapshot}','actual','123.45');
  saved:=create_transaction(pg_temp.k(942),p||jsonb_build_object('preview',preview_reconciliation(p)));
  adjustment_id:=(saved->>'id')::uuid;
  if saved->>'currency' is distinct from 'RUB' or read_accounts(rub)#>>'{0,balance}' is distinct from '123.45'
    or not exists(select from transactions where id=adjustment_id and type='adjustment' and to_account_id=rub
      and to_amount=123.45 and from_account_id is null and fx_status='missing' and to_amount_eur is null
      and to_fx_rate_id is null and version=1)
    then raise exception 'PF_TEST_rub_adjustment_missing'; end if;
  quote:=add_manual_rate(pg_temp.k(943),'{"currency":"RUB","date":"2026-01-03","value":"0.01"}');
  if not exists(select from jsonb_array_elements(read_pending_fx()) item where item->>'id'=adjustment_id::text
    and item->>'side'='to' and item->>'currency'='RUB' and item->>'eur'='1.23' and item#>>'{quote,id}'=quote->>'id')
    then raise exception 'PF_TEST_rub_pending'; end if;
  fill:=jsonb_build_object('items',jsonb_build_array(jsonb_build_object('id',adjustment_id,'side','to',
    'version',1,'rate',quote->>'id')));
  if complete_missing_fx(pg_temp.k(944),fill) is distinct from '{"changed":1}'::jsonb
    then raise exception 'PF_TEST_rub_fill'; end if;
  if complete_missing_fx(pg_temp.k(944),fill) is distinct from '{"changed":1}'::jsonb
    or read_accounts(rub)#>>'{0,balance}' is distinct from '123.45'
    or exists(select from jsonb_array_elements(read_pending_fx()) item where item->>'id'=adjustment_id::text)
    or not exists(select from transactions where id=adjustment_id and type='adjustment' and to_account_id=rub
      and operation_date='2026-01-03' and to_amount=123.45 and fx_status='complete' and to_amount_eur=1.23
      and to_fx_rate_id=(quote->>'id')::uuid and version=2)
    then raise exception 'PF_TEST_rub_completed'; end if;
  reset role;
  if (select count(*) from audit_log where entity_id=adjustment_id)<>2
    or not exists(select from audit_log a join operation_requests r on r.id=a.request_id
      where a.entity_id=adjustment_id and r.idempotency_key=pg_temp.k(944) and a.action='update'
        and a.old_data->>'fx_status'='missing' and a.new_data->>'fx_status'='complete')
    then raise exception 'PF_TEST_rub_fill_audit'; end if;
end $$;
