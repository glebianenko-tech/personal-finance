-- DEV-019. One snapshot for detail and the optimistic guard checked after locking.
create function pf_internal.transaction_detail(payload jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  t public.transactions;
  p public.transactions;
  f public.transactions;
  linked boolean;
begin
  if uid is null or pf_internal.is_active_owner() is not true then
    raise insufficient_privilege using message='session_required';
  end if;
  if payload->>'owner' is distinct from uid::text or payload-array['owner','id'] <> '{}' then
    raise exception 'invalid_request';
  end if;
  select * into t from public.transactions where user_id=uid and id=(payload->>'id')::uuid;
  if not found then raise exception 'not_found'; end if;
  select * into p from public.transactions where user_id=uid and id=coalesce(t.parent_transaction_id,t.id);
  if p.type='transfer' then
    select * into f from public.transactions where user_id=uid and parent_transaction_id=p.id
      and (deleted_at is null or deleted_with_parent);
  end if;
  linked := t.type='asset_sale' or exists(select from public.debt_payments
    where principal_transaction_id in (p.id,t.id,f.id) or interest_transaction_id in (p.id,t.id,f.id))
    or exists(select from public.vehicles where sold_transaction_id in (p.id,t.id,f.id));
  return jsonb_build_object(
    'guard',jsonb_build_object('id',t.id,'version',t.version,'root',p.id,'rootVersion',p.version,
      'fee',f.id,'feeVersion',f.version),
    -- Resolve every referenced side in this snapshot, including accounts outside the cash overview.
    'references',(select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,
        'currency',a.currency_code,'type',a.type) order by a.id)
      from public.accounts a where a.user_id=uid and a.id in
        (t.from_account_id,t.to_account_id,p.from_account_id,p.to_account_id,f.from_account_id,f.to_account_id)),
    'linked',linked,'item',pf_internal.fx_snapshot(t)-'user_id',
    'parent',case when t.parent_transaction_id is not null then pf_internal.fx_snapshot(p)-'user_id' end,
    'fee',case when f.id is not null then pf_internal.fx_snapshot(f)-'user_id' end,
    'fromRate',(select rate_to_eur::text from public.exchange_rates where id=t.from_fx_rate_id),
    'toRate',(select rate_to_eur::text from public.exchange_rates where id=t.to_fx_rate_id),
    'events',coalesce((select jsonb_agg(jsonb_build_object('action',action,'at',created_at,
      'version',new_data->'version') order by created_at desc,id desc)
      from public.audit_log where user_id=uid and entity_type='transactions' and entity_id=t.id),'[]'));
end $$;

create function public.read_transaction(payload jsonb) returns jsonb
language sql stable security invoker set search_path = ''
return pf_internal.transaction_detail(payload);
revoke all on function public.read_transaction(jsonb),pf_internal.transaction_detail(jsonb)
  from public,anon,authenticated,service_role,authenticator;
grant execute on function public.read_transaction(jsonb),pf_internal.transaction_detail(jsonb) to authenticated;

-- An unchanged side keeps both its quote and its recorded value, including null.
create function pf_internal.lifecycle_fx(previous public.transactions, item public.transactions)
returns public.transactions language plpgsql stable set search_path = '' as $$
declare
  src text;
  dst text;
  rate public.exchange_rates;
begin
  select currency_code into src from public.accounts where id=item.from_account_id;
  select currency_code into dst from public.accounts where id=item.to_account_id;
  if item.from_amount is null then
    item.from_fx_rate_id:=null;
    item.from_amount_eur:=null;
  elsif (item.operation_date,item.from_amount,src) is distinct from
    (previous.operation_date,previous.from_amount,(select currency_code::text from public.accounts where id=previous.from_account_id)) then
    rate:=pf_internal.fx_rate(src,item.operation_date);
    item.from_fx_rate_id:=case when src<>'EUR' then rate.id end;
    item.from_amount_eur:=case when src='EUR' then item.from_amount else round(item.from_amount*rate.rate_to_eur,2) end;
  end if;
  if item.to_amount is null then
    item.to_fx_rate_id:=null;
    item.to_amount_eur:=null;
  elsif (item.operation_date,item.to_amount,dst) is distinct from
    (previous.operation_date,previous.to_amount,(select currency_code::text from public.accounts where id=previous.to_account_id)) then
    rate:=pf_internal.fx_rate(dst,item.operation_date);
    item.to_fx_rate_id:=case when dst<>'EUR' then rate.id end;
    item.to_amount_eur:=case when dst='EUR' then item.to_amount else round(item.to_amount*rate.rate_to_eur,2) end;
  end if;
  item.fx_status:=case when num_nonnulls(item.from_amount_eur,item.to_amount_eur)=0 then 'missing'
    when num_nonnulls(item.from_amount_eur,item.to_amount_eur)=num_nonnulls(item.from_amount,item.to_amount)
      then 'complete' else 'partial' end;
  return item;
