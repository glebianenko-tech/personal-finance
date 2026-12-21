-- Only in the isolated fixture transaction. A failure at the final audit must
-- undo the earlier transaction audit, opening, account and request reservation.
grant execute on function pg_temp.k(integer) to authenticated;
create function pg_temp.fail_account_audit() returns trigger language plpgsql as $$
begin
  if new.entity_type='accounts' and new.new_data->>'name'='Rollback' then
    raise exception 'test failure' using errcode='PF012';
  end if;
  return new;
end $$;
create trigger fail_account_audit before insert on public.audit_log
  for each row execute function pg_temp.fail_account_audit();

do $$
declare
  claims jsonb := jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',jsonb_build_object('personal_finance_owner',true));
  today date := (now() at time zone 'Europe/Nicosia')::date;
  f jsonb := '{"name":"Test","currency_code":"EUR","type":"bank","institution":null,"description":null}';
  p jsonb := jsonb_build_object('fields',f,'amount','5000','date',today);
  item jsonb;
  cmd jsonb;
  v jsonb;
  id1 uuid;
  totals bigint[];
begin
  perform set_config('request.jwt.claims',claims::text,true);
  set local role authenticated;
  if public.read_accounts(pg_temp.k(20)) is distinct from '[]'::jsonb
    or public.read_accounts(pg_temp.k(14)) is distinct from '[]'::jsonb
    or public.read_accounts(pg_temp.k(11))->0->>'balance' is distinct from '7.00'
    then raise exception 'PF_TEST_scope_balance'; end if;
  foreach v in array array['null','123','"1.00001"','"0.001"','"1e5"','"NaN"','"Infinity"','""',
    '"10000000000000000"','"-10000000000000000"']::jsonb[] loop
    begin
      perform public.create_account(gen_random_uuid(),jsonb_set(p,'{amount}',v));
      raise exception 'PF_TEST_bad_amount' using errcode='PF012';
    exception when raise_exception then if sqlerrm <> 'invalid_amount' then raise; end if;
    end;
  end loop;
  begin
    perform public.create_account(gen_random_uuid(),p || jsonb_build_object('date',today+1));
    raise exception 'PF_TEST_bad_date' using errcode='PF012';
  exception when raise_exception then if sqlerrm <> 'future_date' then raise; end if;
  end;
  item := public.create_account(pg_temp.k(126),p);
  id1 := (item->>'id')::uuid;
  if item->>'balance' is distinct from '5000.00' or item#>>'{opening,eur}' is distinct from '5000.00'
    or (select count(*) from public.transactions where to_account_id=id1 and type='opening') <> 1
    or exists(select from public.transactions where id1 in (from_account_id,to_account_id) and type in ('income','expense'))
    then raise exception 'PF_TEST_start'; end if;
  cmd := jsonb_build_object('id',id1,'expected',item->'snapshot');
  begin
    perform public.archive_account(gen_random_uuid(),cmd);
    raise exception 'PF_TEST_archive' using errcode='PF012';
  exception when raise_exception then if sqlerrm <> 'nonzero_balance' then raise; end if;
  end;
  reset role;
  update public.transactions set deleted_at=now() where to_account_id=id1;
  insert into public.transactions(user_id,type,to_account_id,to_amount,to_amount_eur,fx_status,source,operation_date)
    values(pg_temp.k(1),'adjustment',id1,2,2,'complete','manual',today+1);
  set local role authenticated;
  if public.read_accounts(id1)->0->>'balance' is distinct from '0.00' then raise exception 'PF_TEST_today'; end if;
  begin
    perform public.archive_account(gen_random_uuid(),cmd);
    raise exception 'PF_TEST_future_archive' using errcode='PF012';
  exception when raise_exception then if sqlerrm <> 'future_movements' then raise; end if;
  end;
  reset role;
  update public.transactions set deleted_at=now() where to_account_id=id1;
  set local role authenticated;
  foreach v in array array['{"type":"cash"}','{"currency_code":"USD"}']::jsonb[] loop
    begin
      perform public.update_account(gen_random_uuid(),cmd || jsonb_build_object('fields',f||v));
      raise exception 'PF_TEST_deleted_history' using errcode='PF012';
    exception when raise_exception then if sqlerrm <> 'account_history' then raise; end if;
    end;
  end loop;
  foreach v in array array['{"description":""}','{"institution":"A"}','{"archived_at":"x"}',
    '{"name":"X"}','{"type":"cash"}','{"currency_code":"USD"}']::jsonb[] loop
    begin
      perform public.archive_account(gen_random_uuid(),jsonb_set(cmd,'{expected}',(cmd->'expected')||v));
      raise exception 'PF_TEST_snapshot' using errcode='PF012';
    exception when raise_exception then if sqlerrm <> 'stale_account' then raise; end if;
    end;
  end loop;
  v := public.archive_account(pg_temp.k(127),cmd);
  if v#>>'{snapshot,archived_at}' is null or public.archive_account(pg_temp.k(127),cmd) is distinct from v
    or public.create_account(pg_temp.k(126),p) is distinct from item then raise exception 'PF_TEST_replay'; end if;
  begin
    perform public.update_account(pg_temp.k(127),cmd);
    raise exception 'PF_TEST_key_action' using errcode='PF012';
  exception when raise_exception then if sqlerrm <> 'payload_conflict' then raise; end if;
  end;
  perform set_config('request.jwt.claims',(claims||'{"exp":1}')::text,true);
  if public.read_accounts() is not null then raise exception 'PF_TEST_expired_read'; end if;
  begin
    perform public.create_account(pg_temp.k(126),p);
    raise exception 'PF_TEST_expired_replay';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims',claims::text,true);
  reset role;
  select array[(select count(*) from accounts),(select count(*) from transactions),
    (select count(*) from audit_log),(select count(*) from operation_requests)] into totals;
  set local role authenticated;
  begin
    perform public.create_account(gen_random_uuid(),jsonb_set(p,'{fields,name}','"Rollback"'));
    raise exception 'PF_TEST_injected_failure';
  exception when sqlstate 'PF012' then null;
  end;
  reset role;
  if totals <> array[(select count(*) from accounts),(select count(*) from transactions),
    (select count(*) from audit_log),(select count(*) from operation_requests)] then raise exception 'PF_TEST_rollback'; end if;
end $$;
