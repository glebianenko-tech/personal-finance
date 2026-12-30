-- Isolated two-session fixtures. IDs are disjoint from the other race cases.
insert into accounts(id,user_id,name,type,currency_code)
select md5('dev008-test-'||(2000+i))::uuid,md5('dev008-test-1')::uuid,'Test','bank',
  case when i in (3,4) then 'USD' else 'EUR' end from generate_series(1,8) i;
insert into transactions(id,user_id,type,from_account_id,from_amount,from_amount_eur,
  category_id,operation_date,fx_status,source,deleted_at)
select md5('dev008-test-'||(2100+i))::uuid,md5('dev008-test-1')::uuid,
  case when i=7 then 'adjustment' else 'expense' end,md5('dev008-test-'||(2000+i))::uuid,
  10,case when i not in (3,4) then 10 end,
  case when i<>7 then md5('dev008-test-31')::uuid end,current_date-1,
  case when i in (3,4) then 'missing' else 'complete' end,'manual',
  case when i in (1,2,6) then now() end
from generate_series(1,8) i;
