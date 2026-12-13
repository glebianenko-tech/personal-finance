-- Catch only the intended failure, not an unrelated violation.
create function pg_temp.reject(label text, statement text, expected text, key_name text default null)
returns void language plpgsql as $$
declare
  actual text;
begin
  begin
    execute statement;
  exception when others then
    get stacked diagnostics actual = constraint_name;
    if sqlstate = expected and (key_name is null or actual = key_name) then return; end if;
    raise exception 'PF_TEST_% unexpected SQLSTATE % (%)', label, sqlstate, actual;
  end;
  raise exception 'PF_TEST_% unexpectedly succeeded', label;
end
$$;

do $$
begin
  if not exists (select from user_settings where user_id=pg_temp.k(1) and ai_monthly_limit_eur=0
    and base_currency='EUR' and language='ru' and timezone='Europe/Nicosia'
    and notifications_enabled and debt_reminder_days=3) then raise exception 'PF_TEST_defaults'; end if;
  if round(1.005::numeric,2)<>1.01 or round(-1.005::numeric,2)<>-1.01 then
    raise exception 'PF_TEST_rounding';
  end if;
end
$$;

-- D-02 / NEG-31: no product cap. The typmod rounds BEFORE CHECK; raw precision belongs to future RPCs.
update user_settings set ai_monthly_limit_eur=2.00000001;
do $$
begin
  if exists (select from user_settings where ai_monthly_limit_eur<>2.00000001) then
    raise exception 'PF_TEST_budget_above_two';
  end if;
end
$$;
update user_settings set ai_monthly_limit_eur=99999999.99999999;
do $$
begin
  if exists (select from user_settings where ai_monthly_limit_eur<>99999999.99999999) then
    raise exception 'PF_TEST_budget_max';
  end if;
end
$$;
update user_settings set ai_monthly_limit_eur=0;
do $$
begin
  if exists (select from user_settings where ai_monthly_limit_eur<>0)
    or (-0.000000001)::numeric(16,8) <> 0 then raise exception 'PF_TEST_budget_zero'; end if;
end
$$;
select pg_temp.reject('NEG31_negative',$q$update user_settings set ai_monthly_limit_eur=-0.00000001$q$,'23514','settings_budget');
select pg_temp.reject('NEG31_overflow',$q$update user_settings set ai_monthly_limit_eur=100000000$q$,'22003');
select pg_temp.reject('NEG31_null',$q$update user_settings set ai_monthly_limit_eur=null$q$,'23502');
select pg_temp.reject('NEG31_invalid',$q$update user_settings set ai_monthly_limit_eur='invalid'$q$,'22P02');

do $$
declare
  field record;
  special text;
  count_fields int := 0;
begin
  for field in select * from information_schema.columns where table_schema='public' and data_type='numeric' loop
    count_fields := count_fields + 1;
    foreach special in array array['NaN','Infinity','-Infinity'] loop
      perform pg_temp.reject(field.column_name, format('update public.%I set %I=%L',field.table_name,field.column_name,special),
        case when special='NaN' then '23514' else '22003' end);
    end loop;
  end loop;
  if count_fields<>14 then raise exception 'PF_TEST_numeric_count'; end if;
end
$$;

