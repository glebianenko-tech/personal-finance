-- Run once as the extension owner in a dedicated project, before provisioning secrets.
-- postgres cannot revoke grants issued by supabase_admin in standard Local.
begin;
create extension if not exists pg_net;
revoke all on schema vault,net from public,anon,authenticated,service_role,authenticator;
revoke all on vault.secrets,vault.decrypted_secrets from public,anon,authenticated,service_role,authenticator;
revoke all on net.http_request_queue,net._http_response from public,anon,authenticated,service_role,authenticator;
revoke all on sequence net.http_request_queue_id_seq from public,anon,authenticated,service_role,authenticator;
revoke execute on all functions in schema net,vault from public,anon,authenticated,service_role,authenticator;
grant usage on schema net,vault to postgres;
-- The pg_net worker runs as postgres. Preserve its queue processing rights.
grant select,insert,delete on net.http_request_queue,net._http_response to postgres;
grant usage on sequence net.http_request_queue_id_seq to postgres;
grant execute on all functions in schema net to postgres;
grant execute on all functions in schema vault to postgres;
commit;
