-- Synthetic identifiers only. Rolled back on Local. Race fixtures live only in the isolated stack.
create function pg_temp.k(i int) returns uuid language sql immutable as $$
  select md5('dev008-test-' || i)::uuid
$$;
insert into auth.users(id) values (pg_temp.k(1)),(pg_temp.k(2));
update auth.users set raw_app_meta_data='{"personal_finance_owner":true}',is_anonymous=false where id=pg_temp.k(1);
insert into auth.sessions(id,user_id,created_at,updated_at) values(pg_temp.k(120),pg_temp.k(1),now(),now());
insert into public.profiles(id,display_name) values (pg_temp.k(1),'Test A'),(pg_temp.k(2),'Test B');
insert into public.user_settings(user_id) values (pg_temp.k(1)),(pg_temp.k(2));

insert into public.accounts(id,user_id,name,type,currency_code)
select pg_temp.k(i),pg_temp.k(owner_id),'Test',kind,currency from (values
 (10,1,'bank','EUR'),(11,1,'cash','EUR'),(12,1,'wallet','USD'),(13,1,'cash','RUB'),
 (14,1,'loan','EUR'),(15,1,'receivable','EUR'),(16,1,'cash','EUR'),(17,1,'bank','USD'),
 (18,1,'bank','EUR'),(19,1,'bank','EUR'),(20,2,'cash','EUR'),(21,2,'loan','EUR')
 ,(121,1,'bank','EUR'),(122,1,'bank','EUR'),(123,1,'bank','EUR'),(124,1,'bank','EUR'),(125,1,'bank','EUR')
) v(i,owner_id,kind,currency);

insert into public.categories(id,user_id,name,type)
select pg_temp.k(i),pg_temp.k(owner_id),'Test',kind from (values
 (30,1,'income'),(31,1,'expense'),(32,2,'expense'),(33,1,'expense'),(34,1,'expense'),
 (35,1,'expense'),(36,1,'expense')
) v(i,owner_id,kind);
insert into public.exchange_rates(id,currency_code,rate_to_eur,rate_date,source)
values (pg_temp.k(40),'USD',0.905,'2026-01-01','fixture'),(pg_temp.k(41),'RUB',0.01,'2026-01-01','fixture'),
 (pg_temp.k(42),'USD',0.900000000001,'2026-01-01','second');

insert into public.transactions(id,user_id,type,from_account_id,to_account_id,from_amount,to_amount,
  from_amount_eur,to_amount_eur,category_id,operation_date,fx_status,source)
select pg_temp.k(i),pg_temp.k(owner_id),kind,pg_temp.k(f),pg_temp.k(t),x,y,x,y,pg_temp.k(cat),date '2026-01-10','complete','manual'
from (values
 (50,1,'opening',null,10,null,100,null),(51,1,'opening',14,null,500,null,null),
 (52,1,'expense',10,null,5,null,31),(53,1,'income',null,10,null,4,30),
 (54,1,'transfer',10,14,20,20,null),(55,1,'expense',10,null,1,null,31),
 (56,1,'asset_sale',null,10,null,42,null),(57,1,'adjustment',null,10,null,1,null),
 (58,1,'adjustment',10,null,2,null,null),(59,1,'transfer',10,11,2,2,null),
 (60,1,'transfer',10,14,3,3,null),(61,1,'asset_sale',null,11,null,5,null),
 (62,2,'transfer',20,21,5,5,null),(63,2,'expense',20,null,1,null,32),
 (64,2,'asset_sale',null,20,null,3,null),(65,1,'transfer',10,14,2,2,null),
 (66,1,'expense',10,null,1,null,31)
) v(i,owner_id,kind,f,t,x,y,cat);
insert into public.transactions(id,user_id,type,from_account_id,to_account_id,from_amount,to_amount,
  from_amount_eur,to_amount_eur,to_fx_rate_id,operation_date,fx_status,source) values
 (pg_temp.k(67),pg_temp.k(1),'transfer',pg_temp.k(10),pg_temp.k(12),1,1,1,0.91,pg_temp.k(40),'2026-01-10','complete','text'),
 (pg_temp.k(68),pg_temp.k(1),'transfer',pg_temp.k(10),pg_temp.k(13),1,100,1,null,null,'2026-01-10','partial','manual'),
 (pg_temp.k(69),pg_temp.k(1),'transfer',pg_temp.k(12),pg_temp.k(13),1,80,null,null,null,'2026-01-10','missing','restore');

insert into public.debts(id,user_id,account_id,counterparty,principal_amount,start_date)
select pg_temp.k(i),pg_temp.k(owner_id),pg_temp.k(a),'Test',500,'2026-01-01'
from (values (70,1,14),(71,1,15),(72,2,21)) v(i,owner_id,a);
insert into public.debt_schedule(id,user_id,debt_id,due_date,planned_total,planned_principal,planned_interest)
select pg_temp.k(i+3),pg_temp.k(owner_id),pg_temp.k(i),'2026-01-10',60,55,5
from (values (70,1),(71,1),(72,2)) v(i,owner_id);
insert into public.debt_payments(id,user_id,debt_id,schedule_id,principal_transaction_id,interest_transaction_id)
values (pg_temp.k(76),pg_temp.k(1),pg_temp.k(70),pg_temp.k(73),pg_temp.k(54),pg_temp.k(55)),
       (pg_temp.k(77),pg_temp.k(1),pg_temp.k(70),pg_temp.k(73),null,pg_temp.k(52));
insert into public.vehicles(id,user_id,name,acquired_on,sold_transaction_id)
values (pg_temp.k(80),pg_temp.k(1),'Test','2025-01-01',pg_temp.k(56)),
       (pg_temp.k(81),pg_temp.k(2),'Test','2025-01-01',null);
insert into public.vehicle_valuations(user_id,vehicle_id,amount,currency_code,valuation_date)
select pg_temp.k(1),pg_temp.k(80),x,'EUR','2026-01-01' from (values (0),(50)) v(x);

insert into public.categorization_rules(user_id,pattern,match_type,transaction_type,category_id,account_id)
values (pg_temp.k(1),'Test','exact','expense',pg_temp.k(31),pg_temp.k(10));
insert into public.ai_usage(user_id,provider,model,input_tokens,output_tokens,reserved_cost_eur,billing_period,status)
values (pg_temp.k(1),'test','test',0,0,0.00000001,'2026-01-01','reserved');
insert into public.operation_requests(id,user_id,idempotency_key,payload_hash)
values (pg_temp.k(90),pg_temp.k(1),pg_temp.k(93),'test'),(pg_temp.k(91),pg_temp.k(2),pg_temp.k(93),'test');
insert into public.audit_log(user_id,entity_type,entity_id,action,request_id)
values (pg_temp.k(1),'account',pg_temp.k(10),'create',pg_temp.k(90));
insert into public.backup_history(user_id,status) values (pg_temp.k(1),'running');
insert into public.notifications(user_id,debt_schedule_id,type,scheduled_at,status)
values (pg_temp.k(1),pg_temp.k(73),'debt_payment',now(),'scheduled');
