-- TL-008-01. Exercise both trigger paths with valid writes, then verify
-- that a rejected statement left no changes. The caller rolls back all rows.
do $$
declare
  owner_id uuid := gen_random_uuid();
  account_key uuid := gen_random_uuid();
  blocked boolean := current_setting('transaction_isolation') in ('repeatable read', 'serializable');
begin
  insert into auth.users(id) values (owner_id);
  insert into public.profiles(id,display_name) values (owner_id,'Test');
  update auth.users set raw_app_meta_data='{"personal_finance_owner":true}',is_anonymous=false where id=owner_id;
  insert into auth.sessions(id,user_id,created_at,updated_at) values(account_key,owner_id,now(),now());
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'session_id',account_key,
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  begin
    perform public.initialize_categories();
    if current_setting('transaction_isolation') <> 'read committed' then raise exception 'PF_TEST_category_isolation'; end if;
  exception when sqlstate '25000' then
    if current_setting('transaction_isolation') = 'read committed' then raise; end if;
  end;
  begin
    perform public.resolve_transaction(gen_random_uuid(),jsonb_build_object('owner',owner_id));
    if current_setting('transaction_isolation') <> 'read committed' then raise exception 'PF_TEST_manual_isolation'; end if;
  exception when sqlstate '25000' then
    if current_setting('transaction_isolation') = 'read committed' then raise; end if;
  end;
  insert into public.accounts(id,user_id,name,type,currency_code)
    values (account_key,owner_id,'Test','bank','EUR');

  begin
    update public.accounts set type='cash' where id=account_key;
    if blocked then raise exception 'PF_TEST_parent_accepted'; end if;
  exception when sqlstate '25000' then
    if not blocked then raise; end if;
  end;
  if not exists (select from public.accounts where id=account_key
      and type = case when blocked then 'bank' else 'cash' end) then
    raise exception 'PF_TEST_parent_state';
  end if;

  begin
    insert into public.transactions(user_id,type,to_account_id,to_amount,to_amount_eur,fx_status,source,operation_date)
      values (owner_id,'opening',account_key,1,1,'complete','manual',date '2026-01-10');
    if blocked then raise exception 'PF_TEST_transaction_accepted'; end if;
  exception when sqlstate '25000' then
    if not blocked then raise; end if;
  end;
  if exists (select from public.transactions where to_account_id=account_key) = blocked then
    raise exception 'PF_TEST_transaction_state';
  end if;
end
$$;
