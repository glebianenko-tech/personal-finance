-- Exactly one winning request and audit per race. No other writes run between snapshots.
do $$
declare
  account uuid;
  target uuid;
  tx transactions;
  req operation_requests;
  event audit_log;
  expected_action text;
  balance numeric;
begin
  for i in 1..8 loop
    account:=md5('dev008-test-'||(2000+i))::uuid;
    target:=md5('dev008-test-'||(2100+i))::uuid;
    select * into strict tx from transactions where id=target;
    select * into strict req from operation_requests where idempotency_key=md5('dev008-test-'||(2200+i))::uuid;
    select * into strict event from audit_log where request_id=req.id;
    expected_action:=(array['archive','restore','update','delete','delete','restore','create','delete'])[i];
    select coalesce(sum(case when from_account_id=account then -from_amount else to_amount end),0)
      into balance from transactions where account in (from_account_id,to_account_id) and deleted_at is null;
    if (balance<>(array[0,-10,-10,0,0,-10,-11,0])[i]
      or (select archived_at is not null from accounts where id=account)<>(i=1)
      or tx.version<>case when i in (1,7) then 1 else 2 end
      or (tx.deleted_at is not null)<>(i in (1,4,5,8))
      or tx.from_account_id is distinct from account or tx.from_amount is distinct from 10
      or tx.from_amount_eur is distinct from case when i=3 then 9 when i<>4 then 10 end
      or (tx.from_fx_rate_id is not null)<>(i=3)
      or req.completed_at is null or req.result is null or event.action<>expected_action
      or event.entity_id is distinct from case when i=1 then account when i=7 then (req.result->>'id')::uuid else target end
      or exists(select from operation_requests where idempotency_key=md5('dev008-test-'||(2300+i))::uuid)
      or (select count(*) from transactions where account in (from_account_id,to_account_id))<>
        case when i=7 then 2 else 1 end)
      then raise exception 'PF_TEST_lifecycle_race_%',i; end if;
    if i in (2,4,5,6,8) and req.result is distinct from jsonb_build_object('manual_transaction','changed',
        'type','lifecycle','id',target,'version',2,'action',expected_action)
      then raise exception 'PF_TEST_lifecycle_receipt_%',i; end if;
    if i=7 and not exists(select from transactions where id=event.entity_id and type='expense'
      and version=1 and from_account_id=account and from_amount=1 and deleted_at is null)
      then raise exception 'PF_TEST_lifecycle_competitor'; end if;
  end loop;
end $$;
