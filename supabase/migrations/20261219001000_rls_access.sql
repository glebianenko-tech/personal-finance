-- DEV-010. Only the migration creator's defaults. PostgreSQL's implicit
-- PUBLIC EXECUTE is global and cannot be revoked per schema.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public, pf_internal revoke all on functions from public, anon, authenticated, service_role;
alter default privileges in schema public, pf_internal revoke all on tables from public, anon, authenticated, service_role;
alter default privileges in schema public, pf_internal revoke all on sequences from public, anon, authenticated, service_role;

-- Auth tables are themselves protected by RLS. Keep their privileges with
-- the migration owner. Expose one boolean, no IDs, rows or client arguments.
-- A NULL not_after means Auth has not imposed an absolute session deadline.
create view pf_internal.current_session with (security_barrier = true) as
select exists (
  select from auth.sessions s join auth.users u on u.id = s.user_id
  where s.id = case when auth.jwt()->>'session_id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
                    then (auth.jwt()->>'session_id')::uuid end
    and s.user_id = auth.uid()
    and auth.jwt()->>'role' = 'authenticated'
    and auth.jwt()->'app_metadata'->'personal_finance_owner' = 'true'::jsonb
    and jsonb_typeof(auth.jwt()->'exp') = 'number'
    and auth.jwt()->'exp' > to_jsonb(extract(epoch from statement_timestamp()))
    and (s.not_after is null or s.not_after > statement_timestamp())
    and u.deleted_at is null and not u.is_anonymous
    and (u.banned_until is null or u.banned_until <= statement_timestamp())
    and u.raw_app_meta_data->'personal_finance_owner' = 'true'::jsonb
) as allowed;

-- The SQL-standard body binds the private view at creation. No USAGE
-- on pf_internal, no SECURITY DEFINER function and no Auth grants to clients.
create function pf_internal.is_active_owner() returns boolean
language sql stable security invoker set search_path = ''
return (select allowed from pf_internal.current_session);

revoke all on pf_internal.current_session from public, anon, authenticated, service_role;
revoke all on function pf_internal.is_active_owner() from public, anon, authenticated, service_role;
grant select on pf_internal.current_session to authenticated;
grant execute on function pf_internal.is_active_owner() to authenticated;

-- One SELECT policy per readable table. No policies or grants for writes,
-- including exchange_rates until DEV-013, or for the four system tables.
do $$
declare
  target text;
  predicate text;
begin
  foreach target in array array[
    'currencies','exchange_rates','profiles','user_settings','accounts','categories',
    'transactions','debts','debt_schedule','debt_payments','vehicles','vehicle_valuations',
    'categorization_rules','notifications'
  ] loop
    predicate := '(select pf_internal.is_active_owner())';
    if target = 'profiles' then
      predicate := predicate || ' and id = (select auth.uid())';
    elsif target not in ('currencies','exchange_rates') then
      predicate := predicate || ' and user_id = (select auth.uid())';
    end if;
    execute format('create policy owner_read on public.%I for select to authenticated using (%s)',target,predicate);
    execute format('grant select on public.%I to authenticated',target);
  end loop;
end
$$;
