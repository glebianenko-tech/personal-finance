-- DEV-016. Only a linked expense can be a fee. Independent deletion keeps its history.
-- The SQL-standard body binds to the old composite row layout.
drop function pf_internal.fx_snapshot(public.transactions);
alter table public.transactions
  add column parent_transaction_id uuid,
  add column deleted_with_parent boolean not null default false,
  add constraint fee_parent foreign key (user_id,parent_transaction_id)
    references public.transactions(user_id,id) on delete restrict on update restrict,
  add constraint fee_role check (
    (parent_transaction_id is null or (type='expense' and parent_transaction_id<>id))
    and (not deleted_with_parent or (deleted_at is not null and parent_transaction_id is not null))
  );
-- Parent checks also need to find independently deleted fees.
create index transactions_fee_history on public.transactions(parent_transaction_id)
  where parent_transaction_id is not null;
create unique index transactions_active_fee on public.transactions(user_id,parent_transaction_id)
  where parent_transaction_id is not null and deleted_at is null;
create unique index transactions_marked_fee on public.transactions(user_id,parent_transaction_id)
  where deleted_with_parent;

create function pf_internal.fx_snapshot(t public.transactions) returns jsonb
language sql stable set search_path = ''
return to_jsonb(t) || jsonb_build_object('from_amount',t.from_amount::text,'to_amount',t.to_amount::text,
  'from_amount_eur',t.from_amount_eur::text,'to_amount_eur',t.to_amount_eur::text);
revoke all on function pf_internal.fx_snapshot(public.transactions)
  from public,anon,authenticated,service_role,authenticator;

create function pf_internal.lock_fee_parent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op='UPDATE' and old.parent_transaction_id is distinct from new.parent_transaction_id then
    raise exception 'immutable_fee_parent' using errcode='23514';
  end if;
  if tg_op='UPDATE' and old.deleted_at is not null and new.deleted_at is not null
    and old.deleted_with_parent<>new.deleted_with_parent then
    raise exception 'immutable_fee_deletion_cause' using errcode='23514';
  end if;
  if new.parent_transaction_id is not null then
    perform from public.transactions where (user_id,id)=(new.user_id,new.parent_transaction_id)
      for no key update;
  end if;
  return new;
end $$;
create trigger fee_lock before insert or update of parent_transaction_id,deleted_at,deleted_with_parent,
  operation_date,from_account_id,type on public.transactions for each row execute function pf_internal.lock_fee_parent();

-- Inspect the final pair, including parent-side changes. DEV-019 will perform paired mutations.
create function pf_internal.check_fee_pair() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target uuid := coalesce(new.parent_transaction_id,new.id);
begin
  if new.parent_transaction_id is null and new.type<>'transfer'
    and (tg_op='INSERT' or old.type<>'transfer') then return null; end if;
  if exists (
    select from public.transactions f join public.transactions p on p.id=f.parent_transaction_id
    where p.id=target and (
      p.type<>'transfer' or
      (f.deleted_with_parent and p.deleted_at is null) or
      (f.deleted_at is null and (p.deleted_at is not null or f.operation_date<>p.operation_date
        or f.from_account_id not in (p.from_account_id,p.to_account_id))) or
      exists(select from public.debt_payments d where d.principal_transaction_id=p.id
        or d.interest_transaction_id=f.id)
    )
  ) then raise exception 'invalid_fee_pair' using errcode='23514'; end if;
  return null;
end $$;
create constraint trigger fee_pair after insert or update of type,from_account_id,to_account_id,
  operation_date,deleted_at,deleted_with_parent,parent_transaction_id on public.transactions
  deferrable initially deferred for each row execute function pf_internal.check_fee_pair();

-- payment_links already locks the referenced transactions FOR SHARE.
create function pf_internal.reject_payment_fee() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists(select from public.transactions where parent_transaction_id is not null and
    (id=new.interest_transaction_id or parent_transaction_id=new.principal_transaction_id))
  then raise exception 'fee_in_payment' using errcode='23514'; end if;
  return null;
end $$;
create trigger reject_payment_fee after insert or update on public.debt_payments
  for each row execute function pf_internal.reject_payment_fee();

