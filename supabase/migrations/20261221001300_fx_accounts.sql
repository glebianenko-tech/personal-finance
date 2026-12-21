-- The existing create_account RPC consumes INSERT ... RETURNING for its audit.
-- Restrict this hook to new, manual opening balances with no conversion.
create function pf_internal.price_opening() returns trigger
language plpgsql set search_path = '' as $$
declare
  code text;
  r public.exchange_rates;
begin
  perform pg_advisory_xact_lock(13,1);
  select currency_code into strict code from public.accounts
    where user_id=new.user_id and id=coalesce(new.from_account_id,new.to_account_id);
  r := pf_internal.fx_rate(code,new.operation_date);
  if r.id is not null then
    if new.from_account_id is not null then
      new.from_fx_rate_id := r.id;
      new.from_amount_eur := round(new.from_amount*r.rate_to_eur,2);
    else
      new.to_fx_rate_id := r.id;
      new.to_amount_eur := round(new.to_amount*r.rate_to_eur,2);
    end if;
    new.fx_status := 'complete';
  end if;
  return new;
end $$;
create trigger price_opening before insert on public.transactions for each row
  when (new.type='opening' and new.source='manual' and new.fx_status='missing'
    and new.from_fx_rate_id is null and new.to_fx_rate_id is null
    and new.from_amount_eur is null and new.to_amount_eur is null)
  execute function pf_internal.price_opening();

create function pf_internal.fx_quote(r public.exchange_rates) returns jsonb
language sql stable set search_path = ''
return case when r.id is not null then jsonb_build_object('id',r.id,'date',r.rate_date,
  'value',r.rate_to_eur::text,'source',r.source,'received',r.fetched_at) end;

create function pf_internal.account_overview(account_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (statement_timestamp() at time zone 'Europe/Nicosia')::date;
  deadline timestamptz := (today + time '04:15') at time zone 'UTC';
  job pf_internal.fx_runs;
  state text;
begin
  if auth.uid() is null or pf_internal.is_active_owner() is not true then return null; end if;
  select * into job from pf_internal.fx_runs order by day desc limit 1;
  state := case
    when job.day is distinct from today then
      case when statement_timestamp()>=deadline then 'missed' else 'waiting' end
    when job.completed_at is null and job.queued_at<statement_timestamp()-interval '10 minutes' then 'expired'
    else job.outcome end;
  return (
    with quotes as materialized (
      select c.code,r.rate_to_eur,pf_internal.fx_quote(r) as quote,
        coalesce(r.rate_date<today and (r.rate_date<today-1 or statement_timestamp()>=deadline
          or state not in ('waiting','queued','running')),false) as stale
      from (values ('USD'),('RUB')) c(code)
      cross join lateral pf_internal.fx_rate(c.code,today) r
    ), rows as (
      select item, n, item#>>'{snapshot,archived_at}' is null as active,
        case when item#>>'{snapshot,currency_code}'='EUR' or (item->>'balance')::numeric=0
          then (item->>'balance')::numeric else round((item->>'balance')::numeric*q.rate_to_eur,2) end eur,
        pf_internal.fx_quote(h) historical
      from jsonb_array_elements(public.read_accounts(account_id)) with ordinality as a(item,n)
      left join quotes q on q.code=item#>>'{snapshot,currency_code}'
      left join public.transactions t on account_id is not null and t.user_id=auth.uid()
        and t.type='opening' and t.deleted_at is null and account_id in (t.from_account_id,t.to_account_id)
      left join public.exchange_rates h on h.id=coalesce(t.from_fx_rate_id,t.to_fx_rate_id)
    )
    select jsonb_build_object(
      'accounts',coalesce(jsonb_agg(item || jsonb_build_object('eur',eur::text,'historical',historical)
        order by n),'[]'::jsonb),
      'total',case when count(*) filter(where active and eur is null)=0
        then coalesce(sum(eur) filter(where active),0.00)::text end,
      'known',case when bool_or(active and eur is not null and (item->>'balance')::numeric<>0)
        then (sum(eur) filter(where active))::text end,
      'rates',(select jsonb_object_agg(code,jsonb_build_object('quote',quote,'stale',stale)) from quotes),
      'state',state,'attempt',job.queued_at,
      'outcome',case when job.completed_at is null and job.queued_at<statement_timestamp()-interval '10 minutes'
        then 'expired' else job.outcome end,'eol',job.eol_at
    ) from rows
  );
end $$;

-- Pending sides are selected by authenticated owner and operation, never by client-supplied amounts.
create function pf_internal.pending_fx() returns jsonb
language sql stable security definer set search_path = ''
return case when pf_internal.is_active_owner() and auth.uid() is not null then (
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',t.id,'version',t.version,'side',s.side,'date',t.operation_date,'name',a.name,
    'amount',round(s.amount,2)::text,'currency',a.currency_code,
    'quote',pf_internal.fx_quote(r),'eur',round(s.amount*r.rate_to_eur,2)::text
  ) order by t.operation_date,t.id,s.side),'[]'::jsonb)
  from public.transactions t
  cross join lateral (values
    ('from',t.from_account_id,t.from_amount,t.from_amount_eur),
    ('to',t.to_account_id,t.to_amount,t.to_amount_eur)
  ) s(side,account_id,amount,eur)
  join public.accounts a on a.user_id=t.user_id and a.id=s.account_id
  cross join lateral pf_internal.fx_rate(a.currency_code,t.operation_date) r
  where t.user_id=auth.uid() and t.deleted_at is null and s.eur is null and a.currency_code in ('USD','RUB')
) end;

