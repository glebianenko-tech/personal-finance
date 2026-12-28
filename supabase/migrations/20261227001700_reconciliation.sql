-- Bind references at creation. Callers need no USAGE on pf_internal.
create function pf_internal.accounts_at(account_id uuid, as_of date) returns jsonb
language sql stable security invoker set search_path = ''
return case when pf_internal.is_active_owner() then (
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'snapshot', to_jsonb(a) - array['id','user_id','created_at'],
    'balance', case when as_of is null then round(coalesce(h.balance,0),2)::text else coalesce(h.balance,0)::text end,
    'history', h.history, 'future', coalesce(h.future,false),
    'opening', h.opening
  ) order by a.institution,a.name,a.currency_code,a.id),'[]'::jsonb)
  from public.accounts a
  cross join lateral (
    select count(*) > 0 as history,
      bool_or(t.deleted_at is null and t.operation_date > d.today) as future,
      sum(case when t.to_account_id = a.id then t.to_amount else -t.from_amount end)
        filter (where t.deleted_at is null and t.operation_date <= coalesce(as_of,d.today)) as balance,
      (jsonb_agg(jsonb_build_object('date',t.operation_date,
        'amount',round(coalesce(t.to_amount,-t.from_amount),2)::text,
        'eur',coalesce(t.to_amount_eur,-t.from_amount_eur)::text))
        filter (where account_id is not null and t.type='opening' and t.deleted_at is null))->0 as opening
    from public.transactions t
    cross join (select (statement_timestamp() at time zone 'Europe/Nicosia')::date as today) d
    where t.user_id=a.user_id and a.id in (t.from_account_id,t.to_account_id)
  ) h
  where a.user_id=auth.uid() and (account_id is null or a.id=account_id)
    and a.type in ('bank','cash','wallet','savings')
) end;


create or replace function public.read_accounts(account_id uuid default null) returns jsonb
language sql stable security invoker set search_path = ''
return pf_internal.accounts_at(account_id,null);

