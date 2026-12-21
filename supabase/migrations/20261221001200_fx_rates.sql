-- Separate the status of the HTTP import from the scheduling receipt.
create table pf_internal.fx_runs (
  day date primary key default (statement_timestamp() at time zone 'Europe/Nicosia')::date,
  id uuid unique not null default gen_random_uuid(),
  queued_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  outcome text not null default 'queued',
  digest text,
  published_at timestamptz,
  next_update timestamptz,
  eol_at timestamptz
);
alter table pf_internal.fx_runs enable row level security;
revoke all on pf_internal.fx_runs from public, anon, authenticated, service_role, authenticator;

create function pf_internal.fx_rate(code text, on_day date) returns public.exchange_rates
language sql stable set search_path = ''
return (select r from public.exchange_rates r
  where r.currency_code=code and r.rate_date<=on_day and r.source in ('manual','exchangerate-api')
  order by r.rate_date desc, (r.source='exchangerate-api') desc limit 1);

-- Invert the provider's decimal literal once, without division rounding before the tie test.
create function pf_internal.fx_inverse(q text) returns numeric
language plpgsql immutable set search_path = '' as $$
declare
  n numeric;
  a numeric;
  k numeric;
begin
  if q is null or q !~ '^(0|[1-9][0-9]{0,17})([.][0-9]{1,18})?$' then
    raise exception 'invalid_quote';
  end if;
  n := replace(q,'.','')::numeric;
  if n=0 then raise exception 'invalid_quote'; end if;
  a := ('1' || repeat('0',12+length(split_part(q,'.',2))))::numeric;
  k := div(a,n) + case when 2*mod(a,n)>=n then 1 else 0 end;
  if k<1 or k>=1e24::numeric then raise exception 'invalid_quote'; end if;
  return k * 0.000000000001;
end $$;

create function pf_internal.claim_fx_run(run_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'isolation' using errcode='25000';
  end if;
  update pf_internal.fx_runs set started_at=clock_timestamp(),outcome='running'
  where id=run_id and day=(statement_timestamp() at time zone 'Europe/Nicosia')::date
    and outcome='queued' and queued_at>=clock_timestamp()-interval '5 minutes';
  return found;
end $$;

create function pf_internal.finish_fx_run(run_id uuid, body text, failure text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  job pf_internal.fx_runs;
  fingerprint text;
  data json;
  published timestamptz;
  upcoming timestamptz;
  eol timestamptz;
  d date;
  usd numeric;
  rub numeric;
  result text;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'isolation' using errcode='25000';
  end if;
  if (body is null)=(failure is null) or octet_length(body)>65536 or
     failure not in ('timeout','network','http_429','http_error','invalid_response') then
    raise exception 'invalid_request';
  end if;
  fingerprint := encode(sha256(convert_to(jsonb_build_array(body,failure)::text,'UTF8')),'hex');
  select * into strict job from pf_internal.fx_runs where id=run_id for update;
  if job.completed_at is not null then
    if job.digest is distinct from fingerprint then raise exception 'payload_conflict'; end if;
    return job.outcome;
  end if;
  if job.outcome<>'running' or job.started_at<clock_timestamp()-interval '10 minutes' then
    raise exception 'run_unavailable';
  end if;
  result := failure;
  if body is not null then
    -- Roll back the entire pair on any invalid field or conflicting quote.
    begin
      if not (body is json object with unique keys) then raise exception 'invalid_response'; end if;
      data := body::json;
      if (data->>'result'='success' and data->>'base_code'='EUR'
        and json_typeof(data->'rates')='object'
        and json_typeof(data#>'{rates,EUR}')='number'
        and data#>>'{rates,EUR}' ~ '^1([.]0+)?$'
        and json_typeof(data#>'{rates,USD}')='number'
        and json_typeof(data#>'{rates,RUB}')='number'
        and json_typeof(data->'time_last_update_unix')='number'
        and json_typeof(data->'time_next_update_unix')='number'
        and json_typeof(data->'time_eol_unix')='number'
        and data->>'time_last_update_unix' ~ '^[1-9][0-9]{0,9}$'
        and data->>'time_next_update_unix' ~ '^[1-9][0-9]{0,9}$'
        and data->>'time_eol_unix' ~ '^[0-9]{1,10}$') is not true then
        raise exception 'invalid_response';
      end if;
      published := to_timestamp((data->>'time_last_update_unix')::bigint);
      upcoming := to_timestamp((data->>'time_next_update_unix')::bigint);
      eol := to_timestamp(nullif(data->>'time_eol_unix','0')::bigint);
      if published>clock_timestamp() or upcoming<=published or eol<=clock_timestamp() then
        raise exception 'invalid_response';
      end if;
      d := (published at time zone 'Europe/Nicosia')::date;
      usd := pf_internal.fx_inverse(data#>>'{rates,USD}');
      rub := pf_internal.fx_inverse(data#>>'{rates,RUB}');
      -- One transaction lock for the two supported currencies, also used by owner commands.
      perform pg_advisory_xact_lock(13,1);
      if exists(select from public.exchange_rates where source='exchangerate-api' and rate_date>d)
        then raise exception 'older_snapshot'; end if;
      insert into public.exchange_rates(currency_code,rate_date,rate_to_eur,source,fetched_at)
      values ('USD',d,usd,'exchangerate-api',statement_timestamp()),
             ('RUB',d,rub,'exchangerate-api',statement_timestamp())
      on conflict (currency_code,rate_date,source) do nothing;
      if exists(select from public.exchange_rates where source='exchangerate-api' and rate_date=d
        and ((currency_code='USD' and rate_to_eur<>usd) or (currency_code='RUB' and rate_to_eur<>rub)))
        then raise exception 'rate_conflict'; end if;
      result := case when d<job.day then 'stale' else 'success' end;
    exception
      when raise_exception then
        if sqlerrm not in ('invalid_response','invalid_quote','older_snapshot','rate_conflict') then raise; end if;
        result := sqlerrm;
      when data_exception then result := 'invalid_response';
    end;
  end if;
  update pf_internal.fx_runs set outcome=result,digest=fingerprint,completed_at=clock_timestamp(),
    published_at=published,next_update=upcoming,eol_at=eol where id=job.id;
  return result;
end $$;

create function public.claim_fx_run(run_id uuid) returns boolean
language sql volatile security invoker set search_path = ''
return pf_internal.claim_fx_run(run_id);
create function public.finish_fx_run(run_id uuid, body text, failure text) returns text
language sql volatile security invoker set search_path = ''
return pf_internal.finish_fx_run(run_id,body,failure);

revoke all on function pf_internal.fx_rate(text,date),pf_internal.fx_inverse(text),
  pf_internal.claim_fx_run(uuid),pf_internal.finish_fx_run(uuid,text,text),
  public.claim_fx_run(uuid),public.finish_fx_run(uuid,text,text)
  from public,anon,authenticated,authenticator,service_role;
grant execute on function pf_internal.claim_fx_run(uuid),pf_internal.finish_fx_run(uuid,text,text),
  public.claim_fx_run(uuid),public.finish_fx_run(uuid,text,text) to service_role;