-- Precision for every currency-bound entity, and immutable history.
select pg_temp.reject('currency_missing',$q$update accounts set currency_code='ZZZ' where id=pg_temp.k(16)$q$,'23503');
select pg_temp.reject('currency_duplicate',$q$insert into currencies select * from currencies$q$,'23505');
select pg_temp.reject('currency_scale',$q$update currencies set decimal_places=5$q$,'23514','currencies_scale');
select pg_temp.reject('currency_used',$q$update currencies set decimal_places=3 where code='USD'$q$,'23514','used_currency_scale');
select pg_temp.reject('currency_eur',$q$update exchange_rates set currency_code='EUR'$q$,'23514','rates_non_eur');
select pg_temp.reject('rate_zero',$q$update exchange_rates set rate_to_eur=0$q$,'23514','rates_value');
select pg_temp.reject('rate_negative',$q$update exchange_rates set rate_to_eur=-1$q$,'23514','rates_value');
select pg_temp.reject('rate_dup',$q$update exchange_rates set source='fixture' where id=pg_temp.k(42)$q$,'23505');
select pg_temp.reject('used_rate',$q$update exchange_rates set rate_to_eur=2 where id=pg_temp.k(40)$q$,'23514','used_rate');
select pg_temp.reject('rate_delete',$q$delete from exchange_rates where id=pg_temp.k(40)$q$,'23503');
select pg_temp.reject('fx_wrong_currency',$q$update transactions set to_fx_rate_id=pg_temp.k(41),to_amount_eur=.01 where id=pg_temp.k(67)$q$,'23514','historical_rate');
select pg_temp.reject('fx_future',$q$update transactions set operation_date='2025-12-01',from_account_id=pg_temp.k(11) where id=pg_temp.k(67)$q$,'23514','historical_rate');
select pg_temp.reject('fx_round',$q$update transactions set to_amount_eur=.90 where id=pg_temp.k(67)$q$,'23514','historical_rate');
update transactions set description='Test' where id=pg_temp.k(67);
select pg_temp.reject('fx_replace',$q$update transactions set description='Other',to_fx_rate_id=pg_temp.k(42),to_amount_eur=.90 where id=pg_temp.k(67)$q$,'23514','applied_rate');
select pg_temp.reject('fx_clear',$q$update transactions set to_fx_rate_id=null,to_amount_eur=null,fx_status='partial' where id=pg_temp.k(67)$q$,'23514','applied_rate');
select pg_temp.reject('fx_no_rate',$q$update transactions set to_amount_eur=0,fx_status='complete' where id=pg_temp.k(68)$q$,'23514','missing_rate');
select pg_temp.reject('fx_eur',$q$update transactions set from_amount_eur=null,fx_status='missing' where id=pg_temp.k(68)$q$,'23514','eur_side');
select pg_temp.reject('fx_partial',$q$update transactions set fx_status='partial' where id=pg_temp.k(52)$q$,'23514','transactions_fx_status');
select pg_temp.reject('fx_missing',$q$update transactions set fx_status='complete' where id=pg_temp.k(69)$q$,'23514','transactions_fx_status');
select pg_temp.reject('fx_complete',$q$update transactions set fx_status='missing' where id=pg_temp.k(67)$q$,'23514','transactions_fx_status');
select pg_temp.reject('scale_tx',$q$update transactions set from_amount=1.001 where id=pg_temp.k(69)$q$,'23514','currency_precision');
update transactions set from_fx_rate_id=pg_temp.k(40),from_amount_eur=.91,fx_status='partial' where id=pg_temp.k(69);
select pg_temp.reject('fx_from_clear',$q$update transactions set from_fx_rate_id=null,from_amount_eur=null,fx_status='missing' where id=pg_temp.k(69)$q$,'23514','applied_rate');
select pg_temp.reject('scale_debt',$q$update debts set principal_amount=.001$q$,'23514','currency_precision');
select pg_temp.reject('scale_schedule',$q$update debt_schedule set planned_interest=null,planned_principal=.001$q$,'23514','currency_precision');
select pg_temp.reject('scale_car',$q$update vehicle_valuations set amount=.001$q$,'23514','currency_precision');
select pg_temp.reject('overflow',$q$update vehicle_valuations set amount=10000000000000000$q$,'22003');
update vehicle_valuations set amount=9999999999999999.99 where amount=50;
update vehicle_valuations set amount=1.00001 where amount=0;
do $$
begin
  if not exists (select from vehicle_valuations where amount=1.0000) then raise exception 'PF_TEST_typmod'; end if;
end
$$;

