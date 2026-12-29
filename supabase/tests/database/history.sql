grant execute on function pg_temp.k(integer) to authenticated;
-- Exercise the small ledger before adding the performance fixtures.
insert into transactions(id,user_id,type,from_account_id,from_amount,from_amount_eur,category_id,
  operation_date,fx_status,source,description,parent_transaction_id,deleted_at)
select pg_temp.k(i),pg_temp.k(1),'expense',pg_temp.k(10),1,1,pg_temp.k(34),
  '2026-01-10','complete','manual','linked fee',pg_temp.k(67),case when i=702 then now() end
from generate_series(701,702) i;
do $$
declare
  original jsonb;
  result jsonb;
  fee jsonb;
  side_id int;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  set local role authenticated;
  original:=read_history(deletion=>'all');
  reset role;
  insert into exchange_rates(currency_code,rate_date,rate_to_eur,source)
    values ('USD','2026-01-11',0.7,'fixture'),('RUB','2026-01-11',0.02,'fixture');
  set local role authenticated;
  result:=read_history(deletion=>'all');
  if result is distinct from original or result->>'more' is distinct from 'false'
    then raise exception 'PF_TEST_history_revaluation'; end if;
  if exists (
    select from (values
      (50,'opening',null,'100.0000',null,'100.00'),(51,'opening','500.0000',null,'500.00',null),
      (57,'adjustment',null,'1.0000',null,'1.00'),(58,'adjustment','2.0000',null,'2.00',null),
      (56,'asset_sale',null,'42.0000',null,'42.00'),
      (67,'transfer','1.0000','1.0000','1.00','0.91'),
      (68,'transfer','1.0000','100.0000','1.00',null),
      (69,'transfer','1.0000','80.0000',null,null)
    ) v(i,kind,debit,credit,debit_eur,credit_eur)
    where not exists (
      select from jsonb_array_elements(result->'rows') r
      where r->>'id'=pg_temp.k(i)::text and r->>'type'=kind
        and r#>>'{outgoing,amount}' is not distinct from debit
        and r#>>'{incoming,amount}' is not distinct from credit
        and r#>'{outgoing,eur}' is not distinct from
          case when debit is not null then coalesce(to_jsonb(debit_eur),'null') end
        and r#>'{incoming,eur}' is not distinct from
          case when credit is not null then coalesce(to_jsonb(credit_eur),'null') end
    )
  ) then raise exception 'PF_TEST_history_sides'; end if;
  foreach side_id in array array[10,12] loop
    if not (read_history(account_filter=>pg_temp.k(side_id),kind=>'transfer')->'rows'
      @> jsonb_build_array(jsonb_build_object('id',pg_temp.k(67))))
      then raise exception 'PF_TEST_history_transfer_side'; end if;
  end loop;
  fee:=read_history(category_filter=>pg_temp.k(34),kind=>'expense');
  if jsonb_array_length(fee->'rows')<>1 or fee#>>'{rows,0,id}' is distinct from pg_temp.k(701)::text
    or fee#>>'{rows,0,parent}' is distinct from pg_temp.k(67)::text
    or read_history('linked fee',kind=>'transfer',deletion=>'all')->'rows'<>'[]'::jsonb
    or read_history('linked fee',account_filter=>pg_temp.k(12))->'rows'<>'[]'::jsonb
    or read_history('linked fee',deletion=>'deleted')#>>'{rows,0,id}' is distinct from pg_temp.k(702)::text
    or jsonb_array_length(read_history('linked fee',deletion=>'all')->'rows')<>2
    then raise exception 'PF_TEST_history_fee'; end if;
  reset role;
  perform set_config('request.jwt.claims','{}',true);
end $$;
insert into transactions(user_id,type,from_account_id,from_amount,from_amount_eur,from_fx_rate_id,category_id,
  description,operation_date,created_at,fx_status,source,deleted_at)
