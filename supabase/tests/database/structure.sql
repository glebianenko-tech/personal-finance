-- No app grants, including inherited column grants. PUBLIC is the ACL grantee 0.
do $$
declare
  t record;
  client text;
  privilege text;
  field text;
  obj text;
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
     or exists (select from pg_policies where schemaname='public')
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

  for t in select * from pg_class where relnamespace='public'::regnamespace and relkind='r' loop
    if not t.relrowsecurity or exists (select from aclexplode(t.relacl) where grantee=0)
      or exists (select from pg_attribute a cross join lateral aclexplode(a.attacl) acl
                 where a.attrelid=t.oid and acl.grantee=0)
    then raise exception 'PF_TEST_public_%',t.relname; end if;
    foreach client in array array['anon','authenticated','service_role'] loop
      foreach privilege in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] loop
        if has_table_privilege(client,t.oid,privilege) then raise exception 'PF_TEST_table_%_%_%',client,t.relname,privilege; end if;
      end loop;
      if has_any_column_privilege(client,t.oid,'SELECT,INSERT,UPDATE,REFERENCES') then
        raise exception 'PF_TEST_columns_%_%',client,t.relname;
      end if;
      if has_schema_privilege(client,'pf_internal','USAGE,CREATE') or exists (
        select from pg_proc where pronamespace='pf_internal'::regnamespace
        and (prosecdef or has_function_privilege(client,oid,'EXECUTE'))
      ) then raise exception 'PF_TEST_functions_%',client; end if;
      execute format('set local role %I',client);
      foreach field in array array['select * from %s limit 0','insert into %s default values',
        'update %s set %I=default where false','delete from %s where false'] loop
        begin
          execute format(field,t.oid::regclass,(select attname from pg_attribute where attrelid=t.oid and attnum=1));
          raise exception 'PF_TEST_role_%_%',client,t.relname;
        exception when insufficient_privilege then null;
        end;
      end loop;
      reset role;
    end loop;
  end loop;
end
$$;