end $$;

create function pf_internal.apply_lifecycle(previous public.transactions,item public.transactions,
  request_id uuid,operation text,extra jsonb) returns void language plpgsql set search_path = '' as $$
begin
  if operation in ('update','create') then item:=pf_internal.lifecycle_fx(previous,item); end if;
  if operation='create' then
    insert into public.transactions(user_id,type,operation_date,description,source,fx_status,parent_transaction_id,
      category_id,from_account_id,from_amount,from_fx_rate_id,from_amount_eur)
    values(item.user_id,'expense',item.operation_date,item.description,'manual',item.fx_status,item.parent_transaction_id,
      item.category_id,item.from_account_id,item.from_amount,item.from_fx_rate_id,item.from_amount_eur) returning * into item;
  else
    update public.transactions set
      from_account_id=item.from_account_id,from_amount=item.from_amount,
      from_fx_rate_id=item.from_fx_rate_id,from_amount_eur=item.from_amount_eur,
      to_account_id=item.to_account_id,to_amount=item.to_amount,
      to_fx_rate_id=item.to_fx_rate_id,to_amount_eur=item.to_amount_eur,
      category_id=item.category_id,description=item.description,operation_date=item.operation_date,
      deleted_at=item.deleted_at,deleted_with_parent=item.deleted_with_parent,fx_status=item.fx_status,
      version=previous.version+1,updated_at=clock_timestamp()
      where id=previous.id and user_id=previous.user_id and version=previous.version returning * into strict item;
  end if;
  insert into public.audit_log(user_id,request_id,entity_type,entity_id,action,old_data,new_data)
    values(item.user_id,request_id,'transactions',item.id,operation,
      case when previous.id is not null then pf_internal.fx_snapshot(previous) end,pf_internal.fx_snapshot(item)||extra);
end $$;

