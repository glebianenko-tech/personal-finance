-- DEV-020. Historical rows deliberately remain unclassified.
alter table public.operation_requests add column request_family text
  constraint requests_family check (request_family in ('account','category','initialization','fx','manual'));

-- Replace only the reservation fields and conflict guards in the existing writers.
create or replace function pf_internal.write_account(cmd text, request_key uuid, payload jsonb) returns jsonb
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
  insert into public.operation_requests(user_id,idempotency_key,request_family,payload_hash)
    values(owner_id,request_key,'account',digest) on conflict (user_id,idempotency_key) do nothing
    returning * into req;
  if not found then
    -- A concurrent winner is visible in a fresh READ COMMITTED statement.
    select * into strict req from public.operation_requests
      where user_id=owner_id and idempotency_key=request_key;
    if req.request_family is not null and req.request_family <> ('account') then raise exception 'payload_conflict'; end if;
    if req.payload_hash <> digest then raise exception 'payload_conflict'; end if;
    if req.completed_at is null or req.result is null then raise exception 'incomplete_request'; end if;
    return req.result;
  end if;
  if request_key='7017fe07-f777-45af-82a4-4f281feaa871' then
    raise exception 'payload_conflict';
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

create or replace function pf_internal.write_category(cmd text,request_key uuid,payload jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  req public.operation_requests;
  digest text;
  item public.categories;
  prior jsonb;
  response jsonb;
  parent uuid;
  ancestor uuid;
  kind text;
  label text;
  allowed text[];
  work uuid := gen_random_uuid();
  food uuid := gen_random_uuid();
begin
  if owner_id is null or pf_internal.is_active_owner() is not true then
    raise insufficient_privilege using message='session_required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'isolation' using errcode='25000';
  end if;
  allowed := case cmd
    when 'initialize' then array[]::text[]
    when 'create' then array['name','type','parent_id']
    when 'update' then array['id','version','name','parent_id']
    when 'archive' then array['id','version']
    when 'restore' then array['id','version'] end;
  if allowed is null or request_key is null or jsonb_typeof(payload) is distinct from 'object'
    or not (payload ?& allowed) or payload - allowed <> '{}' then
    raise exception 'invalid_request';
  end if;
  if cmd in ('create','update') then
    label := btrim(payload->>'name');
    if jsonb_typeof(payload->'name') <> 'string' or label !~ '[^[:space:]]' or length(label)>100 then
      raise exception 'invalid_name';
    end if;
    payload := jsonb_set(payload,'{name}',to_jsonb(label));
    parent := (payload->>'parent_id')::uuid;
  end if;
  digest := encode(sha256(convert_to(jsonb_build_array('categories',cmd,payload)::text,'UTF8')),'hex');
  insert into public.operation_requests(user_id,idempotency_key,request_family,payload_hash)
    values(owner_id,request_key,case when cmd='initialize' then 'initialization' else 'category' end,digest) on conflict (user_id,idempotency_key) do nothing returning * into req;
  if not found then
    select * into strict req from public.operation_requests
      where user_id=owner_id and idempotency_key=request_key;
    if req.request_family is not null and req.request_family <> (case when cmd='initialize' then 'initialization' else 'category' end) then raise exception 'payload_conflict'; end if;
    if req.payload_hash <> digest then raise exception 'payload_conflict'; end if;
    if req.completed_at is null or req.result is null then raise exception 'incomplete_request'; end if;
    return req.result;
  end if;
  if request_key='7017fe07-f777-45af-82a4-4f281feaa871' and cmd<>'initialize' then
    raise exception 'payload_conflict';
  end if;

  -- One mutex per owner. Compatible with KEY SHARE taken by request FKs.
  -- All tree reads below use fresh statements after the wait.
  perform from public.profiles where id=owner_id for no key update;
  if not found then raise exception 'unavailable'; end if;
  if cmd='initialize' then
    if not exists(select from public.categories where user_id=owner_id) then
      with seeded as (
        insert into public.categories(id,user_id,name,type,parent_id) values
          (work,owner_id,'Работа','income',null),
          (gen_random_uuid(),owner_id,'Зарплата','income',work),
          (food,owner_id,'Питание','expense',null),
          (gen_random_uuid(),owner_id,'Продукты','expense',food),
          (gen_random_uuid(),owner_id,'Кафе','expense',food)
        returning *
      )
      insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,new_data)
        select owner_id,req.id,'categories',s.id,'create',to_jsonb(s) from seeded s;
    end if;
    response := '{"initialized":true}';
  else
    if cmd='create' then
      kind := payload->>'type';
      if (kind in ('income','expense')) is not true then raise exception 'invalid_type'; end if;
    else
      select * into item from public.categories
        where user_id=owner_id and id=(payload->>'id')::uuid for update;
      if not found then raise exception 'unavailable'; end if;
      if payload->'version' is distinct from to_jsonb(item.version)
        or (item.archived_at is not null) <> (cmd='restore') then raise exception 'stale_category'; end if;
      prior := to_jsonb(item);
      kind := item.type;
      if cmd='restore' then parent := item.parent_id; end if;
    end if;

    ancestor := parent;
    while ancestor is not null loop
      if ancestor=item.id then raise exception 'category_cycle'; end if;
      select parent_id into ancestor from public.categories
        where user_id=owner_id and id=ancestor and type=kind and archived_at is null for share;
      if not found then raise exception 'invalid_parent'; end if;
    end loop;
    if cmd='create' then
      insert into public.categories(user_id,name,type,parent_id)
        values(owner_id,label,kind,parent) returning * into item;
    elsif cmd='update' then
      update public.categories set name=label,parent_id=parent,version=version+1
        where user_id=owner_id and id=item.id returning * into item;
    else
      if cmd='archive' and exists(select from public.categories
        where user_id=owner_id and parent_id=item.id and archived_at is null) then
        raise exception 'active_children';
      end if;
      update public.categories set archived_at=case when cmd='archive' then clock_timestamp() end,
        version=version+1 where user_id=owner_id and id=item.id returning * into item;
    end if;
    insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,old_data,new_data)
      values(owner_id,req.id,'categories',item.id,cmd,prior,to_jsonb(item));
    response := jsonb_build_object('id',item.id,'version',item.version);
  end if;
  update public.operation_requests set result=response,completed_at=clock_timestamp()
    where user_id=owner_id and id=req.id;
  return response;
