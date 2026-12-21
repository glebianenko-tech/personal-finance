-- PUBLIC is ACL grantee 0. Check effective privileges, including inherited grants.
do $$
declare
  t record;
  client text;
  privilege text;
  obj text;
  readable boolean;
  allowed boolean;
  clients text[] := array['anon','authenticated','service_role','authenticator'];
  wanted text[] := array[
    'accounts_currency','categories_parent','transactions_opening','transactions_history',
    'transactions_from_history','transactions_to_history','transactions_by_category',
    'debts_owner_account','schedule_due','payments_schedule','valuations_history',
    'rules_active','usage_month','notifications_queue','audit_history','backup_started'
  ];
begin
  if (select count(*) from pg_tables where schemaname='public') <> 18
     or (select count(*) from pg_constraint where connamespace='public'::regnamespace and contype='p') <> 18
     or exists (select from pg_constraint where connamespace='public'::regnamespace
                and (not convalidated or (contype='f' and confdeltype not in ('a','r'))))
     or (select count(*) from pg_policies where schemaname='public') <> 14
     or exists (select from pg_class where relnamespace='public'::regnamespace and relkind in ('v','m','S','f','p'))
     or (select count(*) from pg_proc where pronamespace='public'::regnamespace) <> 4
  then raise exception 'PF_TEST_structure'; end if;

  if exists (
    select from pg_constraint f join pg_class d on d.oid=f.confrelid
    where f.contype='f' and f.connamespace='public'::regnamespace
      and d.relname not in ('profiles','users','currencies','exchange_rates')
      and (cardinality(f.conkey)<2
        or f.conkey[1] <> (select attnum from pg_attribute where attrelid=f.conrelid and attname='user_id')
        or f.confkey[1] <> (select attnum from pg_attribute where attrelid=f.confrelid and attname='user_id'))
  ) then raise exception 'PF_TEST_owner_keys'; end if;

  foreach obj in array wanted loop
    if not exists (select from pg_index where indexrelid=to_regclass('public.' || obj)
      and indisready and indisvalid and (indrelid <> 'public.transactions'::regclass or indpred is not null))
    then raise exception 'PF_TEST_index_%',obj; end if;
  end loop;

  if (select string_agg(code,',' order by code) from public.currencies) is distinct from 'EUR,RUB,USD'
    or exists (select from public.currencies where decimal_places<>2 or not is_active)
  then raise exception 'PF_TEST_currencies'; end if;

  if (select count(*) from pg_proc where pronamespace='pf_internal'::regnamespace) <> 12
    or (select count(*) from pg_class where relnamespace='pf_internal'::regnamespace) <> 1
    or not exists (select from pg_class where oid='pf_internal.current_session'::regclass
      and relkind='v' and relnatts=1 and reloptions @> array['security_barrier=true'])
    or not exists (select from pg_proc where oid='pf_internal.is_active_owner()'::regprocedure
      and prorettype='boolean'::regtype and provolatile='s' and proconfig=array['search_path=""'])
  then raise exception 'PF_TEST_internal'; end if;

  foreach client in array clients loop
    if has_schema_privilege(client,'pf_internal','USAGE,CREATE')
      or has_schema_privilege(client,'public','CREATE')
      or has_schema_privilege(client,'auth','CREATE')
      or exists (select from pg_roles where rolname=client and
        (rolsuper or rolcreaterole or rolcreatedb or (rolbypassrls and client <> 'service_role')))
      or exists (select from pg_roles where rolname <> client and pg_has_role(client,oid,'SET')
                 and not (client='authenticator' and rolname in ('anon','authenticated','service_role')))
    then raise exception 'PF_TEST_schema_%',client; end if;
    if exists (
      select from pg_proc where pronamespace='pf_internal'::regnamespace and
        (prosecdef <> (oid='pf_internal.write_account(text,uuid,jsonb)'::regprocedure)
         or has_function_privilege(client,oid,'EXECUTE WITH GRANT OPTION')
         or has_function_privilege(client,oid,'EXECUTE') <>
           (client='authenticated' and oid in ('pf_internal.is_active_owner()'::regprocedure,
             'pf_internal.write_account(text,uuid,jsonb)'::regprocedure)))
    ) then raise exception 'PF_TEST_functions_%',client; end if;
    foreach obj in array array['auth.users','auth.sessions','pf_internal.current_session'] loop
      allowed := client='authenticated' and obj='pf_internal.current_session';
      if has_any_column_privilege(client,obj,'SELECT') <> allowed
        or has_any_column_privilege(client,obj,'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')
        or has_table_privilege(client,obj,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
      then raise exception 'PF_TEST_private_%_%',client,obj; end if;
    end loop;
  end loop;

  for t in select * from pg_class where relnamespace='public'::regnamespace and relkind='r' loop
    readable := t.relname not in ('ai_usage','operation_requests','audit_log','backup_history');
    if readable <> exists (select from pg_policies where schemaname='public' and tablename=t.relname
      and policyname='owner_read' and cmd='SELECT' and roles=array['authenticated']::name[]
      and qual like '%is_active_owner()%' and with_check is null)
    then raise exception 'PF_TEST_policy_%',t.relname; end if;
    if not t.relrowsecurity or exists (select from aclexplode(t.relacl) where grantee=0)
      or exists (select from pg_attribute a cross join lateral aclexplode(a.attacl) acl
                 where a.attrelid=t.oid and acl.grantee=0)
    then raise exception 'PF_TEST_public_%',t.relname; end if;
    foreach client in array clients loop
      allowed := client='authenticated' and readable;
      foreach privilege in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] loop
        if has_table_privilege(client,t.oid,privilege) <> (allowed and privilege='SELECT')
        then raise exception 'PF_TEST_table_%_%_%',client,t.relname,privilege; end if;
      end loop;
      if has_any_column_privilege(client,t.oid,'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')
        or has_any_column_privilege(client,t.oid,'SELECT') <> allowed then
        raise exception 'PF_TEST_columns_%_%',client,t.relname;
      end if;
    end loop;
  end loop;