create function pf_internal.fx_snapshot(t public.transactions) returns jsonb
language sql stable set search_path = ''
return to_jsonb(t) || jsonb_build_object('from_amount',t.from_amount::text,'to_amount',t.to_amount::text,
  'from_amount_eur',t.from_amount_eur::text,'to_amount_eur',t.to_amount_eur::text);

create function pf_internal.fill_fx(owner_id uuid, request_id uuid, items jsonb) returns integer
language plpgsql set search_path = '' as $$
declare
  entry record;
  part jsonb;
  t public.transactions;
  before_data jsonb;
  r public.exchange_rates;
  is_from boolean;
  changed integer := 0;
begin
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 100 then
    raise exception 'invalid_request';
  end if;
  for entry in select (value->>'id')::uuid id,jsonb_agg(value) parts
    from jsonb_array_elements(items) group by 1 order by 1
  loop
    select * into t from public.transactions
      where user_id=owner_id and id=entry.id and deleted_at is null for update;
    if not found then raise exception 'stale_fx'; end if;
    before_data := pf_internal.fx_snapshot(t);
    for part in select value from jsonb_array_elements(entry.parts) loop
      if part->'version' is distinct from to_jsonb(t.version)
        or (part->>'side' in ('from','to')) is not true
        or part - array['id','version','side','rate'] <> '{}' then raise exception 'stale_fx'; end if;
      is_from := part->>'side'='from';
      if (case when is_from then t.from_amount_eur else t.to_amount_eur end) is not null
        then raise exception 'stale_fx'; end if;
      select x.* into r from public.accounts a
        cross join lateral pf_internal.fx_rate(a.currency_code,t.operation_date) x
        where a.user_id=owner_id and a.id=case when is_from then t.from_account_id else t.to_account_id end;
      if r.id is null or part->>'rate' is distinct from r.id::text then raise exception 'stale_fx'; end if;
      if is_from then
        t.from_fx_rate_id := r.id;
        t.from_amount_eur := round(t.from_amount*r.rate_to_eur,2);
      else
        t.to_fx_rate_id := r.id;
        t.to_amount_eur := round(t.to_amount*r.rate_to_eur,2);
      end if;
    end loop;
    update public.transactions set from_fx_rate_id=t.from_fx_rate_id,to_fx_rate_id=t.to_fx_rate_id,
      from_amount_eur=t.from_amount_eur,to_amount_eur=t.to_amount_eur,
      fx_status=case when num_nonnulls(t.from_amount_eur,t.to_amount_eur)=num_nonnulls(t.from_account_id,t.to_account_id)
        then 'complete' else 'partial' end,version=t.version+1,updated_at=clock_timestamp()
      where user_id=owner_id and id=entry.id returning * into strict t;
    insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,old_data,new_data)
      values(owner_id,request_id,'transactions',t.id,'update',before_data,pf_internal.fx_snapshot(t));
    changed := changed+1;
  end loop;
  return changed;
