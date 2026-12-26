-- The unique request row serializes submission and recovery even if the
-- original HTTP request arrives after recovery. No financial draft on disk.
create function pf_internal.manual_transaction(request_key uuid,payload jsonb,recover boolean) returns jsonb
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
      or (req.result->>'manual_transaction' in ('saved','not_saved')) is not true then
      raise exception 'payload_conflict';
    end if;
    return req.result;
  end if;
  if recover then return result_data; end if;

  if (kind in ('income','expense')) is not true then raise exception 'invalid_type'; end if;
  if jsonb_typeof(payload->'amount') <> 'string'
    or payload->>'amount' !~ '^(0|[1-9][0-9]{0,15})([.][0-9]{1,2})?$' then
    raise exception 'invalid_amount';
  end if;
  amount := (payload->>'amount')::numeric;
  if amount<=0 then raise exception 'invalid_amount'; end if;
  if jsonb_typeof(payload->'description') not in ('string','null') or length(note)>500 then
    raise exception 'invalid_description';
  end if;
  if (payload->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true then raise exception 'invalid_date'; end if;
  day := (payload->>'date')::date;

  -- DEV-013 fill_fx holds FX before touching accounts. DEV-014 serializes
  -- tree writes on the profile. Never wait for FX while holding an account.
  perform pg_advisory_xact_lock(13,1);
  perform from public.profiles where id=owner_id for no key update;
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
  update public.operation_requests set result=result_data,completed_at=clock_timestamp()
    where user_id=owner_id and id=req.id;
  return result_data;
end $$;

create function public.create_transaction(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.manual_transaction(request_key,payload,false);
create function public.resolve_transaction(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.manual_transaction(request_key,payload,true);

revoke all on function public.create_transaction(uuid,jsonb),public.resolve_transaction(uuid,jsonb),
  pf_internal.manual_transaction(uuid,jsonb,boolean) from public,anon,authenticated,service_role,authenticator;
grant execute on function public.create_transaction(uuid,jsonb),public.resolve_transaction(uuid,jsonb),
  pf_internal.manual_transaction(uuid,jsonb,boolean) to authenticated;