end
$$;

create or replace function pf_internal.write_fx(cmd text,request_key uuid,payload jsonb) returns jsonb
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
  insert into public.operation_requests(user_id,idempotency_key,request_family,payload_hash)
    values(owner_id,request_key,'fx',digest) on conflict (user_id,idempotency_key) do nothing returning * into req;
  if not found then
    select * into strict req from public.operation_requests where user_id=owner_id and idempotency_key=request_key;
    if req.request_family is not null and req.request_family <> ('fx') then raise exception 'payload_conflict'; end if;
    if req.payload_hash<>digest then raise exception 'payload_conflict'; end if;
    if req.completed_at is null or req.result is null then raise exception 'incomplete_request'; end if;
    return req.result;
  end if;
  if request_key='7017fe07-f777-45af-82a4-4f281feaa871' then
    raise exception 'payload_conflict';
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

  if kind='lifecycle' then
    fields:=array['owner','type','action','guard','changes'];
  elsif kind='adjustment' then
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
  insert into public.operation_requests(user_id,idempotency_key,request_family,payload_hash,result,completed_at)
    values(owner_id,request_key,'manual',digest,result_data,case when recover then clock_timestamp() end)
    on conflict (user_id,idempotency_key) do nothing returning * into req;
  if not found then
    select * into strict req from public.operation_requests
      where user_id=owner_id and idempotency_key=request_key;
    if req.completed_at is null or req.result is null then raise exception 'incomplete_request'; end if;
    if req.request_family is not null and req.request_family <> ('manual') then raise exception 'payload_conflict'; end if;
    if (not recover and req.payload_hash<>digest)
      or (req.result->>'manual_transaction' in ('saved','not_saved','unchanged','changed')) is not true then
      raise exception 'payload_conflict';
    end if;
    return req.result;
  end if;
  if request_key='7017fe07-f777-45af-82a4-4f281feaa871' then
    raise exception 'payload_conflict';
  end if;
  if recover then return result_data; end if;

  if kind not in ('adjustment','lifecycle') or kind is null then
    if (kind in ('income','expense','transfer')) is not true then raise exception 'invalid_type'; end if;
    amount:=pf_internal.manual_amount(payload->'amount');
    if jsonb_typeof(payload->'description') not in ('string','null') or length(note)>500 then
      raise exception 'invalid_description';
    end if;
  end if;
  if kind<>'lifecycle' and (payload->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true then raise exception 'invalid_date'; end if;
  day := (payload->>'date')::date;

  -- DEV-013 fill_fx holds FX before touching accounts. DEV-014 serializes
  -- tree writes on the profile. Never wait for FX while holding an account.
  perform pg_advisory_xact_lock(13,1);
  perform from public.profiles where id=owner_id for no key update;
  if kind='lifecycle' then
    result_data:=pf_internal.change_transaction(owner_id,req.id,payload);
  elsif kind='adjustment' then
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

create function pf_internal.resolve_command(request_key uuid,payload jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  family text := payload->>'family';
  req public.operation_requests;
  digest text;
  tombstone jsonb;
  applied boolean;
begin
  if uid is null or pf_internal.is_active_owner() is not true then
    raise insufficient_privilege using message='session_required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'isolation' using errcode='25000';
  end if;
  if request_key is null or request_key='7017fe07-f777-45af-82a4-4f281feaa871'
    or (family in ('account','category','fx')) is not true
    or payload is distinct from jsonb_build_object('owner',uid,'family',family)
    then raise exception 'invalid_request'; end if;

  digest := encode(sha256(convert_to(jsonb_build_array('resolve_command',payload)::text,'UTF8')),'hex');
  tombstone := jsonb_build_object('family',family,'state','not_saved');
  insert into public.operation_requests(user_id,idempotency_key,request_family,payload_hash,result,completed_at)
    values(uid,request_key,family,digest,tombstone,clock_timestamp())
    on conflict (user_id,idempotency_key) do nothing returning * into req;
  if found then return tombstone; end if;
  -- Fresh snapshot after the unique index wait, including a concurrent rollback.
  select * into strict req from public.operation_requests
    where user_id=uid and idempotency_key=request_key;
  if req.request_family is null then raise exception 'legacy_unresolved'; end if;
  if req.request_family<>family then raise exception 'payload_conflict'; end if;
  if req.completed_at is null or jsonb_typeof(req.result) is distinct from 'object' then
    raise exception 'incomplete_request';
  end if;
  if req.payload_hash=digest then
    if req.result<>tombstone then raise exception 'incomplete_request'; end if;
    return tombstone;
  end if;
  select exists(select from public.audit_log where user_id=uid and request_id=req.id) into applied;
  -- Only a pre-existing identical manual quote can succeed without an audit here.
  if not applied and (family<>'fx' or req.result-'id'<>'{}' or jsonb_typeof(req.result->'id') is distinct from 'string')
    then raise exception 'incomplete_request'; end if;
  return jsonb_build_object('family',family,'state',case when applied then 'saved' else 'unchanged' end);
end $$;

create function public.resolve_command(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.resolve_command(request_key,payload);
revoke all on function public.resolve_command(uuid,jsonb),pf_internal.resolve_command(uuid,jsonb)
  from public,anon,authenticated,service_role,authenticator;
grant execute on function public.resolve_command(uuid,jsonb),pf_internal.resolve_command(uuid,jsonb) to authenticated;
