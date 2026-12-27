grant execute on function pg_temp.k(integer) to authenticated;
create function pg_temp.fail_fee() returns trigger language plpgsql as $$
begin
  if current_setting('pf.fail',true)=coalesce(tg_argv[0],tg_table_name) then
    raise exception 'rollback' using errcode='PF016';
  end if;
  return new;
end $$;
create constraint trigger fail_commit after insert on transactions deferrable initially deferred
  for each row when (new.parent_transaction_id is not null) execute function pg_temp.fail_fee('commit');
create trigger fail_insert before insert on transactions for each row
  when (new.parent_transaction_id is not null) execute function pg_temp.fail_fee();
create trigger fail_audit before insert on audit_log for each row
  when (new.new_data->>'parent_transaction_id' is not null) execute function pg_temp.fail_fee();
create trigger fail_result before update on operation_requests for each row execute function pg_temp.fail_fee();

do $$
declare
  d date := (statement_timestamp() at time zone 'Europe/Nicosia')::date;
  who jsonb := jsonb_build_object('owner',pg_temp.k(1));
  fee jsonb := jsonb_build_object('account',pg_temp.k(17),'category',pg_temp.k(31),'version',1,'amount','3');
  p jsonb;
  patch jsonb;
  reason text;
  receipt jsonb;
  transfer_id uuid;
  fee_id uuid;
  stage text;
  n integer;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  set local role authenticated;
  p:=who || jsonb_build_object('account',pg_temp.k(18),'toAccount',pg_temp.k(17),'type','transfer',
    'expected',read_accounts(pg_temp.k(18))#>'{0,snapshot}','toExpected',read_accounts(pg_temp.k(17))#>'{0,snapshot}',
    'amount','1000','toAmount','1080','date',d,'description',null,'fee',fee);
  for patch,reason in select * from (values
    ('{"amount":1}'::jsonb,'invalid_amount'),('{"toAmount":"0"}','invalid_amount'),
    ('{"toAmount":"1.001"}','invalid_amount'),('{"amount":"-1"}','invalid_amount'),
    ('{"expected":{}}','stale_account'),('{"toExpected":null}','stale_account'),
    ('{"fee":{}}','invalid_request'),('{"parent_transaction_id":null}','invalid_request'),
    ('{"toEur":"1"}','invalid_request'),(jsonb_build_object('toAccount',pg_temp.k(18)),'stale_account'),
    (jsonb_build_object('account',pg_temp.k(20)),'stale_account'),
    (jsonb_build_object('owner',pg_temp.k(2)),'invalid_request'),
    (jsonb_build_object('fee',fee||'{"version":2}'),'stale_category'),
    (jsonb_build_object('fee',fee||'{"amount":"0"}'),'invalid_amount'),
    (jsonb_build_object('fee',fee||jsonb_build_object('account',pg_temp.k(11))),'invalid_fee_account'),
    (jsonb_build_object('fee',fee||jsonb_build_object('category',pg_temp.k(32))),'stale_category'),
    (jsonb_build_object('fee',fee||jsonb_build_object('category',pg_temp.k(30))),'stale_category'),
    (jsonb_build_object('toAccount',pg_temp.k(10),'toExpected',read_accounts(pg_temp.k(10))#>'{0,snapshot}',
      'date','2026-01-09','toAmount','1000','fee',null),'before_opening'),
    (jsonb_build_object('toAccount',pg_temp.k(19),'toExpected',read_accounts(pg_temp.k(19))#>'{0,snapshot}','fee',null),'invalid_amount')
  ) cases(changes,expected)
  loop
    begin
      perform create_transaction(gen_random_uuid(),p||patch);
      raise exception 'PF_TEST_transfer_validation' using errcode='PF017';
    exception when sqlstate 'P0001' then
      if sqlerrm<>reason then raise; end if;
    end;
  end loop;
  select count(*) into n from transactions;
  foreach stage in array array['transactions','audit_log','operation_requests','commit'] loop
    perform set_config('pf.fail',stage,true);
    begin
      perform create_transaction(pg_temp.k(701),p);
      set constraints fail_commit immediate;
      raise exception 'PF_TEST_no_failure';
    exception when sqlstate 'PF016' then null;
    end;
    if (select count(*) from transactions)<>n then raise exception 'PF_TEST_partial_transfer'; end if;
  end loop;
  perform set_config('pf.fail','',true);
  reset role;
  if exists(select from operation_requests where idempotency_key=pg_temp.k(701))
    or exists(select from audit_log where entity_type='transactions') then raise exception 'PF_TEST_partial_request'; end if;
  set local role authenticated;
  receipt:=create_transaction(pg_temp.k(701),p);
  transfer_id:=(receipt->>'id')::uuid;
  fee_id:=(receipt#>>'{fee,id}')::uuid;
  if create_transaction(pg_temp.k(701),p)<>receipt or resolve_transaction(pg_temp.k(701),who)<>receipt
    or receipt->>'toAmount' is distinct from '1080.00' or receipt#>>'{fee,amount}' is distinct from '3.00'
    or read_accounts(pg_temp.k(18))#>>'{0,balance}' is distinct from '-1000.00'
    or read_accounts(pg_temp.k(17))#>>'{0,balance}' is distinct from '1077.00'
    or not exists(select from transactions where id=transfer_id and type='transfer' and fx_status='partial')
    or not exists(select from transactions where id=fee_id and parent_transaction_id=transfer_id and fx_status='missing')
    then raise exception 'PF_TEST_transfer_receipt'; end if;
  begin
    perform create_transaction(pg_temp.k(701),p||'{"fee":null}');
    raise exception 'PF_TEST_transfer_conflict' using errcode='PF017';
  exception when sqlstate 'P0001' then
    if sqlerrm<>'payload_conflict' then raise; end if;
  end;
  perform add_manual_rate(gen_random_uuid(),jsonb_build_object('currency','USD','date',d,'value','0.5'));
  receipt:=create_transaction(pg_temp.k(702),p||jsonb_build_object('date',d+1,'toAmount','1.01',
    'fee',fee||jsonb_build_object('account',pg_temp.k(18),'amount','2')));
  if receipt->>'toEur' is distinct from '0.51' or receipt#>>'{fee,eur}' is distinct from '2.00'
    or read_accounts(pg_temp.k(18))#>>'{0,balance}' is distinct from '-1000.00'
    or not exists(select from transactions where id=transfer_id and fx_status='partial')
    then raise exception 'PF_TEST_transfer_future'; end if;
  receipt:=create_transaction(pg_temp.k(703),p||jsonb_build_object('fee',null,'toAccount',pg_temp.k(19),
    'toExpected',read_accounts(pg_temp.k(19))#>'{0,snapshot}','amount','9007199254740993.01','toAmount','9007199254740993.01'));
  if receipt->'fee' is distinct from 'null'::jsonb or receipt->>'amount' is distinct from '9007199254740993.01'
    or read_accounts(pg_temp.k(19))#>>'{0,balance}' is distinct from '9007199254740993.01'
    then raise exception 'PF_TEST_large_transfer'; end if;
  receipt:=create_transaction(pg_temp.k(704),p||jsonb_build_object('account',pg_temp.k(17),
    'expected',read_accounts(pg_temp.k(17))#>'{0,snapshot}','toAccount',pg_temp.k(13),
    'toExpected',read_accounts(pg_temp.k(13))#>'{0,snapshot}','date',d-2));
  if receipt->>'eur' is not null or receipt->>'toEur' is not null
    or not exists(select from transactions where id=(receipt->>'id')::uuid and fx_status='missing')
    then raise exception 'PF_TEST_both_missing'; end if;
  perform add_manual_rate(gen_random_uuid(),jsonb_build_object('currency','USD','date',d-2,'value','0.9'));
  perform add_manual_rate(gen_random_uuid(),jsonb_build_object('currency','RUB','date',d-2,'value','0.01'));
  perform complete_missing_fx(gen_random_uuid(),jsonb_build_object('items',(
    select jsonb_agg(jsonb_build_object('id',part.id,'side',part.side,'version',1,'rate',r.id))
      from (values (receipt->>'id','from','USD'),(receipt->>'id','to','RUB'),
        (receipt#>>'{fee,id}','from','USD')) part(id,side,code) join exchange_rates r
        on r.currency_code=part.code and r.rate_date=d-2 and r.source='manual')));
  if not exists(select from transactions where id=(receipt->>'id')::uuid and version=2
    and from_amount_eur=900 and to_amount_eur=10.80 and fx_status='complete')
    or not exists(select from transactions where id=(receipt#>>'{fee,id}')::uuid and version=2 and from_amount_eur=2.70)
    then raise exception 'PF_TEST_both_filled'; end if;
  perform add_manual_rate(gen_random_uuid(),jsonb_build_object('currency','USD','date',d-1,'value','1000'));
  begin
    perform create_transaction(pg_temp.k(705),p||jsonb_build_object('date',d-1,'toAmount','9999999999999999.99'));
    raise exception 'PF_TEST_transfer_overflow';
  exception when numeric_value_out_of_range then null;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(2),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  if exists(select from transactions where parent_transaction_id=transfer_id or id=transfer_id)
    then raise exception 'PF_TEST_foreign_link'; end if;
  begin
    perform resolve_transaction(pg_temp.k(701),who);
    raise exception 'PF_TEST_foreign_receipt';
  exception when insufficient_privilege then
    if sqlerrm<>'session_required' then raise; end if;
  end;
  reset role;
  if exists(select from operation_requests where idempotency_key=pg_temp.k(705))
    then raise exception 'PF_TEST_overflow_request'; end if;
  for n in 701..704 loop
    select result into strict receipt from operation_requests where user_id=pg_temp.k(1)
      and idempotency_key=pg_temp.k(n) and completed_at is not null;
    transfer_id:=(receipt->>'id')::uuid;
    fee_id:=(receipt#>>'{fee,id}')::uuid;
    if (fee_id is null)<>(n=703) or not exists(select from transactions where id=transfer_id and type='transfer')
      or (select count(*) from transactions where parent_transaction_id=transfer_id)<>(case when n=703 then 0 else 1 end)
      or (fee_id is not null and not exists(select from transactions where id=fee_id and parent_transaction_id=transfer_id))
      or (select count(distinct l.entity_id) from audit_log l join operation_requests q on q.id=l.request_id
          join transactions t on t.id=l.entity_id where q.idempotency_key=pg_temp.k(n)
          and l.action='create' and l.entity_type='transactions' and l.entity_id in (transfer_id,fee_id)
          and l.new_data->>'id'=t.id::text and jsonb_typeof(l.new_data->'from_amount')='string')
          <>(case when n=703 then 1 else 2 end)
      then raise exception 'PF_TEST_transfer_audit_%',n; end if;
  end loop;
  set constraints all immediate;
end $$;

-- Privileged fixtures exercise relationship constraints without shipping lifecycle RPCs.
create function pg_temp.link_fee(child int, parent int, account int default 10) returns void language sql as $$
  insert into transactions(id,user_id,type,from_account_id,from_amount,from_amount_eur,category_id,
    operation_date,fx_status,source,parent_transaction_id)
  values(pg_temp.k(child),pg_temp.k(1),'expense',pg_temp.k(account),1,1,pg_temp.k(31),
    '2026-01-10','complete','manual',pg_temp.k(parent))
$$;
do $$
declare
  parent int;
  violated text;
begin
  foreach parent in array array[888,62,52,54,710] loop
    begin
      perform pg_temp.link_fee(710,parent);
      raise exception 'PF_TEST_invalid_parent';
    exception when foreign_key_violation or check_violation then
      get stacked diagnostics violated=constraint_name;
      if not ((parent in (888,62) and sqlstate='23503' and violated='fee_parent')
        or (parent=710 and sqlstate='23514' and violated='fee_role')
        or (parent in (52,54) and sqlstate='23514' and sqlerrm='invalid_fee_pair'))
        then raise; end if;
    end;
  end loop;
  begin
    perform pg_temp.link_fee(710,59,16);
    raise exception 'PF_TEST_wrong_account';
  exception when check_violation then
    if sqlerrm<>'invalid_fee_pair' then raise; end if;
  end;
  perform pg_temp.link_fee(710,59);
  begin
    perform pg_temp.link_fee(715,710);
    raise exception 'PF_TEST_fee_chain';
  exception when check_violation then
    if sqlerrm<>'invalid_fee_pair' then raise; end if;
  end;
  begin
    update transactions set from_account_id=pg_temp.k(16) where id=pg_temp.k(59);
    raise exception 'PF_TEST_parent_side';
  exception when check_violation then
    if sqlerrm<>'invalid_fee_pair' then raise; end if;
  end;
  begin
    update transactions set type='adjustment',to_account_id=null,to_amount=null,to_amount_eur=null where id=pg_temp.k(59);
    raise exception 'PF_TEST_parent_type';
  exception when check_violation then
    if sqlerrm<>'invalid_fee_pair' then raise; end if;
  end;
  begin
    perform pg_temp.link_fee(711,59);
    raise exception 'PF_TEST_duplicate_fee';
  exception when unique_violation then
    get stacked diagnostics violated=constraint_name;
    if violated<>'transactions_active_fee' then raise; end if;
  end;
  begin
    update transactions set parent_transaction_id=null where id=pg_temp.k(710);
    raise exception 'PF_TEST_detach';
  exception when check_violation then
    if sqlerrm<>'immutable_fee_parent' then raise; end if;
  end;
  begin
    delete from transactions where id=pg_temp.k(59);
    raise exception 'PF_TEST_delete_parent';
  exception when foreign_key_violation then
    get stacked diagnostics violated=constraint_name;
    if violated<>'fee_parent' then raise; end if;
  end;
  begin
    update transactions set operation_date='2026-01-11' where id=pg_temp.k(59);
    raise exception 'PF_TEST_fee_date';
  exception when check_violation then
    if sqlerrm<>'invalid_fee_pair' then raise; end if;
  end;
  begin
    update transactions set deleted_at=now() where id=pg_temp.k(59);
    raise exception 'PF_TEST_orphan';
  exception when check_violation then
    if sqlerrm<>'invalid_fee_pair' then raise; end if;
  end;
  begin
    insert into debt_payments(user_id,debt_id,interest_transaction_id)
      values(pg_temp.k(1),pg_temp.k(70),pg_temp.k(710));
    raise exception 'PF_TEST_fee_as_interest';
  exception when check_violation then
    get stacked diagnostics violated=constraint_name;
    if violated<>'fee_in_payment' then raise; end if;
  end;
  set constraints fee_pair deferred;
  update transactions set operation_date='2026-01-11' where id in (pg_temp.k(59),pg_temp.k(710));
  set constraints fee_pair immediate;
  set constraints fee_pair deferred;
  update transactions set operation_date='2026-01-10' where id in (pg_temp.k(59),pg_temp.k(710));
  set constraints fee_pair immediate;
  update transactions set category_id=pg_temp.k(33) where id=pg_temp.k(710);
  update transactions set deleted_at=now() where id=pg_temp.k(710);
  begin
    update transactions set deleted_with_parent=true where id=pg_temp.k(710);
    raise exception 'PF_TEST_relabel_deleted_fee';
  exception when check_violation then
    if sqlerrm<>'immutable_fee_deletion_cause' then raise; end if;
  end;
  perform pg_temp.link_fee(711,59);
  begin
    update transactions set deleted_at=null where id=pg_temp.k(710);
    raise exception 'PF_TEST_restore_duplicate';
  exception when unique_violation then
    get stacked diagnostics violated=constraint_name;
    if violated<>'transactions_active_fee' then raise; end if;
  end;
  set constraints fee_pair deferred;
  update transactions set deleted_at=now(),deleted_with_parent=(id=pg_temp.k(711))
    where id in (pg_temp.k(59),pg_temp.k(711));
  set constraints fee_pair immediate;
  begin
    update transactions set deleted_at=null where id=pg_temp.k(710);
    raise exception 'PF_TEST_restore_under_deleted';
  exception when check_violation then
    if sqlerrm<>'invalid_fee_pair' then raise; end if;
  end;
  begin
    update transactions set deleted_at=null where id=pg_temp.k(59);
    raise exception 'PF_TEST_half_restore';
  exception when check_violation then
    if sqlerrm<>'invalid_fee_pair' then raise; end if;
  end;
  set constraints fee_pair deferred;
  update transactions set deleted_at=null,deleted_with_parent=false
    where id=pg_temp.k(59) or (parent_transaction_id=pg_temp.k(59) and deleted_with_parent);
  set constraints fee_pair immediate;
  if (select id from transactions where parent_transaction_id=pg_temp.k(59) and deleted_at is null)
    is distinct from pg_temp.k(711) then raise exception 'PF_TEST_restore_marker'; end if;
  update transactions set deleted_at=now() where id=pg_temp.k(711);
  update transactions set deleted_at=null where id=pg_temp.k(710);
end $$;
