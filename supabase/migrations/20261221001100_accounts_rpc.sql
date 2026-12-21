-- Bind references at creation. Callers need no USAGE on pf_internal.
create function public.read_accounts(account_id uuid default null) returns jsonb
language sql stable security invoker set search_path = ''
return case when pf_internal.is_active_owner() then (
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'snapshot', to_jsonb(a) - array['id','user_id','created_at'],
    'balance', round(coalesce(h.balance,0),2)::text,
    'history', h.history, 'future', coalesce(h.future,false),
    'opening', h.opening
  ) order by a.institution,a.name,a.currency_code,a.id),'[]'::jsonb)
  from public.accounts a
  cross join lateral (
    select count(*) > 0 as history,
      bool_or(t.deleted_at is null and t.operation_date > d.today) as future,
      sum(case when t.to_account_id = a.id then t.to_amount else -t.from_amount end)
        filter (where t.deleted_at is null and t.operation_date <= d.today) as balance,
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

create function pf_internal.write_account(cmd text, request_key uuid, payload jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  digest text;
  req public.operation_requests;
  a public.accounts;
  prior jsonb;
  fields jsonb := payload->'fields';
  opening public.transactions;
  amount numeric;
  euros numeric;
  day date;
  current_state jsonb;
  response jsonb;
begin
  if owner_id is null or pf_internal.is_active_owner() is not true then
    raise insufficient_privilege using message='session_required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'isolation' using errcode='25000';
  end if;
  if request_key is null or jsonb_typeof(payload) is distinct from 'object'
    or cmd is null or cmd not in ('create','update','archive') then
    raise exception 'invalid_request';
  end if;

  digest := encode(sha256(convert_to(jsonb_build_array(cmd,payload)::text,'UTF8')),'hex');
  insert into public.operation_requests(user_id,idempotency_key,payload_hash)
    values(owner_id,request_key,digest) on conflict (user_id,idempotency_key) do nothing
    returning * into req;
  if not found then
    -- A concurrent winner is visible in a fresh READ COMMITTED statement.
    select * into strict req from public.operation_requests
      where user_id=owner_id and idempotency_key=request_key;
    if req.payload_hash <> digest then raise exception 'payload_conflict'; end if;
    if req.completed_at is null or req.result is null then raise exception 'incomplete_request'; end if;
    return req.result;
  end if;

  if cmd <> 'create' then
    select * into a from public.accounts
      where user_id=owner_id and id=(payload->>'id')::uuid
        and type in ('bank','cash','wallet','savings') for no key update;
    if not found then raise exception 'unavailable'; end if;
    prior := to_jsonb(a) - array['id','user_id','created_at'];
    if prior is distinct from payload->'expected' or a.archived_at is not null then
      raise exception 'stale_account';
    end if;
    current_state := public.read_accounts(a.id)->0;
    if current_state is null then raise insufficient_privilege using message='session_required'; end if;
  end if;

  if cmd <> 'archive' then
    if jsonb_typeof(fields) is distinct from 'object'
      or not (fields ?& array['name','institution','type','currency_code','description'])
      or fields - array['name','institution','type','currency_code','description'] <> '{}'
      or jsonb_typeof(fields->'name') <> 'string' or fields->>'name' !~ '[^[:space:]]'
      or length(fields->>'name') > 150 or length(fields->>'institution') > 150
      or jsonb_typeof(fields->'institution') not in ('string','null')
      or jsonb_typeof(fields->'description') not in ('string','null')
      or (fields->>'type' in ('bank','cash','wallet','savings')) is not true
      or (fields->>'currency_code' in ('EUR','USD','RUB')) is not true then
      raise exception 'invalid_fields';
    end if;
    perform from public.currencies where code=fields->>'currency_code' and is_active for share;
    if not found then raise exception 'invalid_currency'; end if;
  end if;

  if cmd='create' then
    if payload - array['fields','amount','date'] <> '{}'
      or jsonb_typeof(payload->'amount') is distinct from 'string'
      or payload->>'amount' !~ '^-?(0|[1-9][0-9]{0,15})([.][0-9]{1,2})?$' then
      raise exception 'invalid_amount';
    end if;
    if jsonb_typeof(payload->'date') is distinct from 'string'
      or payload->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'invalid_date'; end if;
    day := (payload->>'date')::date;
    if day > (statement_timestamp() at time zone 'Europe/Nicosia')::date then raise exception 'future_date'; end if;
    amount := (payload->>'amount')::numeric;
    insert into public.accounts(user_id,name,type,currency_code,institution,description)
      values(owner_id,btrim(fields->>'name'),fields->>'type',fields->>'currency_code',
        fields->>'institution',fields->>'description') returning * into a;
    if amount <> 0 then
      if a.currency_code='EUR' then euros := abs(amount); end if;
      insert into public.transactions(user_id,type,operation_date,source,fx_status,
        from_account_id,from_amount,from_amount_eur,to_account_id,to_amount,to_amount_eur)
      values(owner_id,'opening',day,'manual',case when euros is null then 'missing' else 'complete' end,
        case when amount<0 then a.id end,case when amount<0 then -amount end,case when amount<0 then euros end,
        case when amount>0 then a.id end,case when amount>0 then amount end,case when amount>0 then euros end)
      returning * into opening;
      insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,new_data)
        values(owner_id,req.id,'transactions',opening.id,'create',to_jsonb(opening) || jsonb_build_object(
          'to_amount',opening.to_amount::text,'from_amount',opening.from_amount::text,
          'to_amount_eur',opening.to_amount_eur::text,'from_amount_eur',opening.from_amount_eur::text));
    end if;
  elsif cmd='update' then
    if payload - array['id','expected','fields'] <> '{}' then raise exception 'invalid_request'; end if;
    if (current_state->>'history')::boolean and
      (a.currency_code <> fields->>'currency_code' or a.type <> fields->>'type') then
      raise exception 'account_history';
    end if;
    update public.accounts set name=btrim(fields->>'name'), type=fields->>'type',
      currency_code=fields->>'currency_code',institution=fields->>'institution',description=fields->>'description'
      where user_id=owner_id and id=a.id returning * into a;
  else
    if payload - array['id','expected'] <> '{}' then raise exception 'invalid_request'; end if;
    if (current_state->>'future')::boolean then raise exception 'future_movements'; end if;
    if (current_state->>'balance')::numeric <> 0 then raise exception 'nonzero_balance'; end if;
    update public.accounts set archived_at=clock_timestamp()
      where user_id=owner_id and id=a.id returning * into a;
  end if;

  insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,old_data,new_data)
    values(owner_id,req.id,'accounts',a.id,cmd,prior,to_jsonb(a) - array['id','user_id','created_at']);
  response := public.read_accounts(a.id)->0;
  if response is null then raise insufficient_privilege using message='session_required'; end if;
  update public.operation_requests set result=response, completed_at=clock_timestamp()
    where user_id=owner_id and id=req.id;
  return response;
end
$$;

create function public.create_account(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.write_account('create',request_key,payload);
create function public.update_account(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.write_account('update',request_key,payload);
create function public.archive_account(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.write_account('archive',request_key,payload);

revoke all on function public.read_accounts(uuid), public.create_account(uuid,jsonb),
  public.update_account(uuid,jsonb), public.archive_account(uuid,jsonb),
  pf_internal.write_account(text,uuid,jsonb) from public, anon, authenticated, service_role, authenticator;
grant execute on function public.read_accounts(uuid), public.create_account(uuid,jsonb),
  public.update_account(uuid,jsonb), public.archive_account(uuid,jsonb),
  pf_internal.write_account(text,uuid,jsonb) to authenticated;