end $$;

create function pf_internal.write_fx(cmd text,request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  req public.operation_requests;
  digest text;
  r public.exchange_rates;
  code text := payload->>'currency';
  day date;
  price numeric;
  response jsonb;
begin
  if owner_id is null or pf_internal.is_active_owner() is not true then
    raise insufficient_privilege using message='session_required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'isolation' using errcode='25000';
  end if;
  if request_key is null or jsonb_typeof(payload) is distinct from 'object' then raise exception 'invalid_request'; end if;
  digest := encode(sha256(convert_to(jsonb_build_array(cmd,payload)::text,'UTF8')),'hex');
  insert into public.operation_requests(user_id,idempotency_key,payload_hash)
    values(owner_id,request_key,digest) on conflict (user_id,idempotency_key) do nothing returning * into req;
  if not found then
    select * into strict req from public.operation_requests where user_id=owner_id and idempotency_key=request_key;
    if req.payload_hash<>digest then raise exception 'payload_conflict'; end if;
    if req.completed_at is null or req.result is null then raise exception 'incomplete_request'; end if;
    return req.result;
  end if;
  perform pg_advisory_xact_lock(13,1);
  if cmd='manual_rate' then
    if (code in ('USD','RUB') and jsonb_typeof(payload->'value')='string'
      and payload->>'value' ~ '^(0|[1-9][0-9]{0,11})([.][0-9]{1,12})?$'
      and payload->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and payload-array['currency','value','date']='{}') is not true then raise exception 'invalid_rate'; end if;
    day := (payload->>'date')::date;
    price := (payload->>'value')::numeric;
    if day>(statement_timestamp() at time zone 'Europe/Nicosia')::date or price<=0 then raise exception 'invalid_rate'; end if;
    r := pf_internal.fx_rate(code,day);
    if r.rate_date=day then
      if r.source<>'manual' or r.rate_to_eur<>price then raise exception 'rate_conflict'; end if;
    else
      insert into public.exchange_rates(currency_code,rate_date,rate_to_eur,source)
        values(code,day,price,'manual') returning * into r;
      insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,new_data)
        values(owner_id,req.id,'exchange_rates',r.id,'create',pf_internal.fx_quote(r)||jsonb_build_object('currency',code));
    end if;
    response := jsonb_build_object('id',r.id);
  elsif cmd='complete_fx' and payload-'items'='{}' then
    response := jsonb_build_object('changed',pf_internal.fill_fx(owner_id,req.id,payload->'items'));
  else raise exception 'invalid_request';
  end if;
  update public.operation_requests set result=response,completed_at=clock_timestamp() where id=req.id;
  return response;
end $$;

create function public.read_account_overview(account_id uuid default null) returns jsonb
language sql stable security invoker set search_path = ''
return pf_internal.account_overview(account_id);
create function public.read_pending_fx() returns jsonb
language sql stable security invoker set search_path = ''
return pf_internal.pending_fx();
create function public.add_manual_rate(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.write_fx('manual_rate',request_key,payload);
create function public.complete_missing_fx(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.write_fx('complete_fx',request_key,payload);

revoke all on function pf_internal.price_opening(),pf_internal.fx_quote(public.exchange_rates),
  pf_internal.fx_snapshot(public.transactions),pf_internal.fill_fx(uuid,uuid,jsonb),
  pf_internal.account_overview(uuid),pf_internal.pending_fx(),pf_internal.write_fx(text,uuid,jsonb),
  public.read_account_overview(uuid),public.read_pending_fx(),public.add_manual_rate(uuid,jsonb),
  public.complete_missing_fx(uuid,jsonb) from public,anon,authenticated,authenticator,service_role;
grant execute on function pf_internal.account_overview(uuid),pf_internal.pending_fx(),
  pf_internal.write_fx(text,uuid,jsonb),public.read_account_overview(uuid),public.read_pending_fx(),
  public.add_manual_rate(uuid,jsonb),public.complete_missing_fx(uuid,jsonb) to authenticated;
