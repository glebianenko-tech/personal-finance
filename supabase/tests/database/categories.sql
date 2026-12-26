grant execute on function pg_temp.k(integer) to authenticated;
update transactions set deleted_at=now() where id=pg_temp.k(55);
create temp table history as select * from transactions;
create temp table rules_before as select * from categorization_rules;
create function pg_temp.reject_category() returns trigger language plpgsql as $$
begin
  if new.new_data->>'name'='Rollback' then raise exception 'test' using errcode='PF014'; end if;
  return new;
end $$;
create trigger reject_category before insert on audit_log for each row execute function pg_temp.reject_category();

do $$
declare
  p jsonb := jsonb_build_object('id',pg_temp.k(31),'version',1,'name','Test','parent_id',pg_temp.k(35));
  child jsonb := jsonb_build_object('id',pg_temp.k(31),'version',2);
  parent jsonb := jsonb_build_object('id',pg_temp.k(35),'version',1);
  create_data jsonb := jsonb_build_object('name','Test','type','expense','parent_id',pg_temp.k(35));
  v jsonb;
  n integer;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  set local role authenticated;
  perform public.initialize_categories();
  if (select count(*) from categories)<>6 then raise exception 'PF_TEST_seed_skip'; end if;
  foreach n in array array[30,32,31] loop
    begin
      perform public.update_category(gen_random_uuid(),p||jsonb_build_object('parent_id',pg_temp.k(n)));
      raise exception 'PF_TEST_bad_parent';
    exception when raise_exception then if sqlerrm not in ('invalid_parent','category_cycle') then raise; end if;
    end;
  end loop;
  begin
    perform public.create_category(pg_temp.k(203),create_data||'{"name":"Rollback"}');
    raise exception 'PF_TEST_audit_failure';
  exception when sqlstate 'PF014' then null;
  end;
  v := public.update_category(pg_temp.k(201),p);
  begin
    perform public.update_category(gen_random_uuid(),p);
    raise exception 'PF_TEST_version';
  exception when raise_exception then if sqlerrm<>'stale_category' then raise; end if; end;
  begin
    perform public.archive_category(gen_random_uuid(),parent);
    raise exception 'PF_TEST_children';
  exception when raise_exception then if sqlerrm<>'active_children' then raise; end if; end;
  perform public.archive_category(gen_random_uuid(),child);
  perform public.archive_category(gen_random_uuid(),parent);
  if public.update_category(pg_temp.k(201),p)<>v then raise exception 'PF_TEST_replay'; end if;
  begin
    perform public.create_category(pg_temp.k(201),create_data);
    raise exception 'PF_TEST_collision';
  exception when raise_exception then if sqlerrm<>'payload_conflict' then raise; end if; end;
  for n in 1..3 loop
    begin
      case n
        when 1 then perform public.restore_category(gen_random_uuid(),child||'{"version":3}');
        when 2 then perform public.create_category(gen_random_uuid(),create_data);
        when 3 then perform public.update_category(gen_random_uuid(),p||jsonb_build_object('id',pg_temp.k(36)));
      end case;
      raise exception 'PF_TEST_archived_parent';
    exception when raise_exception then if sqlerrm<>'invalid_parent' then raise; end if; end;
  end loop;
  perform public.restore_category(gen_random_uuid(),parent||'{"version":2}');
  perform public.restore_category(gen_random_uuid(),child||'{"version":3}');
  reset role;
  if exists(table history except table transactions) or exists(table transactions except table history)
    or exists(table rules_before except table categorization_rules)
    or exists(select from operation_requests where idempotency_key=pg_temp.k(203))
    or exists(select from categories where name='Rollback')
    or (select count(*) from audit_log where entity_type='categories')<>5
    or not exists(select from categories where id=pg_temp.k(31) and version=4 and parent_id=pg_temp.k(35))
  then raise exception 'PF_TEST_category_history'; end if;
end $$;
