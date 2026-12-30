grant execute on function pg_temp.k(integer) to authenticated;
create function pg_temp.command_for(target uuid,op text,changes jsonb default null) returns jsonb
language sql as $$
  select jsonb_build_object('owner',auth.uid(),'type','lifecycle','action',op,'changes',changes,
    'guard',public.read_transaction(jsonb_build_object('owner',auth.uid(),'id',target))->'guard')
$$;
create function pg_temp.refuse(body jsonb,reason text) returns void language plpgsql as $$
begin
  perform public.create_transaction(gen_random_uuid(),body);
  raise exception 'PF_TEST_lifecycle_accepted';
exception when raise_exception then
  if sqlerrm<>reason then raise exception 'PF_TEST_lifecycle_expected_%_got_%',reason,sqlerrm; end if;
end $$;
grant execute on function pg_temp.command_for(uuid,text,jsonb),pg_temp.refuse(jsonb,text) to authenticated;
create function pg_temp.lifecycle_failure() returns trigger language plpgsql as $$
begin
  if current_setting('pf.fail',true)=tg_table_name then raise exception 'injected'; end if;
  return new;
end $$;
create trigger fail_audit before insert on audit_log for each row execute function pg_temp.lifecycle_failure();
create trigger fail_result before update on operation_requests for each row execute function pg_temp.lifecycle_failure();
insert into exchange_rates(currency_code,rate_date,rate_to_eur,source) values('USD','2026-01-08',0.75,'manual');
insert into transactions(id,user_id,type,from_account_id,from_amount,from_amount_eur,category_id,
  operation_date,fx_status,source,parent_transaction_id)
  values(pg_temp.k(190),pg_temp.k(1),'expense',pg_temp.k(10),1,1,pg_temp.k(31),
    '2026-01-10','complete','manual',pg_temp.k(59));
insert into transactions(id,user_id,type,to_account_id,to_amount,to_amount_eur,operation_date,fx_status,source)
  values(pg_temp.k(191),pg_temp.k(1),'adjustment',pg_temp.k(18),10,10,'2026-01-10','complete','manual'),
    (pg_temp.k(192),pg_temp.k(1),'opening',pg_temp.k(19),2,2,'2026-01-10','complete','manual');
insert into transactions(user_id,type,from_account_id,from_amount,from_amount_eur,operation_date,fx_status,source)
  values(pg_temp.k(1),'adjustment',pg_temp.k(19),2,2,'2026-01-10','complete','manual');
