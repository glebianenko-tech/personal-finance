-- Structural validation only. Internal functions are not PostgREST endpoints.
create schema pf_internal;
revoke all on schema pf_internal from public, anon, authenticated, service_role;

-- A concurrent change can commit while waiting for a row lock. Predicate
-- checks after the wait must see it. Fail closed on a frozen snapshot.
create function pf_internal.require_fresh_snapshot() returns void
language plpgsql set search_path = '' as $$
begin
  if current_setting('transaction_isolation') in ('repeatable read','serializable') then
    raise exception 'Use READ COMMITTED for cross-row checks' using errcode = '25000';
  end if;
end
$$;

-- Lock each ancestor. A concurrent reparenting cannot commit a cycle:
-- it either sees the updated path or PostgreSQL aborts a deadlock victim.
create function pf_internal.category_path() returns trigger
language plpgsql set search_path = '' as $$
declare
  ancestor uuid := new.parent_id;
  visited uuid[] := array[new.id];
begin
  while ancestor is not null loop
    -- In a multi-row change the cycle need not contain the starting row.
    if ancestor = any(visited) then
      raise exception 'Category cycle' using errcode = '23514', constraint = 'categories_path';
    end if;
    visited := array_append(visited, ancestor);
    select parent_id into ancestor from public.categories
      where user_id = new.user_id and id = ancestor for share;
  end loop;
  return null;
end
$$;
create trigger categories_path after insert or update of parent_id, user_id, id on public.categories
  for each row execute function pf_internal.category_path();

-- NUMERIC has already been coerced here. Future RPCs must validate raw input first.
create function pf_internal.check_scale(code_arg char(3), amounts numeric[], new_entry boolean)
returns void language plpgsql set search_path = '' as $$
declare
  places smallint;
  active boolean;
begin
  select decimal_places, is_active into strict places, active
    from public.currencies where code = code_arg for share;
  if new_entry and not active then
    raise exception 'Inactive currency' using errcode = '23514', constraint = 'active_currency';
  end if;
  if exists (select from unnest(amounts) a where a <> trunc(a, places)) then
    raise exception 'Currency precision' using errcode = '23514', constraint = 'currency_precision';
  end if;
end
$$;

create function pf_internal.validate_side(
  currency_arg char(3), amount numeric, rate_id uuid, eur numeric, effective_on date, new_entry boolean
) returns void language plpgsql set search_path = '' as $$
declare
  rate public.exchange_rates;
begin
  perform pf_internal.check_scale(currency_arg, array[amount], new_entry);
  if currency_arg = 'EUR' then
    if rate_id is not null or eur is distinct from round(amount, 2) then
      raise exception 'EUR side uses unit rate' using errcode = '23514', constraint = 'eur_side';
    end if;
  elsif rate_id is null then
    if eur is not null then
      raise exception 'Missing rate' using errcode = '23514', constraint = 'missing_rate';
    end if;
  else
    select * into strict rate from public.exchange_rates where id = rate_id for share;
    if rate.currency_code <> currency_arg or rate.rate_date > effective_on
       or eur is distinct from round(amount * rate.rate_to_eur, 2) then
      raise exception 'Invalid historical conversion' using errcode = '23514', constraint = 'historical_rate';
    end if;
  end if;
end
$$;

create function pf_internal.transaction_links() returns trigger
language plpgsql set search_path = '' as $$
declare
  account public.accounts;
  from_currency char(3);
  to_currency char(3);
  new_entry boolean := tg_op = 'INSERT' or (old.deleted_at is not null and new.deleted_at is null);
  new_side boolean;