create function pf_internal.manual_amount(value jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(value) is distinct from 'string' or
     (value#>>'{}') !~ '^(0|[1-9][0-9]{0,15})([.][0-9]{1,2})?$' or (value#>>'{}') !~ '[1-9]'
    then raise exception 'invalid_amount'; end if;
  return (value#>>'{}')::numeric;
end $$;

create function pf_internal.record_transfer(owner_id uuid, request_id uuid, payload jsonb, day date)
returns jsonb language plpgsql set search_path = '' as $$
declare
  a public.accounts;
  src public.accounts;
  dst public.accounts;
  debit public.accounts;
  rate_from public.exchange_rates;
  rate_to public.exchange_rates;
  fee_rate public.exchange_rates;
  t public.transactions;
  f public.transactions;
  x numeric := pf_internal.manual_amount(payload->'amount');
  y numeric := pf_internal.manual_amount(payload->'toAmount');
  z numeric;
  ex numeric;
  ey numeric;
  ez numeric;
  fee jsonb := payload->'fee';
  fee_fields text[] := array['account','amount','category','version'];
  fee_result jsonb;
begin
  for a in select * from public.accounts where user_id=owner_id
    and id in ((payload->>'account')::uuid,(payload->>'toAccount')::uuid)
    and type in ('bank','cash','wallet','savings') and archived_at is null
    order by id for no key update
  loop
    if a.id::text=payload->>'account' then src:=a; else dst:=a; end if;
  end loop;
  if src.id is null or dst.id is null or
     (to_jsonb(src)-array['id','user_id','created_at']) is distinct from payload->'expected' or
     (to_jsonb(dst)-array['id','user_id','created_at']) is distinct from payload->'toExpected'
    then raise exception 'stale_account'; end if;
  if src.currency_code=dst.currency_code and x<>y then raise exception 'invalid_amount'; end if;
  if exists(select from public.transactions where user_id=owner_id and type='opening' and deleted_at is null
    and operation_date>day and (from_account_id in (src.id,dst.id) or to_account_id in (src.id,dst.id)))
    then raise exception 'before_opening'; end if;
  if fee <> 'null' then
    if jsonb_typeof(fee)<>'object' or not (fee ?& fee_fields) or fee-fee_fields<>'{}' then
      raise exception 'invalid_request';
    end if;
    z:=pf_internal.manual_amount(fee->'amount');
    if fee->>'account'=src.id::text then debit:=src;
    elsif fee->>'account'=dst.id::text then debit:=dst;
    else raise exception 'invalid_fee_account'; end if;
    perform from public.categories where user_id=owner_id and id=(fee->>'category')::uuid
      and type='expense' and archived_at is null and to_jsonb(version)=fee->'version' for share;
    if not found then raise exception 'stale_category'; end if;
  end if;

  if src.currency_code='EUR' then ex:=x;
  else
    rate_from:=pf_internal.fx_rate(src.currency_code,day);
    ex:=round(x*rate_from.rate_to_eur,2);
  end if;
  if dst.currency_code='EUR' then ey:=y;
  else
    rate_to:=pf_internal.fx_rate(dst.currency_code,day);
    ey:=round(y*rate_to.rate_to_eur,2);
  end if;
  insert into public.transactions(user_id,type,operation_date,description,source,fx_status,
    from_account_id,from_amount,from_fx_rate_id,from_amount_eur,to_account_id,to_amount,to_fx_rate_id,to_amount_eur)
  values(owner_id,'transfer',day,nullif(btrim(payload->>'description'),''),'manual',
    case num_nonnulls(ex,ey) when 2 then 'complete' when 1 then 'partial' else 'missing' end,
    src.id,x,rate_from.id,ex,dst.id,y,rate_to.id,ey) returning * into t;
  insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,new_data)
    values(owner_id,request_id,'transactions',t.id,'create',pf_internal.fx_snapshot(t));

  if z is not null then
    if debit.id=src.id then fee_rate:=rate_from; else fee_rate:=rate_to; end if;
    ez:=case when debit.currency_code='EUR' then z else round(z*fee_rate.rate_to_eur,2) end;
    insert into public.transactions(user_id,type,operation_date,description,source,fx_status,parent_transaction_id,
      category_id,from_account_id,from_amount,from_fx_rate_id,from_amount_eur)
    values(owner_id,'expense',day,'Комиссия за перевод','manual',
      case when ez is null then 'missing' else 'complete' end,t.id,
      (fee->>'category')::uuid,debit.id,z,fee_rate.id,ez) returning * into f;
    insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,new_data)
      values(owner_id,request_id,'transactions',f.id,'create',pf_internal.fx_snapshot(f));
    fee_result:=jsonb_build_object('id',f.id,'account',debit.id,'currency',debit.currency_code,
      'amount',round(z,2)::text,'eur',f.from_amount_eur::text);
  end if;
  return jsonb_build_object('manual_transaction','saved','type','transfer','id',t.id,'date',day,
    'account',src.id,'currency',src.currency_code,'amount',round(x,2)::text,'eur',t.from_amount_eur::text,
    'toAccount',dst.id,'toCurrency',dst.currency_code,'toAmount',round(y,2)::text,'toEur',t.to_amount_eur::text,
    'fee',fee_result);
end $$;

revoke all on function pf_internal.record_transfer(uuid,uuid,jsonb,date),pf_internal.manual_amount(jsonb),
  pf_internal.lock_fee_parent(),pf_internal.check_fee_pair(),pf_internal.reject_payment_fee()
  from public,anon,authenticated,service_role,authenticator;

-- The unique request row serializes submission and recovery even if the
-- original HTTP request arrives after recovery. No financial draft on disk.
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

  if kind='transfer' then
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
      or (req.result->>'manual_transaction' in ('saved','not_saved')) is not true then
      raise exception 'payload_conflict';
    end if;
    return req.result;
  end if;
  if recover then return result_data; end if;

  if (kind in ('income','expense','transfer')) is not true then raise exception 'invalid_type'; end if;
  amount:=pf_internal.manual_amount(payload->'amount');
  if jsonb_typeof(payload->'description') not in ('string','null') or length(note)>500 then
    raise exception 'invalid_description';
  end if;
  if (payload->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true then raise exception 'invalid_date'; end if;
  day := (payload->>'date')::date;

  -- DEV-013 fill_fx holds FX before touching accounts. DEV-014 serializes
  -- tree writes on the profile. Never wait for FX while holding an account.
  perform pg_advisory_xact_lock(13,1);
  perform from public.profiles where id=owner_id for no key update;
  if kind='transfer' then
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