select pg_temp.reject('amount_zero',$q$update transactions set from_amount=0 where id=pg_temp.k(52)$q$,'23514','transactions_from_amount');
select pg_temp.reject('amount_negative',$q$update transactions set to_amount=-1 where id=pg_temp.k(53)$q$,'23514','transactions_to_amount');
select pg_temp.reject('no_side',$q$update transactions set from_account_id=null,from_amount=null,from_amount_eur=null,fx_status='missing' where id=pg_temp.k(58)$q$,'23514','transactions_sides');
select pg_temp.reject('amount_only',$q$update transactions set to_amount=3 where id=pg_temp.k(52)$q$,'23514','transactions_to');
select pg_temp.reject('account_only',$q$update transactions set from_amount=null where id=pg_temp.k(52)$q$,'23514','transactions_from');
select pg_temp.reject('orphan_rate',$q$update transactions set from_fx_rate_id=pg_temp.k(41) where id=pg_temp.k(53)$q$,'23514','transactions_from');
select pg_temp.reject('transfer_self',$q$update transactions set to_account_id=from_account_id where id=pg_temp.k(59)$q$,'23514','transactions_sides');
select pg_temp.reject('transfer_one',$q$update transactions set type='transfer' where id=pg_temp.k(57)$q$,'23514','transactions_sides');
select pg_temp.reject('transfer_diff',$q$update transactions set to_amount=4,to_amount_eur=4 where id=pg_temp.k(59)$q$,'23514','transfer_amounts');
select pg_temp.reject('income_side',$q$update transactions set type='income',category_id=pg_temp.k(30) where id=pg_temp.k(52)$q$,'23514','transactions_sides');
select pg_temp.reject('expense_side',$q$update transactions set type='expense',category_id=pg_temp.k(31) where id=pg_temp.k(53)$q$,'23514','transactions_sides');
select pg_temp.reject('transfer_cat',$q$update transactions set category_id=pg_temp.k(31) where id=pg_temp.k(59)$q$,'23514','transactions_category');
select pg_temp.reject('sale_cat',$q$update transactions set category_id=pg_temp.k(30) where id=pg_temp.k(56)$q$,'23514','transactions_category');
select pg_temp.reject('income_cat',$q$update transactions set category_id=null where id=pg_temp.k(53)$q$,'23514','transactions_category');
select pg_temp.reject('type_cat',$q$update transactions set category_id=pg_temp.k(31) where id=pg_temp.k(53)$q$,'23503');
select pg_temp.reject('version',$q$update transactions set version=0$q$,'23514','transactions_version');
select pg_temp.reject('source',$q$update transactions set source='other'$q$,'23514','transactions_source');

select pg_temp.reject('opening_same',$q$update transactions set type='opening' where id=pg_temp.k(57)$q$,'23505');
select pg_temp.reject('opening_opposite',$q$update transactions set type='opening' where id=pg_temp.k(58)$q$,'23505');
select pg_temp.reject('opening_date',$q$update transactions set operation_date='2026-01-11' where id=pg_temp.k(50)$q$,'23514','opening_date');
select pg_temp.reject('predates_opening',$q$update transactions set operation_date='2026-01-09' where id=pg_temp.k(52)$q$,'23514','opening_date');
-- ERD §5: an opening can be entered later for the first day or a prior day.
-- Account 11 already has active transfers dated January 10.
insert into transactions(id,user_id,type,to_account_id,to_amount,to_amount_eur,fx_status,source,operation_date)
  values (pg_temp.k(110),pg_temp.k(1),'opening',pg_temp.k(11),1,1,'complete','manual','2026-01-10');
update transactions set operation_date='2026-01-09' where id=pg_temp.k(110);
update transactions set deleted_at=now(),operation_date='2026-01-11' where id=pg_temp.k(110);
select pg_temp.reject('opening_restore_late',$q$update transactions set deleted_at=null where id=pg_temp.k(110)$q$,'23514','opening_date');
update transactions set deleted_at=now() where id=pg_temp.k(50);
update transactions set type='opening' where id=pg_temp.k(58);
select pg_temp.reject('opening_restore',$q$update transactions set deleted_at=null where id=pg_temp.k(50)$q$,'23505');
select pg_temp.reject('account_currency',$q$update accounts set currency_code='USD' where id=pg_temp.k(10)$q$,'23514','account_history');
select pg_temp.reject('category_self',$q$update categories set parent_id=id$q$,'23514','categories_not_self');
select pg_temp.reject('category_parent_type',$q$update categories set parent_id=pg_temp.k(30) where id=pg_temp.k(31)$q$,'23503');
select pg_temp.reject('category_batch',$q$
  insert into categories(id,user_id,name,type,parent_id)
  select pg_temp.k(i),pg_temp.k(1),'Test','expense',pg_temp.k(p) from (values (101,102),(102,103),(103,102)) v(i,p)
$q$,'23514','categories_path');
update categories set parent_id=pg_temp.k(33) where id=pg_temp.k(34);
update categories set parent_id=pg_temp.k(34) where id=pg_temp.k(35);
select pg_temp.reject('category_cycle',$q$update categories set parent_id=pg_temp.k(35) where id=pg_temp.k(33)$q$,'23514','categories_path');
select pg_temp.reject('category_retype',$q$update categories set type='income' where id=pg_temp.k(33)$q$,'23503');
update categories set archived_at=now() where id=pg_temp.k(36);
select pg_temp.reject('archived_category',$q$update transactions set category_id=pg_temp.k(36) where id=pg_temp.k(52)$q$,'23514','active_category');
update accounts set archived_at=now() where id=pg_temp.k(16);
select pg_temp.reject('archived_account',$q$update transactions set from_account_id=pg_temp.k(16) where id=pg_temp.k(52)$q$,'23514','active_account');
update currencies set is_active=false where code='USD';
update transactions set description='Test',deleted_at=now() where id in (pg_temp.k(67),pg_temp.k(69));
select pg_temp.reject('inactive_currency',$q$update transactions set deleted_at=null where id=pg_temp.k(67)$q$,'23514','active_currency');
select pg_temp.reject('deleted_rate',$q$update exchange_rates set rate_to_eur=2 where id=pg_temp.k(40)$q$,'23514','used_rate');
select pg_temp.reject('deleted_history',$q$update accounts set currency_code='EUR' where id=pg_temp.k(12)$q$,'23514','account_history');
update currencies set is_active=true where code='USD';