begin
  perform pf_internal.require_fresh_snapshot();
  -- Serialize the history checks on both parent accounts in stable order.
  for account in select * from public.accounts
      where user_id = new.user_id and id in (new.from_account_id, new.to_account_id)
      order by id for no key update
  loop
    new_side := new_entry or (account.id is distinct from old.from_account_id and account.id is distinct from old.to_account_id);
    if new_side and account.archived_at is not null then
      raise exception 'Archived account' using errcode = '23514', constraint = 'active_account';
    end if;
    if new.deleted_at is null and exists (
      select from public.transactions t
      where t.user_id = new.user_id and t.deleted_at is null and t.id <> new.id
        and (t.from_account_id = account.id or t.to_account_id = account.id)
        and ((t.type = 'opening' and t.operation_date > new.operation_date)
          or (new.type = 'opening' and t.operation_date < new.operation_date))
    ) then
      raise exception 'Opening after history' using errcode = '23514', constraint = 'opening_date';
    end if;
    if account.id = new.from_account_id then
      from_currency := account.currency_code;
      perform pf_internal.validate_side(from_currency, new.from_amount, new.from_fx_rate_id,
        new.from_amount_eur, new.operation_date, new_side);
    else
      to_currency := account.currency_code;
      perform pf_internal.validate_side(to_currency, new.to_amount, new.to_fx_rate_id,
        new.to_amount_eur, new.operation_date, new_side);
    end if;
  end loop;
  if from_currency = to_currency and new.from_amount <> new.to_amount then
    raise exception 'Unequal transfer' using errcode = '23514', constraint = 'transfer_amounts';
  end if;
  -- Keep an applied rate when editing metadata. A missing side can still
  -- receive its first conversion later.
  if tg_op = 'UPDATE' and old.operation_date = new.operation_date and (
    (old.from_fx_rate_id is not null and old.from_account_id = new.from_account_id
      and old.from_amount = new.from_amount and old.from_fx_rate_id is distinct from new.from_fx_rate_id)
    or (old.to_fx_rate_id is not null and old.to_account_id = new.to_account_id
      and old.to_amount = new.to_amount and old.to_fx_rate_id is distinct from new.to_fx_rate_id)
  ) then
    raise exception 'Applied rate changed' using errcode = '23514', constraint = 'applied_rate';
  end if;
  if new.category_id is not null and (new_entry or new.category_id is distinct from old.category_id) then
    perform from public.categories where user_id = new.user_id and id = new.category_id
      and archived_at is null for share;
    if not found then
      raise exception 'Archived category' using errcode = '23514', constraint = 'active_category';
    end if;
  end if;
  return null;
end
$$;
create trigger transaction_links after insert or update on public.transactions
  for each row execute function pf_internal.transaction_links();

create function pf_internal.debt_currency() returns trigger
language plpgsql set search_path = '' as $$
declare
  account public.accounts;
  amounts numeric[];
begin
  if tg_table_name = 'debts' then
    select * into strict account from public.accounts
      where (user_id,id) = (new.user_id,new.account_id) for share;
    if account.type not in ('credit_card','loan','mortgage','debt','receivable') then
      raise exception 'Incompatible account' using errcode = '23514', constraint = 'debt_account_type';
    end if;
    amounts := array[new.principal_amount];
  else
    select a.* into strict account from public.debts d join public.accounts a on d.account_id = a.id
      where (d.user_id,d.id) = (new.user_id,new.debt_id) for share of d, a;
    amounts := array[new.planned_total,new.planned_principal,new.planned_interest];
  end if;
  perform pf_internal.check_scale(account.currency_code, amounts, tg_op = 'INSERT');
  return null;
end
$$;
create trigger debts_currency after insert or update on public.debts
  for each row execute function pf_internal.debt_currency();
create trigger schedule_currency after insert or update on public.debt_schedule
  for each row execute function pf_internal.debt_currency();

create function pf_internal.valuation_currency() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pf_internal.check_scale(new.currency_code, array[new.amount],
    tg_op = 'INSERT' or old.currency_code <> new.currency_code);
  return null;
end
$$;
create trigger valuation_currency after insert or update on public.vehicle_valuations
  for each row execute function pf_internal.valuation_currency();

-- Each operation can occupy only one column: the two roles have disjoint
-- transaction types, unique keys within each role, and protected parent types.
create function pf_internal.payment_links() returns trigger
language plpgsql set search_path = '' as $$
declare
  debt_account uuid;
  item public.transactions;
