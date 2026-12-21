-- Run only inside the rollback transaction with populated DEV-008 fixtures.
do $$
declare
  t record;
  client text;
  probe text;
  visible boolean;
begin
  foreach client in array array['anon','authenticated','service_role','authenticator'] loop
    execute format('set local role %I',client);
    foreach probe in array array[
      'select * from auth.users limit 0','select * from auth.sessions limit 0',
      'select * from pf_internal.current_session','select pf_internal.is_active_owner()',
      'select pf_internal.write_account(null,null,null)'
    ] loop
      begin
        execute probe;
        raise exception 'PF_TEST_direct_access_%',client;
      exception when insufficient_privilege then null;
      end;
    end loop;
    for t in select oid,relname from pg_class where relnamespace='public'::regnamespace and relkind='r' loop
      foreach probe in array array['select * from %s limit 0','insert into %s default values',
        'update %s set %I=default where false','delete from %s where false'] loop
        if client='authenticated' and probe like 'select%' and
          t.relname not in ('ai_usage','operation_requests','audit_log','backup_history') then
          execute format('select exists(select from %s)',t.oid::regclass) into visible;
          if visible then raise exception 'PF_TEST_missing_session_%',t.relname; end if;
          continue;
        end if;
        begin
          execute format(probe,t.oid::regclass,(select attname from pg_attribute where attrelid=t.oid and attnum=1));
          raise exception 'PF_TEST_role_%_%',client,t.relname;
        exception when insufficient_privilege then null;
        end;
      end loop;
    end loop;
    reset role;
  end loop;
end
$$;

-- These objects never commit. Check effective defaults, including PUBLIC EXECUTE.
create table public.pf_probe (id integer);
create sequence public.pf_probe_seq;
create view public.pf_probe_view with (security_invoker=true) as select id from public.profiles;
create function public.pf_probe_fn() returns boolean language sql return true;
create function pf_internal.pf_probe_fn() returns boolean language sql return true;
do $$
declare
  client text;
  obj text;
begin
  foreach client in array array['anon','authenticated','service_role','authenticator'] loop
    if has_function_privilege(client,'public.pf_probe_fn()','EXECUTE')
      or has_function_privilege(client,'pf_internal.pf_probe_fn()','EXECUTE')
      or has_sequence_privilege(client,'public.pf_probe_seq','SELECT,UPDATE,USAGE')
    then raise exception 'PF_TEST_default_exec_%',client; end if;
    foreach obj in array array['public.pf_probe','public.pf_probe_view'] loop
      if has_table_privilege(client,obj,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      then raise exception 'PF_TEST_default_table_%',client; end if;
    end loop;
  end loop;
end
$$;