end
$$;

-- Check inherited privileges for every catalog role. Platform administration
-- and PostgreSQL's predefined data/maintenance roles are separate from API roles.
do $$
declare
  r record;
  t record;
  admin boolean;
  reader boolean;
  writer boolean;
begin
  for r in select oid,rolname from pg_roles loop
    admin := r.rolname in ('postgres','supabase_admin');
    reader := admin or r.rolname in ('pg_read_all_data','supabase_etl_admin','supabase_read_only_user');
    writer := admin or r.rolname='pg_write_all_data';
    if has_schema_privilege(r.oid,'pf_internal','USAGE') <> (reader or writer)
      or has_schema_privilege(r.oid,'pf_internal','CREATE') <> admin
      or has_schema_privilege(r.oid,'public','CREATE') <> (admin or r.rolname='pg_database_owner')
      or exists (select from pg_proc where pronamespace='pf_internal'::regnamespace
        and has_function_privilege(r.oid,oid,'EXECUTE') <>
          (admin or (r.rolname='authenticated' and proname in ('is_active_owner','write_account'))))
      or exists (select from pg_proc where oid in (
        'public.read_accounts(uuid)'::regprocedure,'public.create_account(uuid,jsonb)'::regprocedure,
        'public.update_account(uuid,jsonb)'::regprocedure,'public.archive_account(uuid,jsonb)'::regprocedure,
        'pf_internal.write_account(text,uuid,jsonb)'::regprocedure)
        and (proowner <> 'postgres'::regrole or proconfig is distinct from array['search_path=""']
          or prosecdef <> (pronamespace='pf_internal'::regnamespace)
          or prorettype <> 'jsonb'::regtype
          or exists(select from aclexplode(proacl) where grantee=0)
          or has_function_privilege(r.oid,oid,'EXECUTE') <> (admin or r.rolname='authenticated')
          or (not admin and has_function_privilege(r.oid,oid,'EXECUTE WITH GRANT OPTION'))))
    then raise exception 'PF_TEST_role_surface_%',r.rolname; end if;
    for t in select oid,relname from pg_class where relnamespace='public'::regnamespace and relkind='r' loop
      if has_any_column_privilege(r.oid,t.oid,'SELECT') <> (reader or
        (r.rolname='authenticated' and t.relname not in ('ai_usage','operation_requests','audit_log','backup_history')))
        or has_any_column_privilege(r.oid,t.oid,'INSERT,UPDATE') <> writer
        or has_table_privilege(r.oid,t.oid,'DELETE') <> writer
        or has_any_column_privilege(r.oid,t.oid,'REFERENCES') <> admin
        or has_table_privilege(r.oid,t.oid,'TRIGGER,TRUNCATE') <> admin
        or has_table_privilege(r.oid,t.oid,'MAINTAIN') <> (admin or r.rolname='pg_maintain')
      then raise exception 'PF_TEST_effective_%_%',r.rolname,t.relname; end if;
    end loop;
  end loop;
end
$$;