-- The same snapshot is computed again in a fresh statement after the writer locks.
create function pf_internal.reconciliation(payload jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  fields text[] := array['owner','type','account','expected','actual','date'];
  account_id uuid;
  item jsonb;
  today date := (statement_timestamp() at time zone 'Europe/Nicosia')::date;
  day date;
  balance numeric;
  delta numeric;
  euros numeric(20,2);
  rate public.exchange_rates;
  revision text;
begin
  if owner_id is null or pf_internal.is_active_owner() is not true then
    raise insufficient_privilege using message='session_required';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or not (payload ?& fields) or payload-fields <> '{}'
    or payload->>'owner' is distinct from owner_id::text or payload->>'type' is distinct from 'adjustment'
    then raise exception 'invalid_request'; end if;
  if jsonb_typeof(payload->'actual') is distinct from 'string' or
    payload->>'actual' !~ '^-?(0|[1-9][0-9]{0,15})([.][0-9]{1,2})?$' then raise exception 'invalid_amount'; end if;
  if (payload->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true then raise exception 'invalid_date'; end if;
  day := (payload->>'date')::date;
  if day>today then raise exception 'future_date'; end if;
  account_id := (payload->>'account')::uuid;
  if account_id is null then raise exception 'invalid_request'; end if;
  item := pf_internal.accounts_at(account_id,day)->0;
  if item is null or item->'snapshot' is distinct from payload->'expected'
    or item#>>'{snapshot,archived_at}' is not null then raise exception 'stale_account'; end if;
  if (item#>>'{opening,date}')::date>day then raise exception 'before_opening'; end if;
  balance := (item->>'balance')::numeric;
  delta := (payload->>'actual')::numeric-balance;
  if delta<>round(delta,2) or abs(delta)>=1e16 then raise exception 'invalid_difference'; end if;
  if delta=0 or item#>>'{snapshot,currency_code}'='EUR' then
    euros := abs(delta);
  else
    rate := pf_internal.fx_rate(item#>>'{snapshot,currency_code}',day);
    euros := round(abs(delta)*rate.rate_to_eur,2);
  end if;
  -- Include later movements too. They affect the impact of a backdated adjustment.
  select encode(sha256(convert_to(jsonb_build_array(payload,rate.id,
    jsonb_agg(array[t.id::text,t.version::text] order by t.id))::text,'UTF8')),'hex')
    into revision from public.transactions t where t.user_id=owner_id and t.deleted_at is null
      and account_id in (t.from_account_id,t.to_account_id);
  return jsonb_build_object('balance',round(balance,2)::text,'difference',round(delta,2)::text,
    'eur',euros::text,'revision',revision,'today',today);
end $$;

create function public.preview_reconciliation(payload jsonb) returns jsonb
language sql stable security invoker set search_path = ''
return pf_internal.reconciliation(payload);

create function pf_internal.record_adjustment(owner_id uuid,request_id uuid,payload jsonb,day date)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  a public.accounts;
  t public.transactions;
  preview jsonb;
  delta numeric;
  euros numeric;
  rate_id uuid;
begin
  select * into a from public.accounts where user_id=owner_id and id=(payload->>'account')::uuid
    and archived_at is null and type in ('bank','cash','wallet','savings') for no key update;
  if not found then raise exception 'stale_account'; end if;
  preview := pf_internal.reconciliation(payload-'preview');
  if preview is distinct from payload->'preview' then raise exception 'stale_preview'; end if;
  delta := (preview->>'difference')::numeric;
  euros := (preview->>'eur')::numeric;
  if delta<>0 then
    if a.currency_code<>'EUR' then rate_id := (pf_internal.fx_rate(a.currency_code,day)).id; end if;
    insert into public.transactions(user_id,type,operation_date,source,fx_status,
      from_account_id,from_amount,from_fx_rate_id,from_amount_eur,to_account_id,to_amount,to_fx_rate_id,to_amount_eur)
    values(owner_id,'adjustment',day,'manual',case when euros is null then 'missing' else 'complete' end,
      case when delta<0 then a.id end,case when delta<0 then -delta end,
      case when delta<0 then rate_id end,case when delta<0 then euros end,
      case when delta>0 then a.id end,case when delta>0 then delta end,
      case when delta>0 then rate_id end,case when delta>0 then euros end)
    returning * into t;
    insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,new_data)
      values(owner_id,request_id,'transactions',t.id,'create',pf_internal.fx_snapshot(t) ||
        jsonb_build_object('balance',preview->'balance','actual',payload->'actual'));
  end if;
  return jsonb_build_object('manual_transaction',case when delta=0 then 'unchanged' else 'saved' end,
    'id',t.id,'account',a.id,'currency',a.currency_code,'type','adjustment','date',day,
    'actual',payload->'actual','preview',preview);
end $$;

revoke all on function pf_internal.accounts_at(uuid,date),pf_internal.reconciliation(jsonb),
  public.preview_reconciliation(jsonb),pf_internal.record_adjustment(uuid,uuid,jsonb,date)
  from public,anon,authenticated,service_role,authenticator;
grant execute on function pf_internal.accounts_at(uuid,date),pf_internal.reconciliation(jsonb),
  public.preview_reconciliation(jsonb) to authenticated;

create or replace function pf_internal.manual_transaction(request_key uuid,payload jsonb,recover boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  req public.operation_requests;
  digest text;
  result_data jsonb;
  a public.accounts;
  r public.exchange_rates;
  t public.transactions;
  fields text[] := array['owner','account','currency','category','version','type','amount','date','description'];
  kind text := payload->>'type';
  note text := payload->>'description';
  day date;
  amount numeric;
  euros numeric;
begin
  if owner_id is null or pf_internal.is_active_owner() is not true then
    raise insufficient_privilege using message='session_required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'isolation' using errcode='25000';
  end if;
  if request_key is null or recover is null or jsonb_typeof(payload) is distinct from 'object'
    or payload->>'owner' is distinct from owner_id::text then raise exception 'invalid_request'; end if;

  if kind='adjustment' then
    fields:=array['owner','type','account','expected','actual','date','preview'];
  elsif kind='transfer' then
    fields:=array['owner','type','account','expected','amount','toAccount','toExpected','toAmount','fee','date','description'];
  end if;
  if recover then
    if payload - 'owner' <> '{}' then raise exception 'invalid_request'; end if;
    result_data := '{"manual_transaction":"not_saved"}';
  elsif not (payload ?& fields) or payload - fields <> '{}' then
    raise exception 'invalid_request';
  end if;
  digest := encode(sha256(convert_to(jsonb_build_array('manual_transaction',recover,payload)::text,'UTF8')),'hex');
  insert into public.operation_requests(user_id,idempotency_key,payload_hash,result,completed_at)
    values(owner_id,request_key,digest,result_data,case when recover then clock_timestamp() end)
    on conflict (user_id,idempotency_key) do nothing returning * into req;
  if not found then
    select * into strict req from public.operation_requests
      where user_id=owner_id and idempotency_key=request_key;
    if req.completed_at is null or req.result is null then raise exception 'incomplete_request'; end if;
    if (not recover and req.payload_hash<>digest)
      or (req.result->>'manual_transaction' in ('saved','not_saved','unchanged')) is not true then
      raise exception 'payload_conflict';
    end if;
    return req.result;
  end if;
  if recover then return result_data; end if;

  if kind<>'adjustment' or kind is null then
    if (kind in ('income','expense','transfer')) is not true then raise exception 'invalid_type'; end if;
    amount:=pf_internal.manual_amount(payload->'amount');
    if jsonb_typeof(payload->'description') not in ('string','null') or length(note)>500 then
      raise exception 'invalid_description';
    end if;
  end if;
  if (payload->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true then raise exception 'invalid_date'; end if;
  day := (payload->>'date')::date;

  -- DEV-013 fill_fx holds FX before touching accounts. DEV-014 serializes
  -- tree writes on the profile. Never wait for FX while holding an account.
  perform pg_advisory_xact_lock(13,1);
  perform from public.profiles where id=owner_id for no key update;
  if kind='adjustment' then
    result_data:=pf_internal.record_adjustment(owner_id,req.id,payload,day);
  elsif kind='transfer' then
    result_data:=pf_internal.record_transfer(owner_id,req.id,payload,day);
  else
    select * into a from public.accounts where user_id=owner_id and id=(payload->>'account')::uuid
      and archived_at is null and type in ('bank','cash','wallet','savings') for no key update;
    if not found or a.currency_code is distinct from payload->>'currency' then raise exception 'stale_account'; end if;
    perform from public.categories where user_id=owner_id and id=(payload->>'category')::uuid
      and type=kind and archived_at is null and to_jsonb(version)=payload->'version' for share;
    if not found then raise exception 'stale_category'; end if;
    if exists(select from public.transactions where user_id=owner_id and type='opening' and deleted_at is null
      and a.id in (from_account_id,to_account_id) and operation_date>day) then raise exception 'before_opening'; end if;

    if a.currency_code='EUR' then
      euros := round(amount,2);
    else
      r := pf_internal.fx_rate(a.currency_code,day);
      euros := round(amount*r.rate_to_eur,2);
    end if;
    insert into public.transactions(user_id,type,category_id,operation_date,description,source,fx_status,
      from_account_id,from_amount,from_fx_rate_id,from_amount_eur,to_account_id,to_amount,to_fx_rate_id,to_amount_eur)
    values(owner_id,kind,(payload->>'category')::uuid,day,nullif(btrim(note),''),'manual',
      case when euros is null then 'missing' else 'complete' end,
      case when kind='expense' then a.id end,case when kind='expense' then amount end,
      case when kind='expense' then r.id end,case when kind='expense' then euros end,
      case when kind='income' then a.id end,case when kind='income' then amount end,
      case when kind='income' then r.id end,case when kind='income' then euros end)
      returning * into t;
    insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,new_data)
      values(owner_id,req.id,'transactions',t.id,'create',pf_internal.fx_snapshot(t));
    result_data := jsonb_build_object('manual_transaction','saved','id',t.id,'account',a.id,
      'type',kind,'date',day,'amount',round(amount,2)::text,'currency',a.currency_code,'eur',euros::text);
  end if;
  update public.operation_requests set result=result_data,completed_at=clock_timestamp()
    where user_id=owner_id and id=req.id;
  return result_data;
end $$;