select pg_temp.reject('debt_duplicate',$q$update debts set account_id=pg_temp.k(14) where id=pg_temp.k(71)$q$,'23505');
select pg_temp.reject('debt_type',$q$update accounts set type='bank' where id=pg_temp.k(14)$q$,'23514','used_debt_account');
select pg_temp.reject('debt_account',$q$update debts set account_id=pg_temp.k(10) where id=pg_temp.k(70)$q$,'23514');
select pg_temp.reject('principal',$q$update debts set principal_amount=0$q$,'23514','debts_principal');
select pg_temp.reject('interest',$q$update debts set interest_rate=-1$q$,'23514','debts_interest');
select pg_temp.reject('due',$q$update debts set due_date=start_date-1$q$,'23514','debts_dates');
select pg_temp.reject('empty_payment',$q$update debt_payments set principal_transaction_id=null,interest_transaction_id=null$q$,'23514','payments_operations');
select pg_temp.reject('same_payment',$q$update debt_payments set principal_transaction_id=interest_transaction_id where id=pg_temp.k(76)$q$,'23514','payments_operations');
select pg_temp.reject('other_schedule',$q$update debt_payments set schedule_id=pg_temp.k(74)$q$,'23503');
select pg_temp.reject('schedule_reparent',$q$update debt_schedule set debt_id=pg_temp.k(71) where id=pg_temp.k(73)$q$,'23503');
select pg_temp.reject('other_principal',$q$update debt_payments set principal_transaction_id=pg_temp.k(59) where id=pg_temp.k(76)$q$,'23514','payment_principal');
select pg_temp.reject('principal_twice',$q$update debt_payments set principal_transaction_id=pg_temp.k(54) where id=pg_temp.k(77)$q$,'23505');
select pg_temp.reject('principal_as_interest',$q$update debt_payments set interest_transaction_id=pg_temp.k(54) where id=pg_temp.k(77)$q$,'23514','payment_interest');
select pg_temp.reject('interest_as_principal',$q$update debt_payments set principal_transaction_id=pg_temp.k(55) where id=pg_temp.k(77)$q$,'23514','payment_principal');
select pg_temp.reject('parent_principal',$q$update transactions set to_account_id=pg_temp.k(11) where id=pg_temp.k(54)$q$,'23514','used_payment');
select pg_temp.reject('parent_interest',$q$update transactions set type='adjustment',category_id=null where id=pg_temp.k(55)$q$,'23514','used_payment');
select pg_temp.reject('schedule_sum',$q$update debt_schedule set planned_total=70$q$,'23514','schedule_sum');
select pg_temp.reject('schedule_component',$q$update debt_schedule set planned_interest=null,planned_principal=61$q$,'23514','schedule_principal');
select pg_temp.reject('schedule_interest',$q$update debt_schedule set planned_interest=-1,planned_principal=null$q$,'23514','schedule_interest');
select pg_temp.reject('schedule_zero',$q$update debt_schedule set planned_interest=null,planned_principal=null,planned_total=0$q$,'23514','schedule_total');
update debt_schedule set planned_interest=null;
update debt_schedule set planned_principal=null;
select pg_temp.reject('negative_car',$q$update vehicle_valuations set amount=-1$q$,'23514','valuations_amount');
select pg_temp.reject('duplicate_sale',$q$insert into vehicles(user_id,name,acquired_on,sold_transaction_id) select user_id,name,acquired_on,sold_transaction_id from vehicles where id=pg_temp.k(80)$q$,'23505');
select pg_temp.reject('wrong_sale',$q$update vehicles set sold_transaction_id=pg_temp.k(53) where id=pg_temp.k(80)$q$,'23514','vehicle_sale_type');
select pg_temp.reject('sale_retype',$q$update transactions set type='adjustment' where id=pg_temp.k(56)$q$,'23514','used_sale');
select pg_temp.reject('tokens',$q$update ai_usage set output_tokens=-1$q$,'23514','usage_tokens');
select pg_temp.reject('reserve',$q$update ai_usage set reserved_cost_eur=-1$q$,'23514','usage_reserved');
select pg_temp.reject('idempotency',$q$insert into operation_requests(user_id,idempotency_key,payload_hash) select user_id,idempotency_key,'other' from operation_requests$q$,'23505');
select pg_temp.reject('reminder',$q$update user_settings set debt_reminder_days=-1$q$,'23514','settings_reminder');
select pg_temp.reject('audit_parent',$q$delete from operation_requests where id=pg_temp.k(90)$q$,'23503');
select pg_temp.reject('auth_user',$q$delete from auth.users where id=pg_temp.k(1)$q$,'23503');
select pg_temp.reject('rules',$q$update categorization_rules set match_type='other'$q$,'23514','rules_match');
select pg_temp.reject('backup',$q$update backup_history set status='other'$q$,'23514','backup_status');
select pg_temp.reject('audit',$q$update audit_log set action='other'$q$,'23514','audit_action');
select pg_temp.reject('notification',$q$update notifications set status='other'$q$,'23514','notifications_status');
select pg_temp.reject('usage',$q$update ai_usage set status='other'$q$,'23514','usage_status');