create function pf_internal.change_transaction(uid uuid,request_id uuid,payload jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  guard jsonb:=payload->'guard';
  op text:=payload->>'action';
  c jsonb:=payload->'changes';
  target uuid:=(guard->>'id')::uuid;
  root_id uuid;
  affected uuid[];
  detail jsonb;
  t public.transactions;
  n public.transactions;
  p public.transactions;
  f public.transactions;
  nf public.transactions;
  a public.accounts;
  b public.accounts;
  fields text[]:=array['account','expected','date','description'];
  fee jsonb:=c->'fee';
  fee_op text;
  preview jsonb;
  extra jsonb:='{}';
  amount numeric;
  today date:=(statement_timestamp() at time zone 'Europe/Nicosia')::date;
begin
  if (op in ('update','delete','restore')) is not true or
    (op='update' and jsonb_typeof(c)<>'object') or (op='restore' and c<>'null') then
    raise exception 'invalid_request';
  end if;
  select coalesce(parent_transaction_id,id) into root_id from public.transactions where user_id=uid and id=target;
  if not found then raise exception 'not_found'; end if;
  select array_agg(distinct side) into affected from public.transactions x,
    lateral unnest(array[x.from_account_id,x.to_account_id,(c->>'account')::uuid,(c->>'toAccount')::uuid]) side
    where x.user_id=uid and x.id in (root_id,target) and side is not null;
  perform from public.accounts where user_id=uid and id=any(affected) order by id for no key update;
  select * into strict p from public.transactions where id=root_id and user_id=uid for update;
  perform from public.transactions where user_id=uid and parent_transaction_id=root_id
    and (id=target or deleted_at is null or deleted_with_parent) order by id for update;
  detail:=pf_internal.transaction_detail(jsonb_build_object('owner',uid,'id',target));
  if detail->'guard' is distinct from guard then raise exception 'stale_transaction'; end if;
  if (detail->>'linked')::boolean then raise exception 'linked_transaction'; end if;
  select * into strict t from public.transactions where user_id=uid and id=target;
  if (op='restore')<>(t.deleted_at is not null) then raise exception 'stale_transaction'; end if;
  if t.parent_transaction_id is not null and (p.deleted_at is not null or t.deleted_with_parent
    or (op='restore' and guard->>'fee' is not null)) then raise exception 'fee_conflict'; end if;
  if t.type='transfer' then
    select * into f from public.transactions where user_id=uid and id=(guard->>'fee')::uuid;
  end if;
  n:=t;
  nf:=f;
  if op='delete' and c<>'null' then
    -- A zero preview confirms removal only while that same ledger still produces zero.
    if t.type<>'adjustment' or jsonb_typeof(c)<>'object' or not (c ? 'preview') then
      raise exception 'invalid_request';
    end if;
    if c ?| array['owner','type','exclude'] then raise exception 'invalid_request'; end if;
    preview:=pf_internal.reconciliation((c-'preview')||jsonb_build_object('type','adjustment','owner',uid,'exclude',t.id));
    if preview is distinct from c->'preview' or preview->>'difference'<>'0.00' then raise exception 'stale_preview'; end if;
    extra:=jsonb_build_object('balance',preview->'balance','actual',c->'actual');
  end if;
  if op='update' then
    if t.type in ('income','expense') then fields:=fields||array['amount','category','version'];
    elsif t.type='transfer' then fields:=fields||array['amount','toAccount','toExpected','toAmount','fee'];
    elsif t.type='opening' then fields:=fields||array['amount'];
    elsif t.type='adjustment' then fields:=fields||array['actual','preview'];
    else raise exception 'invalid_type'; end if;
    if not (c ?& fields) or c-fields<>'{}' or jsonb_typeof(c->'description') not in ('string','null')
      or length(c->>'description')>500 then raise exception 'invalid_request'; end if;
    if (c->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true then raise exception 'invalid_date'; end if;
    n.operation_date:=(c->>'date')::date;
    n.description:=nullif(btrim(c->>'description'),'');
    select * into a from public.accounts where user_id=uid and id=(c->>'account')::uuid
      and type in ('bank','cash','wallet','savings') and archived_at is null;
    if a.id is null or to_jsonb(a)-array['id','user_id','created_at'] is distinct from c->'expected'
      then raise exception 'stale_account'; end if;
    if t.type in ('opening','adjustment') then
      if a.id<>coalesce(t.from_account_id,t.to_account_id) then raise exception 'stale_account'; end if;
      if n.operation_date>today then raise exception 'future_date'; end if;
      if t.type='opening' then
        if jsonb_typeof(c->'amount')<>'string' or c->>'amount' !~ '^-?(0|[1-9][0-9]{0,15})([.][0-9]{1,2})?$'
          then raise exception 'invalid_amount'; end if;
        amount:=(c->>'amount')::numeric;
      else
        preview:=pf_internal.reconciliation((c-array['description','preview'])||
          jsonb_build_object('type','adjustment','owner',uid,'exclude',t.id));
        if preview is distinct from c->'preview' then raise exception 'stale_preview'; end if;
        amount:=(preview->>'difference')::numeric;
        extra:=jsonb_build_object('balance',preview->'balance','actual',c->'actual');
      end if;
      if amount=0 then raise exception 'confirm_delete'; end if;
      n.from_account_id:=case when amount<0 then a.id end;
      n.from_amount:=case when amount<0 then -amount end;
      n.to_account_id:=case when amount>0 then a.id end;
      n.to_amount:=case when amount>0 then amount end;
    else
      amount:=pf_internal.manual_amount(c->'amount');
      if t.type='income' then n.to_account_id:=a.id; n.to_amount:=amount;
      else n.from_account_id:=a.id; n.from_amount:=amount; end if;
      if t.type='transfer' then
        select * into b from public.accounts where user_id=uid and id=(c->>'toAccount')::uuid
          and type in ('bank','cash','wallet','savings') and archived_at is null;
        if b.id is null or a.id=b.id or to_jsonb(b)-array['id','user_id','created_at'] is distinct from c->'toExpected'
          then raise exception 'stale_account'; end if;
        n.to_account_id:=b.id;
        n.to_amount:=pf_internal.manual_amount(c->'toAmount');
        if a.currency_code=b.currency_code and amount<>n.to_amount then raise exception 'invalid_amount'; end if;
        if fee<>'null' then
          fields:=array['account','amount','category','version'];
          if jsonb_typeof(fee)<>'object' or not (fee ?& fields) or fee-fields<>'{}'
            or (fee->>'account' in (a.id::text,b.id::text)) is not true then raise exception 'invalid_fee_account'; end if;
          nf.from_account_id:=(fee->>'account')::uuid;
          nf.from_amount:=pf_internal.manual_amount(fee->'amount');
          nf.operation_date:=n.operation_date;
          nf.category_id:=(fee->>'category')::uuid;
          perform from public.categories where user_id=uid and id=nf.category_id and type='expense'
            and archived_at is null and to_jsonb(version)=fee->'version' for share;
          if not found then raise exception 'stale_category'; end if;
          if f.id is null then
            nf.user_id:=uid;
            nf.parent_transaction_id:=t.id;
            nf.description:='Комиссия за перевод';
            fee_op:='create';
          elsif nf is distinct from f then fee_op:='update'; end if;
        elsif f.id is not null then
          -- A fee is removed explicitly from its own card.
          raise exception 'fee_conflict';
        end if;
      else
        n.category_id:=(c->>'category')::uuid;
        perform from public.categories where user_id=uid and id=n.category_id and type=t.type
          and archived_at is null and to_jsonb(version)=c->'version' for share;
        if not found then raise exception 'stale_category'; end if;
      end if;
    end if;
  else
    n.deleted_at:=case when op='delete' then clock_timestamp() end;
    if f.id is not null then
      fee_op:=op;
      nf.deleted_at:=n.deleted_at;
      nf.deleted_with_parent:=op='delete';
    end if;
  end if;

  if n.parent_transaction_id is not null and op<>'delete' and
    (n.operation_date<>p.operation_date or n.from_account_id not in (p.from_account_id,p.to_account_id))
    then raise exception 'fee_conflict'; end if;
  if op<>'delete' then
    if exists(select from public.accounts where user_id=uid and id in (n.from_account_id,n.to_account_id)
      and (archived_at is not null or type not in ('bank','cash','wallet','savings'))) then raise exception 'stale_account'; end if;
    if n.type in ('opening','adjustment') and n.operation_date>today then raise exception 'future_date'; end if;
    if exists(select from public.transactions x where x.user_id=uid and x.id<>t.id and x.deleted_at is null
      and (x.from_account_id in (n.from_account_id,n.to_account_id) or x.to_account_id in (n.from_account_id,n.to_account_id))
      and ((x.type='opening' and (n.type='opening' or x.operation_date>n.operation_date))
        or (n.type='opening' and x.operation_date<n.operation_date))) then raise exception 'before_opening'; end if;
    if op='restore' then
      perform from public.categories where user_id=uid and id in (n.category_id,nf.category_id) order by id for share;
      if exists(select from public.categories where user_id=uid and id in (n.category_id,nf.category_id)
        and archived_at is not null) then raise exception 'stale_category'; end if;
    end if;
  end if;
  perform pf_internal.apply_lifecycle(t,n,request_id,op,extra);
  if fee_op is not null then perform pf_internal.apply_lifecycle(f,nf,request_id,fee_op,'{}'); end if;

  if exists(select from public.accounts acc join public.transactions x
    on x.user_id=acc.user_id and acc.id in (x.from_account_id,x.to_account_id)
    where acc.user_id=uid and acc.id=any(affected) and acc.archived_at is not null and x.deleted_at is null
    group by acc.id having bool_or(x.operation_date>today)
      or sum(case when x.from_account_id=acc.id then -x.from_amount else x.to_amount end)<>0)
    then raise exception 'archived_balance'; end if;
  return jsonb_build_object('manual_transaction','changed','type','lifecycle','id',t.id,
    'action',op,'version',t.version+1);
end $$;

revoke all on function pf_internal.lifecycle_fx(public.transactions,public.transactions),
  pf_internal.apply_lifecycle(public.transactions,public.transactions,uuid,text,jsonb),
  pf_internal.change_transaction(uuid,uuid,jsonb) from public,anon,authenticated,service_role,authenticator;


create or replace function pf_internal.reconciliation(payload jsonb) returns jsonb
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
  previous public.transactions;
begin
  if owner_id is null or pf_internal.is_active_owner() is not true then
    raise insufficient_privilege using message='session_required';
  end if;
  if payload ? 'exclude' then fields:=fields||array['exclude']; end if;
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
  if payload ? 'exclude' then
    select * into previous from public.transactions t where t.user_id=owner_id and t.type='adjustment'
      and t.id=(payload->>'exclude')::uuid and t.deleted_at is null and account_id in (t.from_account_id,t.to_account_id);
    if not found then raise exception 'stale_transaction'; end if;
    if previous.operation_date<=day then balance:=balance-coalesce(previous.to_amount,-previous.from_amount); end if;
  end if;
  delta := (payload->>'actual')::numeric-balance;
  if delta<>round(delta,2) or abs(delta)>=1e16 then raise exception 'invalid_difference'; end if;
  if previous.operation_date=day and coalesce(previous.to_amount,-previous.from_amount)=delta then
    euros:=coalesce(previous.from_amount_eur,previous.to_amount_eur);
  elsif delta=0 or item#>>'{snapshot,currency_code}'='EUR' then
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
  insert into public.operation_requests(user_id,idempotency_key,payload_hash,result,completed_at)
    values(owner_id,request_key,digest,result_data,case when recover then clock_timestamp() end)
    on conflict (user_id,idempotency_key) do nothing returning * into req;
  if not found then
    select * into strict req from public.operation_requests
      where user_id=owner_id and idempotency_key=request_key;
    if req.completed_at is null or req.result is null then raise exception 'incomplete_request'; end if;
    if (not recover and req.payload_hash<>digest)
      or (req.result->>'manual_transaction' in ('saved','not_saved','unchanged','changed')) is not true then
      raise exception 'payload_conflict';
    end if;
    return req.result;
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