begin
  select account_id into strict debt_account from public.debts
    where (user_id,id) = (new.user_id,new.debt_id) for share;
  for item in select * from public.transactions where user_id = new.user_id
      and id in (new.principal_transaction_id,new.interest_transaction_id) order by id for share
  loop
    if item.id = new.principal_transaction_id then
      if item.type <> 'transfer' or debt_account not in (item.from_account_id,item.to_account_id) then
        raise exception 'Invalid principal operation' using errcode = '23514', constraint = 'payment_principal';
      end if;
    elsif item.type not in ('income','expense') then
      raise exception 'Invalid interest operation' using errcode = '23514', constraint = 'payment_interest';
    end if;
  end loop;
  return null;
end
$$;
create trigger payment_links after insert or update on public.debt_payments
  for each row execute function pf_internal.payment_links();

create function pf_internal.vehicle_sale() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform from public.transactions where (user_id,id) = (new.user_id,new.sold_transaction_id)
    and type = 'asset_sale' for share;
  if not found then
    raise exception 'Invalid vehicle sale' using errcode = '23514', constraint = 'vehicle_sale_type';
  end if;
  return null;
end
$$;
create trigger vehicle_sale after insert or update on public.vehicles
  for each row when (new.sold_transaction_id is not null) execute function pf_internal.vehicle_sale();

-- FK checks protect identity. Protect other referenced attributes as well,
-- including the history of soft-deleted operations.
create function pf_internal.guard_parent() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pf_internal.require_fresh_snapshot();
  case tg_table_name
    when 'currencies' then
      if exists (select from public.accounts where currency_code = old.code)
         or exists (select from public.vehicle_valuations where currency_code = old.code) then
        raise exception 'Currency in use' using errcode = '23514', constraint = 'used_currency_scale';
      end if;
    when 'exchange_rates' then
      if exists (select from public.transactions where old.id in (from_fx_rate_id,to_fx_rate_id)) then
        raise exception 'Rate in use' using errcode = '23514', constraint = 'used_rate';
      end if;
    when 'accounts' then
      if old.currency_code <> new.currency_code and exists (
        select from public.transactions where old.id in (from_account_id,to_account_id)
      ) then
        raise exception 'Account has history' using errcode = '23514', constraint = 'account_history';
      end if;
      if (old.currency_code <> new.currency_code or new.type not in ('credit_card','loan','mortgage','debt','receivable'))
        and exists (select from public.debts where account_id = old.id) then
        raise exception 'Debt account in use' using errcode = '23514', constraint = 'used_debt_account';
      end if;
    when 'debts' then
      if exists (select from public.debt_schedule where debt_id = old.id)
         or exists (select from public.debt_payments where debt_id = old.id) then
        raise exception 'Debt has dependents' using errcode = '23514', constraint = 'used_debt';
      end if;
    when 'transactions' then
      if new.type <> 'asset_sale' and exists (select from public.vehicles where sold_transaction_id = old.id) then
        raise exception 'Sale in use' using errcode = '23514', constraint = 'used_sale';
      end if;
      if exists (
        select from public.debt_payments p join public.debts d on d.id = p.debt_id
        where (p.principal_transaction_id = old.id and
              (new.type <> 'transfer' or d.account_id not in (new.from_account_id,new.to_account_id)))
           or (p.interest_transaction_id = old.id and new.type not in ('expense','income'))
      ) then
        raise exception 'Payment in use' using errcode = '23514', constraint = 'used_payment';
      end if;
  end case;
  return null;
end
$$;
create trigger currency_guard after update on public.currencies for each row
  when (old.decimal_places <> new.decimal_places) execute function pf_internal.guard_parent();
create trigger rate_guard after update on public.exchange_rates for each row
  when (old.* is distinct from new.*) execute function pf_internal.guard_parent();
create trigger account_guard after update on public.accounts for each row
  when (old.currency_code <> new.currency_code or old.type <> new.type) execute function pf_internal.guard_parent();
create trigger debt_guard after update on public.debts for each row
  when (old.account_id <> new.account_id) execute function pf_internal.guard_parent();
create trigger transaction_guard after update on public.transactions for each row
  when (old.type <> new.type or old.from_account_id is distinct from new.from_account_id
    or old.to_account_id is distinct from new.to_account_id) execute function pf_internal.guard_parent();

revoke all on all functions in schema pf_internal from public, anon, authenticated, service_role;