select pg_temp.k(1),'expense',pg_temp.k(13),case when i<=51 then 0.01 else 10 end,
  case when i<=51 then 0 end,case when i<=51 then pg_temp.k(41) end,
  pg_temp.k(33),case when i<=51 then 'Ёж%_!' else 'ЁжABC!' end,
  date '2026-03-01'-(case when i<=51 then 0 else i%365 end),
  timestamptz '2026-03-01 10:00:00.123456Z' - (case when i=51 then interval '1 microsecond' else interval '0' end),
  case when i<=51 then 'complete' else 'missing' end,'manual',case when i>51 and i%10=0 then now() end
from generate_series(1,10000) i;
update accounts set archived_at=now() where id=pg_temp.k(13);
update categories set archived_at=now() where id=pg_temp.k(33);
analyze transactions;

set local role authenticated;
do $$
declare
  p jsonb;
  last_row jsonb;
  bad int;
begin
  if not exists(select from pg_proc where oid='public.read_history'::regproc and provolatile='s'
      and prosqlbody is not null and not prosecdef and proconfig=array['search_path=""'])
    then raise exception 'PF_TEST_history_binding'; end if;
  begin
    perform read_history();
    raise exception 'PF_TEST_history_session';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(1),'session_id',pg_temp.k(120),
    'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
    jsonb_build_object('personal_finance_owner',true))::text,true);
  p:=read_history('ёж%_', '2026-03-01','2026-03-01',pg_temp.k(13),pg_temp.k(33),'expense');
  last_row:=p#>'{rows,49}';
  if jsonb_array_length(p->'rows') is distinct from 50 or p->>'more' is distinct from 'true'
    or last_row->>'time' is distinct from '2026-03-01T10:00:00.123456Z'
    or last_row#>>'{outgoing,amount}' is distinct from '0.0100'
    or last_row#>'{outgoing,eur}' is distinct from '"0.00"'::jsonb
    or (select count(distinct r->>'id') from jsonb_array_elements(p->'rows') r)<>50
    then raise exception 'PF_TEST_history_first'; end if;
  p:=read_history('ёж%_',cursor_date=>'2026-03-01',cursor_time=>last_row->>'time',cursor_id=>(last_row->>'id')::uuid);
  if jsonb_array_length(p->'rows')<>1 or p->>'more'<>'false'
    or p#>>'{rows,0,time}' is distinct from '2026-03-01T10:00:00.123455Z'
    then raise exception 'PF_TEST_history_cursor'; end if;
  if read_history(deletion=>'deleted')#>'{rows,0,outgoing,eur}' is distinct from 'null'::jsonb
    or read_history(deletion=>'deleted')#>>'{rows,0,deleted}' is distinct from 'true'
    or read_history(account_filter=>pg_temp.k(20),deletion=>'all')->'rows'<>'[]'::jsonb
    or read_history(account_filter=>pg_temp.k(11),kind=>'transfer')#>>'{rows,0,id}' is distinct from pg_temp.k(59)::text
    or read_history('ёж%_',category_filter=>pg_temp.k(31))->'rows'<>'[]'::jsonb
    then raise exception 'PF_TEST_history_filters'; end if;
  perform read_history(repeat('я',200));
  for bad in 1..10 loop
    begin
      perform read_history(search_text=>repeat('я',case when bad=1 then 201 else 0 end),
        cursor_date=>case when bad in (2,3,4,5) then current_date end,
        cursor_id=>case when bad in (3,4,5,6) then pg_temp.k(10) end,
        cursor_time=>case when bad=4 then '2026-03-01T10:00:00.123Z' when bad=5 then 'infinity' end,
        deletion=>case when bad=7 then 'other' else 'active' end,
        kind=>case when bad=8 then 'other' end,
        start_date=>case when bad=9 then current_date+1 when bad=10 then 'infinity'::date end,end_date=>current_date);
      raise exception 'PF_TEST_history_invalid_%',bad;
    exception when data_exception then null; end;
  end loop;
end $$;
