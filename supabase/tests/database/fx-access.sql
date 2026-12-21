-- After installing the scheduler, check inherited grants and actual SQL access.
do $$
declare
  actor text;
  obj text;
begin
  foreach actor in array array['anon','authenticated','authenticator','service_role'] loop
    if has_schema_privilege(actor,'vault','USAGE,CREATE') or has_schema_privilege(actor,'net','USAGE,CREATE')
      or has_sequence_privilege(actor,'net.http_request_queue_id_seq','USAGE,SELECT,UPDATE')
      or exists(select from pg_proc where pronamespace in ('vault'::regnamespace,'net'::regnamespace)
        and has_function_privilege(actor,oid,'EXECUTE'))
      or has_function_privilege(actor,'pf_internal.enqueue_fx()','EXECUTE')
      then raise exception 'PF_TEST_scheduler_access_%',actor; end if;
    foreach obj in array array['vault.secrets','vault.decrypted_secrets','net.http_request_queue','net._http_response'] loop
      if has_any_column_privilege(actor,obj,'SELECT,INSERT,UPDATE,REFERENCES')
        or has_table_privilege(actor,obj,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
        then raise exception 'PF_TEST_scheduler_table_%_%',actor,obj; end if;
      execute format('set local role %I',actor);
      begin
        execute format('select * from %s limit 0',obj);
        raise exception 'PF_TEST_scheduler_read_%_%',actor,obj;
      exception when insufficient_privilege then null;
      end;
      reset role;
    end loop;
  end loop;
end $$;
