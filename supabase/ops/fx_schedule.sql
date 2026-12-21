-- Opt-in only. Provision fx_environment, fx_signing_key and fx_endpoint in Vault
-- outside source control. The key must match FX_SIGNING_KEY in Edge Secrets.
begin;
create extension if not exists pg_cron;
-- Fail closed if the extension owner has not applied fx_extension_access.sql.
do $$
declare
  actor text;
  obj text;
begin
  foreach actor in array array['anon','authenticated','authenticator','service_role'] loop
    if has_schema_privilege(actor,'vault','USAGE,CREATE') or has_schema_privilege(actor,'net','USAGE,CREATE')
      then raise exception 'unsafe_fx_schema_access'; end if;
    foreach obj in array array['vault.secrets','vault.decrypted_secrets','net.http_request_queue','net._http_response'] loop
      if has_any_column_privilege(actor,obj,'SELECT,INSERT,UPDATE,REFERENCES')
        or has_table_privilege(actor,obj,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
        then raise exception 'unsafe_fx_table_access'; end if;
    end loop;
  end loop;
end $$;

create or replace function pf_internal.enqueue_fx() returns void
language plpgsql security invoker set search_path = '' as $$
declare
  job uuid;
  stamp text := floor(extract(epoch from clock_timestamp()))::bigint::text;
  target text;
  environment text;
  secret text;
  signature text;
begin
  insert into pf_internal.fx_runs default values on conflict(day) do nothing returning id into job;
  if not found then return; end if;
  select decrypted_secret into target from vault.decrypted_secrets where name='fx_endpoint';
  select decrypted_secret into secret from vault.decrypted_secrets where name='fx_signing_key';
  select decrypted_secret into environment from vault.decrypted_secrets where name='fx_environment';
  if (target ~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/refresh-fx$'
      and length(secret)>=32 and length(environment)>0) is not true then
    update pf_internal.fx_runs set outcome='configuration',completed_at=clock_timestamp() where id=job;
    return;
  end if;
  signature := encode(extensions.hmac(concat_ws(E'\n','POST','/refresh-fx',environment,stamp,job,'{}'),
    secret,'sha256'),'hex');
  perform net.http_post(url:=target,body:='{}'::jsonb,timeout_milliseconds:=30000,
    headers:=jsonb_build_object('Content-Type','application/json','x-fx-id',job,
      'x-fx-time',stamp,'x-fx-signature',signature));
end $$;
revoke all on function pf_internal.enqueue_fx() from public,anon,authenticated,service_role,authenticator;
do $$
begin
  if coalesce(current_setting('cron.timezone',true),'GMT') not in ('GMT','UTC','Etc/UTC') then
    raise exception 'expected_utc_cron';
  end if;
  perform cron.schedule('personal-finance-fx','15 3 * * *','select pf_internal.enqueue_fx()');
end $$;
commit;