-- Make the second owner's debt account available so the FK, not the UNIQUE key, rejects it.
insert into accounts(id,user_id,name,type,currency_code) values (pg_temp.k(22),pg_temp.k(2),'Test','loan','EUR');
-- Cross-owner writes as migration owner: FK enforcement is independent of RLS.
select pg_temp.reject('owner_1',$q$update transactions set from_account_id=pg_temp.k(20) where id=pg_temp.k(52)$q$,'23503');
select pg_temp.reject('owner_2',$q$update transactions set to_account_id=pg_temp.k(20) where id=pg_temp.k(53)$q$,'23503');
select pg_temp.reject('owner_3',$q$update transactions set category_id=pg_temp.k(32) where id=pg_temp.k(52)$q$,'23503');
select pg_temp.reject('owner_4',$q$update categories set parent_id=pg_temp.k(32) where id=pg_temp.k(31)$q$,'23503');
select pg_temp.reject('owner_5',$q$update debts set account_id=pg_temp.k(22) where id=pg_temp.k(70)$q$,'23503');
select pg_temp.reject('owner_6',$q$update debt_schedule set debt_id=pg_temp.k(72) where id=pg_temp.k(74)$q$,'23503');
select pg_temp.reject('owner_7',$q$update debt_payments set principal_transaction_id=pg_temp.k(62) where id=pg_temp.k(76)$q$,'23503');
select pg_temp.reject('owner_8',$q$update debt_payments set interest_transaction_id=pg_temp.k(63) where id=pg_temp.k(76)$q$,'23503');
select pg_temp.reject('owner_9',$q$update vehicle_valuations set vehicle_id=pg_temp.k(81)$q$,'23503');
select pg_temp.reject('owner_10',$q$update vehicles set sold_transaction_id=pg_temp.k(64) where id=pg_temp.k(80)$q$,'23503');
select pg_temp.reject('owner_11',$q$update categorization_rules set account_id=pg_temp.k(20)$q$,'23503');
select pg_temp.reject('owner_12',$q$update categorization_rules set category_id=pg_temp.k(32)$q$,'23503');
select pg_temp.reject('owner_13',$q$update notifications set debt_schedule_id=pg_temp.k(75)$q$,'23503');
select pg_temp.reject('owner_14',$q$update audit_log set request_id=pg_temp.k(91)$q$,'23503');
select pg_temp.reject('owner_15',$q$update debt_payments set schedule_id=pg_temp.k(75) where id=pg_temp.k(76)$q$,'23503');
select pg_temp.reject('owner_16',$q$update debt_payments set debt_id=pg_temp.k(72) where id=pg_temp.k(76)$q$,'23503');
