-- Raise before scanning, including on an empty ledger.
create function pf_internal.require_history_owner(allowed boolean, valid boolean) returns boolean
language plpgsql stable security invoker set search_path = '' as $$
begin
  if allowed is not true then raise insufficient_privilege; end if;
  if valid is not true then raise invalid_parameter_value; end if;
  return true;
end $$;

create function public.read_history(
  search_text text default '', start_date date default null, end_date date default null,
  account_filter uuid default null, category_filter uuid default null, kind text default null,
  deletion text default 'active', cursor_date date default null,
  cursor_time text default null, cursor_id uuid default null
) returns jsonb
language sql stable security invoker set search_path = ''
return case when pf_internal.require_history_owner(pf_internal.is_active_owner(),
  length(search_text) <= 200 and deletion in ('active','deleted','all')
  and (kind is null or kind in ('income','expense','transfer','opening','adjustment','asset_sale'))
  and (start_date is null or isfinite(start_date))
  and (end_date is null or isfinite(end_date))
  and (start_date is null or end_date is null or start_date <= end_date)
  and (num_nonnulls(cursor_date,cursor_time,cursor_id)=0 or
    (num_nonnulls(cursor_date,cursor_time,cursor_id)=3 and isfinite(cursor_date)
     and cursor_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{6}Z$'
     and cursor_time=to_char(cursor_time::timestamptz at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))))
then (
  with page as materialized (
    select t.id,t.user_id,t.operation_date,t.created_at,t.type,t.description,t.category_id,
      t.from_account_id,t.to_account_id,t.from_amount,t.to_amount,t.from_amount_eur,t.to_amount_eur,
      t.deleted_at,t.parent_transaction_id
    from public.transactions t
    where t.user_id=auth.uid()
      and (deletion='all' or (deletion='active' and t.deleted_at is null)
        or (deletion='deleted' and t.deleted_at is not null))
      and (start_date is null or t.operation_date>=start_date)
      and (end_date is null or t.operation_date<=end_date)
      and (account_filter is null or account_filter in (t.from_account_id,t.to_account_id))
      and (category_filter is null or category_filter=t.category_id)
      and (kind is null or kind=t.type)
      and (search_text='' or strpos(lower(t.description),lower(search_text))>0)
      and (cursor_date is null or (t.operation_date,t.created_at,t.id)
        < (cursor_date,cursor_time::timestamptz,cursor_id))
    order by t.operation_date desc,t.created_at desc,t.id desc limit 51
  )
  select jsonb_build_object('more',(select count(*)>50 from page),
    'rows',coalesce(jsonb_agg(jsonb_build_object(
      'id',p.id,'date',p.operation_date,
      'time',to_char(p.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'type',p.type,'description',p.description,'category',c.name,
      'deleted',p.deleted_at is not null,'parent',p.parent_transaction_id,
      'outgoing',case when a.id is not null then jsonb_build_object(
        'name',a.name,'currency',a.currency_code,'amount',p.from_amount::text,'eur',p.from_amount_eur::text) end,
      'incoming',case when b.id is not null then jsonb_build_object(
        'name',b.name,'currency',b.currency_code,'amount',p.to_amount::text,'eur',p.to_amount_eur::text) end
    ) order by p.operation_date desc,p.created_at desc,p.id desc),'[]'::jsonb))
  from (select * from page order by operation_date desc,created_at desc,id desc limit 50) p
  left join public.accounts a on (a.user_id,a.id)=(p.user_id,p.from_account_id)
  left join public.accounts b on (b.user_id,b.id)=(p.user_id,p.to_account_id)
  left join public.categories c on (c.user_id,c.id)=(p.user_id,p.category_id)
) end;

revoke all on function pf_internal.require_history_owner, public.read_history from public,anon,authenticated,service_role;
grant execute on function pf_internal.require_history_owner, public.read_history to authenticated;
