alter table public.categories add column version integer not null default 1
  constraint categories_version check (version > 0);

do $$
begin
  if exists(select from public.categories c join public.categories p on p.id=c.parent_id
    where c.archived_at is null and p.archived_at is not null) then
    raise exception 'active_child_of_archived_category';
  end if;
end
$$;

create function pf_internal.write_category(cmd text,request_key uuid,payload jsonb) returns jsonb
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
  insert into public.operation_requests(user_id,idempotency_key,payload_hash)
    values(owner_id,request_key,digest) on conflict (user_id,idempotency_key) do nothing returning * into req;
  if not found then
    select * into strict req from public.operation_requests
      where user_id=owner_id and idempotency_key=request_key;
    if req.payload_hash <> digest then raise exception 'payload_conflict'; end if;
    if req.completed_at is null or req.result is null then raise exception 'incomplete_request'; end if;
    return req.result;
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

create function public.create_category(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.write_category('create',request_key,payload);
create function public.update_category(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.write_category('update',request_key,payload);
create function public.archive_category(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.write_category('archive',request_key,payload);
create function public.restore_category(request_key uuid,payload jsonb) returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.write_category('restore',request_key,payload);
create function public.initialize_categories() returns jsonb
language sql volatile security invoker set search_path = ''
return pf_internal.write_category('initialize','7017fe07-f777-45af-82a4-4f281feaa871','{}');

revoke all on function public.create_category(uuid,jsonb),
  public.update_category(uuid,jsonb),
  public.archive_category(uuid,jsonb),
  public.restore_category(uuid,jsonb),
  public.initialize_categories(),
  pf_internal.write_category(text,uuid,jsonb)
  from public, anon, authenticated, service_role, authenticator;
grant execute on function public.create_category(uuid,jsonb),
  public.update_category(uuid,jsonb),
  public.archive_category(uuid,jsonb),
  public.restore_category(uuid,jsonb),
  public.initialize_categories(),
  pf_internal.write_category(text,uuid,jsonb) to authenticated;