update accounts set archived_at=now() where id=pg_temp.k(19);
do $$
declare
  who jsonb:=jsonb_build_object('owner',pg_temp.k(1));
  req jsonb;
  receipt jsonb;
  stale jsonb;
  c jsonb;
  fee jsonb;
  linked_id uuid;
  reason text;
  src jsonb;
  dst jsonb;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  set local role authenticated;
  receipt:=read_transaction(who||jsonb_build_object('id',pg_temp.k(54)));
  if receipt->'linked' is distinct from 'true'::jsonb or jsonb_array_length(receipt->'references')<>2
    or not (receipt->'references' @> jsonb_build_array(
      jsonb_build_object('id',pg_temp.k(10),'currency','EUR','type','bank','name','Test'),
      jsonb_build_object('id',pg_temp.k(14),'currency','EUR','type','loan','name','Test')))
    then raise exception 'PF_TEST_debt_sides'; end if;
  src:=read_accounts(pg_temp.k(10))#>'{0,snapshot}';
  dst:=read_accounts(pg_temp.k(12))#>'{0,snapshot}';
  req:=pg_temp.command_for(pg_temp.k(59),'delete');
  perform pg_temp.refuse(req||'{"unknown":true}','invalid_request');
  perform pg_temp.refuse(req||'{"action":"erase"}','invalid_request');
  perform pg_temp.refuse(req||'{"changes":{}}','invalid_request');
  perform pg_temp.refuse(req||jsonb_build_object('owner',pg_temp.k(2)),'invalid_request');
  perform pg_temp.refuse(jsonb_set(req,'{guard,id}',to_jsonb(pg_temp.k(63))),'not_found');
  perform pg_temp.refuse(jsonb_set(req,'{guard,feeVersion}','99'),'stale_transaction');
  perform pg_temp.refuse(pg_temp.command_for(pg_temp.k(192),'delete'),'archived_balance');
  foreach linked_id in array array[pg_temp.k(54),pg_temp.k(55),pg_temp.k(56)] loop
    perform pg_temp.refuse(pg_temp.command_for(linked_id,'delete'),'linked_transaction');
  end loop;
  foreach reason in array array['audit_log','operation_requests'] loop
    perform set_config('pf.fail',reason,true);
    perform pg_temp.refuse(req,'injected');
    if exists(select from transactions where id in (pg_temp.k(59),pg_temp.k(190)) and version<>1)
      then raise exception 'PF_TEST_lifecycle_rollback'; end if;
  end loop;
  perform set_config('pf.fail','',true);
  receipt:=create_transaction(pg_temp.k(193),req);
  if receipt<>create_transaction(pg_temp.k(193),req) or receipt<>resolve_transaction(pg_temp.k(193),who)
    or receipt->>'manual_transaction'<>'changed' or not exists(select from transactions where id=pg_temp.k(190)
    and deleted_with_parent and version=2 and deleted_at is not null) then raise exception 'PF_TEST_paired_delete'; end if;
  begin
    perform create_transaction(pg_temp.k(193),req||'{"action":"restore"}');
    raise exception 'PF_TEST_changed_payload';
  exception when raise_exception then if sqlerrm<>'payload_conflict' then raise; end if; end;
  perform pg_temp.refuse(req,'stale_transaction');
  perform pg_temp.refuse(pg_temp.command_for(pg_temp.k(190),'restore'),'fee_conflict');
  reset role;
  update categories set archived_at=now() where id=pg_temp.k(31);
  set local role authenticated;
  perform pg_temp.refuse(pg_temp.command_for(pg_temp.k(59),'restore'),'stale_category');
  reset role;
  update categories set archived_at=null where id=pg_temp.k(31);
  set local role authenticated;
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(59),'restore'));
  -- A replacement quote must not backfill a missing side on a metadata change.
  c:=jsonb_build_object('account',pg_temp.k(12),'expected',dst,'date','2026-01-10','amount','1',
    'description','Metadata','toAccount',pg_temp.k(13),'toExpected',read_accounts(pg_temp.k(13))#>'{0,snapshot}',
    'toAmount','80','fee',null);
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(69),'update',c));
  if not exists(select from transactions where id=pg_temp.k(69) and fx_status='missing'
    and from_amount_eur is null and to_amount_eur is null) then raise exception 'PF_TEST_missing_preserved'; end if;
  -- Move an ordinary expense between accounts and compare both balances exactly.
  c:=jsonb_build_object('account',pg_temp.k(16),'expected',read_accounts(pg_temp.k(16))#>'{0,snapshot}',
    'date','2026-01-10','amount','3.25','description',null,'category',pg_temp.k(33),'version',1);
  receipt:=read_accounts(pg_temp.k(10))->0;
  perform pg_temp.refuse(pg_temp.command_for(pg_temp.k(66),'update',c||'{"version":2}'),'stale_category');
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(66),'update',c));
  if (read_accounts(pg_temp.k(10))#>>'{0,balance}')::numeric<>(receipt->>'balance')::numeric+1
    or read_accounts(pg_temp.k(16))#>>'{0,balance}'<>'-3.25' then raise exception 'PF_TEST_move_balances'; end if;
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(66),'delete'));
  if read_accounts(pg_temp.k(16))#>>'{0,balance}'<>'0.00' then raise exception 'PF_TEST_balance_delete'; end if;
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(66),'restore'));
  if read_accounts(pg_temp.k(16))#>>'{0,balance}'<>'-3.25' then raise exception 'PF_TEST_balance_restore'; end if;
  stale:=pg_temp.command_for(pg_temp.k(59),'delete');
  c:=jsonb_build_object('account',pg_temp.k(10),'expected',src,'date','2026-01-10','amount','2',
    'description','Test','category',pg_temp.k(33),'version',1);
  perform pg_temp.refuse(pg_temp.command_for(pg_temp.k(190),'update',c||'{"amount":3}'),'invalid_amount');
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(190),'update',c));
  perform pg_temp.refuse(stale,'stale_transaction');
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(190),'delete'));
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(59),'delete'));
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(59),'restore'));
  if not exists(select from transactions where id=pg_temp.k(190) and deleted_at is not null
    and not deleted_with_parent and category_id=pg_temp.k(33)) then raise exception 'PF_TEST_fee_cause'; end if;
  stale:=pg_temp.command_for(pg_temp.k(59),'delete');
  fee:=c-array['expected','description','date'];
  c:=(c-array['category','version'])||jsonb_build_object('toAccount',pg_temp.k(11),
    'toExpected',read_accounts(pg_temp.k(11))#>'{0,snapshot}','toAmount','2','fee',fee);
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(59),'update',c));
  perform pg_temp.refuse(pg_temp.command_for(pg_temp.k(190),'restore'),'fee_conflict');
  perform pg_temp.refuse(stale,'stale_transaction');
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(59),'update',c||'{"date":"2026-01-11"}'));
  if not exists(select from transactions where parent_transaction_id=pg_temp.k(59) and deleted_at is null
    and operation_date='2026-01-11') then raise exception 'PF_TEST_fee_date'; end if;
  c:=c||jsonb_build_object('toAccount',pg_temp.k(12),'toExpected',dst,'toAmount','1','fee',null);
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(67),'update',c));
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(67),'delete'));
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(67),'restore'));
  if not exists(select from transactions where id=pg_temp.k(67) and to_fx_rate_id=pg_temp.k(40)
    and to_amount_eur=0.91 and from_amount_eur=2) then raise exception 'PF_TEST_preserve_side'; end if;
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(67),'update',c||'{"toAmount":"2"}'));
  if not exists(select from transactions where id=pg_temp.k(67) and to_amount_eur=1.5)
    then raise exception 'PF_TEST_revalue_side'; end if;
  c:=c-array['toAccount','toExpected','toAmount','fee'];
  perform pg_temp.refuse(pg_temp.command_for(pg_temp.k(50),'update',c||'{"amount":"0"}'),'confirm_delete');
  perform pg_temp.refuse(pg_temp.command_for(pg_temp.k(50),'update',c||'{"date":"2026-01-11"}'),'before_opening');
  perform create_transaction(gen_random_uuid(),pg_temp.command_for(pg_temp.k(50),'update',c||'{"amount":"-10"}'));
  if not exists(select from transactions where id=pg_temp.k(50) and from_amount=10 and to_account_id is null)
    then raise exception 'PF_TEST_opening_sign'; end if;
  c:=who||jsonb_build_object('account',pg_temp.k(18),'type','adjustment','actual','-5','exclude',pg_temp.k(191),
    'date','2026-01-10','expected',read_accounts(pg_temp.k(18))#>'{0,snapshot}');
  if preview_reconciliation(c)->>'difference'<>'-5.00' then raise exception 'PF_TEST_exclusion'; end if;
  req:=pg_temp.command_for(pg_temp.k(191),'update',(c-array['owner','type','exclude'])||
    jsonb_build_object('description',null,'preview',preview_reconciliation(c)));
  perform pg_temp.refuse(jsonb_set(req,'{changes,preview,balance}','"1.00"'),'stale_preview');
  perform create_transaction(gen_random_uuid(),req);
  if read_accounts(pg_temp.k(18))#>>'{0,balance}'<>'-5.00' then raise exception 'PF_TEST_adjustment_edit'; end if;
  c:=c||'{"actual":"0"}';
  req:=pg_temp.command_for(pg_temp.k(191),'delete',(c-array['owner','type','exclude'])||
    jsonb_build_object('preview',preview_reconciliation(c)));
  perform pg_temp.refuse(jsonb_set(req,'{changes,preview,difference}','"5.00"'),'stale_preview');
  perform create_transaction(gen_random_uuid(),req);
  if read_accounts(pg_temp.k(18))#>>'{0,balance}'<>'0.00' or exists(select from transactions
    where id=pg_temp.k(191) and deleted_at is null) then raise exception 'PF_TEST_zero_confirm'; end if;
  reset role;
  if (select count(*) from audit_log a join operation_requests r on r.id=a.request_id
    where r.idempotency_key=pg_temp.k(193) and a.action='delete' and a.old_data is not null)<>2
    or exists(select from operation_requests where payload_hash<>'test' and completed_at is null)
    then raise exception 'PF_TEST_atomic_result'; end if;
end $$;
set constraints all immediate;
