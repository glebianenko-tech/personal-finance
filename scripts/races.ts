import { testProject } from './test-project.ts'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

type Race = [string, string, string, string, boolean?]

const owner = `select set_config('request.jwt.claims',jsonb_build_object('sub',k(1),'session_id',k(120),
  'exp',extract(epoch from now())+3600,'role','authenticated','app_metadata',
  jsonb_build_object('personal_finance_owner',true))::text,true); set local role authenticated;`
const fields = '{"name":"Test","currency_code":"EUR","type":"bank","institution":null,"description":null}'
const move = (id: number) => `insert into transactions(user_id,type,to_account_id,to_amount,to_amount_eur,fx_status,source,operation_date)
  values(k(1),'adjustment',k(${id}),1,1,'complete','manual',current_date)`
function change(id: number, patch?: string) {
  const action = patch ? 'update' : 'archive'
  const next = patch ? `, 'fields','${fields}'::jsonb || '${patch}'::jsonb` : ''
  return owner + `select public.${action}_account(gen_random_uuid(),jsonb_build_object(
    'id',k(${id}),'expected','${fields}'::jsonb || '{"archived_at":null}'::jsonb${next}))`
}
const create = owner + `select public.create_account(k(128),jsonb_build_object(
  'fields','${fields}'::jsonb,'amount','1','date','2026-01-01'))`
const rate = owner + `select public.add_manual_rate(gen_random_uuid(),
  '{"date":"2026-01-01","currency":"RUB","value":"0.01"}')`
const fill = owner + `select public.complete_missing_fx(gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(
  jsonb_build_object('id',k(68),'side','to','version',1,'rate',
    (select id from exchange_rates where currency_code='RUB' and source='manual')))))`
const category = (id:number,parent?:number) => owner + `select public.${parent ? 'update' : 'archive'}_category(
  gen_random_uuid(),jsonb_build_object('id',k(${id}),'version',1${parent ? ", 'name','Test','parent_id',k("+parent+")" : ''}))`
const addChild = (id:number,key:number) => owner + `select public.create_category(k(${key}),
  jsonb_build_object('type','expense','name','Child','parent_id',k(${id})))`
const expense = (id:number) => `insert into transactions(user_id,type,from_account_id,from_amount,from_amount_eur,
  category_id,fx_status,source,operation_date) values(k(1),'expense',k(10),1,1,k(${id}),'complete','manual',current_date)`
const restoreChild = (id:number) => owner + `select public.restore_category(gen_random_uuid(),
  jsonb_build_object('id',k(${id}),'version',1))`
const recordExpense = (key:number,account=18,cat=31) => owner + `select public.create_transaction(k(${key}),
  jsonb_build_object('owner',k(1),'account',k(${account}),'currency','EUR','category',k(${cat}),
    'version',1,'type','expense','amount','1','date',current_date,'description',null))`
const income = owner + `select public.create_transaction(k(960),
  jsonb_build_object('owner',k(1),'account',k(950),'currency','EUR','category',k(30),
    'version',1,'type','income','amount','3','date',current_date,'description',null))`
// Both quotes value 15 USD at 13.50 EUR. Only the applicable quote ID changes.
const replaceQuote = owner + `select public.add_manual_rate(k(962),
  jsonb_build_object('currency','USD','date',current_date,'value','0.900002'))`
const resolveExpense = (key:number) => owner + `select public.resolve_transaction(k(${key}),jsonb_build_object('owner',k(1)))`
const transfer = (key:number,from=800,to=801,fee='1',cat=31) => owner + `select public.create_transaction(k(${key}),
  jsonb_build_object('owner',k(1),'type','transfer','account',k(${from}),'toAccount',k(${to}),
    'expected','${fields}'::jsonb || '{"archived_at":null}'::jsonb,'toExpected','${fields}'::jsonb || '{"archived_at":null}'::jsonb,
    'amount','5','toAmount','5','date',current_date,'description',null,
    'fee',jsonb_build_object('account',k(${from}),'amount','${fee}','category',k(${cat}),'version',1)))`
const attach = (parent:number) => `insert into transactions(user_id,type,from_account_id,from_amount,from_amount_eur,
  category_id,fx_status,source,operation_date,parent_transaction_id)
  values(k(1),'expense',k(10),1,1,k(31),'complete','manual','2026-01-10',k(${parent}))`
const principal = (id:number) =>
  `insert into debt_payments(user_id,debt_id,principal_transaction_id) values(k(1),k(70),k(${id}))`
function reconcile(key:number,id:number) {
  return owner + `select public.create_transaction(k(${key}),p || jsonb_build_object('preview',public.preview_reconciliation(p)))
    from (select jsonb_build_object('owner',k(1),'type','adjustment','account',k(${id}),'date',current_date,
      'actual','15','expected',public.read_accounts(k(${id}))#>'{0,snapshot}') p) input`
}
const removeTransfer = (key:number) => owner + `select public.create_transaction(k(${key}),
  jsonb_build_object('type','lifecycle','owner',k(1),'changes',null,'action','delete',
    'guard',public.read_transaction(jsonb_build_object('owner',k(1),'id',k(834)))->'guard'))`
// Each case gets one account, one pre-existing transaction and two known keys.
// Both sessions read version 1 while the winner is still uncommitted.
function lifecycleRace(i:number, first:string, second:string, expected:string):Race {
  const account = 2000+i
  const id = 2100+i
  function command(action:string,key:number) {
    if (action==='archive') return change(account).replace('gen_random_uuid()', 'k('+key+')')
    if (action==='expense') return recordExpense(key,account)
    if (action==='fill') return owner + `select public.complete_missing_fx(k(${key}),jsonb_build_object('items',
      jsonb_build_array(jsonb_build_object('id',k(${id}),'side','from','version',1,'rate',
        (select id from exchange_rates where currency_code='USD' and rate_date=current_date-1 and source='manual')))))`
    const input = action==='update' ? `jsonb_build_object('account',k(${account}),'date',current_date,
      'actual','15','expected',read_accounts(k(${account}))#>'{0,snapshot}','description',null,
      'preview',preview_reconciliation(jsonb_build_object('account',k(${account}),'date',current_date,
        'actual','15','expected',read_accounts(k(${account}))#>'{0,snapshot}','owner',k(1),
        'type','adjustment','exclude',k(${id}))))` : 'null'
    const checkReplay = i===8 ? ` = jsonb_build_object('manual_transaction','changed','type','lifecycle',
      'id',k(${id}),'action','delete','version',2)` : ''
    const call = `public.create_transaction(k(${key}),jsonb_build_object('owner',k(1),
      'type','lifecycle','action','${action}','changes',${input},
      'guard',read_transaction(jsonb_build_object('owner',k(1),'id',k(${id})))->'guard'))`
    return owner + (checkReplay ? `do $$ begin
      if (${call}${checkReplay}) is not true then raise exception 'PF_TEST_replay_response'; end if;
    end $$` : 'select '+call)
  }
  return ['DEV-019 '+i+' '+first+' / '+second,command(first,2200+i),
    command(second,expected==='ok' ? 2200+i : 2300+i),expected]
}

const lifecycleCases = [
  lifecycleRace(1,'archive','restore','P0001:stale_account'),
  lifecycleRace(2,'restore','archive','P0001:nonzero_balance'),
  lifecycleRace(3,'fill','delete','P0001:stale_transaction'),
  lifecycleRace(4,'delete','fill','P0001:stale_fx'),
  lifecycleRace(5,'delete','restore','P0001:stale_transaction'),
  lifecycleRace(6,'restore','delete','P0001:stale_transaction'),
  lifecycleRace(7,'expense','update','P0001:stale_preview'),
  lifecycleRace(8,'delete','delete','ok'),
]


const raceCases: Race[] = [
  ['fee added after read',attach(834),removeTransfer(1900),'P0001:stale_transaction'],
  ['concurrent pair delete',removeTransfer(1901),removeTransfer(1902),'P0001:stale_transaction'],
  ['two reconciliations',reconcile(910,900),reconcile(911,900),'P0001:stale_preview'],
  ['movement before preview confirmation',recordExpense(912,901),reconcile(913,901),'P0001:stale_preview'],
  ['reconciliation before recovery',reconcile(914,902),resolveExpense(914),'ok'],
  ['recovery before reconciliation',resolveExpense(915),reconcile(915,903),'P0001:payload_conflict'],
  ['adjustment replay',reconcile(916,904),reconcile(916,904),'ok'],
  ['archive before reconciliation',change(905),reconcile(917,905),'P0001:stale_account'],
  ['income before reconciliation',income,reconcile(970,950),'P0001:stale_preview'],
  ['transfer and fee before reconciliation',transfer(961,951,952),reconcile(971,951),'P0001:stale_preview'],
  ['rename before reconciliation',change(953,'{"name":"Renamed"}'),reconcile(972,953),'P0001:stale_account'],
  ['new applicable quote before reconciliation',replaceQuote,reconcile(973,954),'P0001:stale_preview'],
  ['fee before debt',attach(830),principal(830),'23514:fee_in_payment'],
  ['debt before fee',principal(831),attach(831),'23514:invalid_fee_pair'],
  ['stale debt snapshot',attach(832),'set transaction isolation level repeatable read; select count(*) from transactions; '+principal(832),'25000'],
  ['serializable debt snapshot',attach(833),'set transaction isolation level serializable; select count(*) from transactions; '+principal(833),'25000'],
  ['transfer replay',transfer(810),transfer(810),'ok'],
  ['fee conflict',transfer(811),transfer(811,800,801,'2'),'P0001:payload_conflict'],
  ['transfer before recovery',transfer(812),resolveExpense(812),'ok'],
  ['recovery before transfer',resolveExpense(813),transfer(813),'P0001:payload_conflict'],
  ['opposite transfers',transfer(814),transfer(815,801,800),'ok'],
  ['archive before transfer',change(802),transfer(816,802),'P0001:stale_account'],
  ['currency before transfer',change(803,'{"currency_code":"USD"}'),transfer(817,803),'P0001:stale_account'],
  ['category before fee',category(804),transfer(818,800,801,'1',804),'P0001:stale_category'],
  ['competing fees',attach(59),attach(59),'23505:transactions_active_fee'],
  ['fee before parent mutation',attach(67),"update transactions set deleted_at=now() where id=k(67)",'23514:invalid_fee_pair'],
  ['parent mutation before fee',"update transactions set operation_date='2026-01-11' where id=k(68)",attach(68),'23514:invalid_fee_pair'],
  ['expense replay',recordExpense(501),recordExpense(501),'ok'],
  ['recover after expense',recordExpense(502),resolveExpense(502),'ok'],
  ['late expense after recovery',resolveExpense(503),recordExpense(503),'P0001'],
  ['archive before manual entry',change(510),recordExpense(504,510),'P0001'],
  ['manual entry before archive',recordExpense(505,511),change(511),'P0001'],
  ['archive category before RPC',category(512),recordExpense(506,18,512),'P0001'],
  ['RPC before archive category',recordExpense(507,18,513),category(513),'ok'],
  ['category cycle RPC',category(301,302),category(302,301),'P0001'],
  ['category deep cycle',category(303,301),category(302,303),'P0001'],
  ['category stale version',category(304,302),category(304,303),'P0001'],
  ['category stale archive',category(305,302),category(305),'P0001'],
  ['archive before create',category(306),addChild(306,401),'P0001'],
  ['create before archive',addChild(307,402),category(307),'P0001'],
  ['move before archive',category(308,309),category(309),'P0001'],
  ['archive before move',category(310),category(311,310),'P0001'],
  ['restore before archive',restoreChild(320),category(312),'P0001'],
  ['archive before restore',category(313),restoreChild(321),'P0001'],
  ['archive before expense',category(314),expense(314),'23514'],
  ['expense before archive',expense(315),category(315),'ok'],
  ['category replay',addChild(316,403),addChild(316,403),'ok'],
  ['category payload conflict',addChild(317,404),addChild(318,404),'P0001'],
  ['daily FX reservation', "insert into pf_internal.fx_runs(id) values(k(150))",
    "insert into pf_internal.fx_runs(id) values(k(151))",'23505'],
  ['single FX claim', "select public.claim_fx_run(k(150))",
    "do $$ begin if public.claim_fx_run(k(150)) then raise exception 'duplicate'; end if; end $$",'ok'],
  ['manual duplicate',rate,rate,'ok'],
  ['transfer during FX confirmation',fill.replace('k(68)','k(69)'),transfer(819),'ok'],
  ['conversion version',fill,fill,'P0001'],
  ['same command',create,create,'ok'],
  ['stale edit',change(121,'{"description":"X"}'),change(121,'{"name":"Y"}'),'P0001'],
  ['archive before movement',change(122),move(122),'23514'],
  ['movement before archive',move(123),change(123),'P0001'],
  ['movement before currency',move(124),change(124,'{"currency_code":"USD"}'),'P0001'],
  ['currency before movement',change(125,'{"currency_code":"USD"}'),move(125),'23514'],
  ['opening',
    "insert into transactions(user_id,type,from_account_id,from_amount,from_amount_eur,fx_status,source,operation_date) values(k(1),'opening',k(19),1,1,'complete','manual',current_date)",
    "insert into transactions(user_id,type,to_account_id,to_amount,to_amount_eur,fx_status,source,operation_date) values(k(1),'opening',k(19),1,1,'complete','manual',current_date)", '23505'],
  ['request',
    "insert into operation_requests(user_id,idempotency_key,payload_hash) values(k(1),k(94),'test')",
    "insert into operation_requests(user_id,idempotency_key,payload_hash) values(k(1),k(94),'other')", '23505'],
  ['sale',
    "insert into vehicles(user_id,name,acquired_on,sold_transaction_id) values(k(1),'A',current_date,k(61))",
    "insert into vehicles(user_id,name,acquired_on,sold_transaction_id) values(k(1),'B',current_date,k(61))",'23505'],
  ['payment',
    'insert into debt_payments(user_id,debt_id,principal_transaction_id) values(k(1),k(70),k(60))',
    'insert into debt_payments(user_id,debt_id,principal_transaction_id) values(k(1),k(70),k(60))','23505'],
  ['opposite roles',
    'insert into debt_payments(user_id,debt_id,principal_transaction_id) values(k(1),k(70),k(65))',
    'insert into debt_payments(user_id,debt_id,interest_transaction_id) values(k(1),k(70),k(65))','23514',false],
  ['category cycle',
    'update categories set parent_id=k(34) where id=k(33)',
    'update categories set parent_id=k(33) where id=k(34)','23514'],
  ['account currency',
    "insert into transactions(user_id,type,to_account_id,to_amount,to_amount_eur,fx_status,source,operation_date) values(k(1),'adjustment',k(18),1,1,'complete','manual',current_date)",
    "update accounts set currency_code='USD' where id=k(18)",'23514'],
  ['rate change',
    "insert into transactions(user_id,type,to_account_id,to_amount,to_amount_eur,to_fx_rate_id,fx_status,source,operation_date) values(k(1),'adjustment',k(17),1,.90,k(42),'complete','manual','2026-01-02')",
    'update exchange_rates set rate_to_eur=2 where id=k(42)','23514'],
  ['payment type',
    'insert into debt_payments(user_id,debt_id,interest_transaction_id) values(k(1),k(70),k(66))',
    "update transactions set type='adjustment',category_id=null where id=k(66)",'23514'],
  ['sale type',
    "insert into vehicles(user_id,name,acquired_on,sold_transaction_id) values(k(2),'C',current_date,k(64))",
    "update transactions set type='adjustment' where id=k(64)",'23514'],
  ['history before opening',
    "insert into transactions(user_id,type,to_account_id,to_amount,to_amount_eur,fx_status,source,operation_date) values(k(1),'adjustment',k(16),1,1,'complete','manual',current_date)",
    "insert into transactions(user_id,type,to_account_id,to_amount,to_amount_eur,fx_status,source,operation_date) values(k(1),'opening',k(16),1,1,'complete','manual',current_date+1)",'23514'],
]

function session(db: string, name: string, query: string, expected = '') {
  const child = spawn('docker',['exec','-i',db,'psql','-XAtq','-U','postgres','-d','postgres',
    '-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],{ windowsHide:true, timeout:30000 })
  let error = ''
  child.stderr.on('data', chunk => { error += chunk })
  child.stdout.resume()
  const done = new Promise<string>(resolve => {
    child.on('error', () => resolve('spawn'))
    child.on('close',code => {
      const state = error.match(/ERROR:\s+([0-9A-Z]{5}):/)?.[1] ?? 'psql'
      const detail = expected.split(':')[1]
      const matches = detail && (error.includes('CONSTRAINT NAME:  '+detail) ||
        error.split(/\r?\n/).some(line => line.trimEnd().endsWith(state+': '+detail)))
      resolve(code===0 ? 'ok' : matches ? state+':'+detail : state)
    })
  })
  const statement = query.replace(/\bk\((\d+)\)/g, "md5('dev008-test-$1')::uuid")
  child.stdin.write("set application_name = '" + name + "'; set statement_timeout='15s'; begin;\n" + statement + ';\n')
  return { done, finish: (rollback=false) => child.stdin.end(rollback ? 'rollback;\n' : 'commit;\n') }
}

// A holds the first write until B demonstrably waits on it. Opposite roles
// are mutually exclusive by type, so B must fail even before A commits.
export async function runRaces(db: string, sql: (s: string) => string) {
  if (db !== 'supabase_db_'+testProject) throw new Error('Требуется тестовая БД')
  async function until(condition: string) {
    const limit = Date.now() + 10000
    while (Date.now() < limit) {
      if (sql('select exists (select from pg_stat_activity where ' + condition + ');') === 't') return
      await sleep(50)
    }
    throw new Error('Не подтверждено пересечение транзакций')
  }
  sql(`insert into transactions(id,user_id,type,from_account_id,to_account_id,from_amount,to_amount,
      from_amount_eur,to_amount_eur,operation_date,fx_status,source)
    select md5('dev008-test-'||i)::uuid,user_id,type,from_account_id,to_account_id,from_amount,to_amount,
      from_amount_eur,to_amount_eur,operation_date,fx_status,source from transactions cross join generate_series(830,834) i
      where id=md5('dev008-test-'||case when i=834 then 59 else 60 end)::uuid;
    insert into accounts(id,user_id,name,type,currency_code)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','bank','EUR' from generate_series(510,511) i;
    insert into accounts(id,user_id,name,type,currency_code)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','bank','EUR' from generate_series(800,803) i;
    insert into accounts(id,user_id,name,type,currency_code)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','bank','EUR' from generate_series(900,905) i;
    insert into accounts(id,user_id,name,type,currency_code)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','bank',
      case when i=954 then 'USD' else 'EUR' end from generate_series(950,954) i;
    insert into exchange_rates(currency_code,rate_date,rate_to_eur,source)
    values('USD',current_date-1,0.900001,'manual');
    insert into categories(id,user_id,name,type)
    values(md5('dev008-test-804')::uuid,md5('dev008-test-1')::uuid,'Test','expense');
    insert into categories(id,user_id,name,type)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','expense' from generate_series(512,513) i;
    insert into categories(id,user_id,name,type)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','expense' from generate_series(301,318) i;
    insert into categories(id,user_id,name,type,parent_id,archived_at)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','expense',
      md5('dev008-test-'||(i-8))::uuid,now() from generate_series(320,321) i;`)
  async function race([label,first,second,expected,waits=true]:Race,rollback=false,invisible?:()=>void) {
    const a = session(db,'dev008_a',first)
    let b
    try {
      await until("application_name='dev008_a' and state='idle in transaction'")
      b = session(db,'dev008_b',second,expected)
      b.finish()
      if (waits) await until("application_name='dev008_b' and exists(select from pg_stat_activity a where a.application_name='dev008_a' and a.pid=any(pg_blocking_pids(pg_stat_activity.pid)))")
      else await b.done
      invisible?.()
    } finally {
      a.finish(rollback)
    }
    const result = await Promise.all([a.done,b.done])
    if (result[0] !== 'ok' || result[1] !== expected) throw new Error(label + ' ' + result.join('/'))
    console.log('Concurrent OK: ' + label + ' ' + expected)
  }
  sql(readFileSync('supabase/tests/database/lifecycle-races.sql','utf8'))
  const totals = () => sql('select (select count(*) from operation_requests),(select count(*) from audit_log),(select count(*) from transactions)').split('|').map(BigInt)
  const before = totals()
  for (const test of lifecycleCases) await race(test)
  sql(readFileSync('supabase/tests/database/lifecycle-results.sql','utf8'))
  const deltas = totals().map((n,i) => n-before[i]!)
  if (deltas.join()!=='8,8,1') throw new Error('PF_TEST_lifecycle_partial_write')
  console.log('AR-019-03 verified 8 balances, versions and states, 8 receipts, 8 audits and one competing movement.')
  for (const test of raceCases) await race(test)
  sql(`do $$
  declare
    n integer;
    request_row operation_requests;
    transfer_row transactions;
    fee_row transactions;
  begin
    if exists(select from operation_requests where idempotency_key in
      (select md5('dev008-test-'||i)::uuid from generate_series(970,973) i))
      or exists(select from transactions t join generate_series(950,954) i
        on md5('dev008-test-'||i)::uuid in (t.from_account_id,t.to_account_id) where t.type='adjustment')
      then raise exception 'PF_TEST_stale_reconciliation_write'; end if;
    if not exists(select from transactions where type='income' and to_amount=3 and to_account_id=md5('dev008-test-950')::uuid)
      or not exists(select from transactions t join transactions f on f.parent_transaction_id=t.id
        where t.type='transfer' and t.from_account_id=md5('dev008-test-951')::uuid and t.from_amount=5
          and t.to_account_id=md5('dev008-test-952')::uuid and t.to_amount=5
          and f.type='expense' and f.from_account_id=t.from_account_id and f.from_amount=1)
      or not exists(select from accounts where id=md5('dev008-test-953')::uuid and name='Renamed')
      or (pf_internal.fx_rate('USD',current_date)).rate_to_eur is distinct from 0.900002
      then raise exception 'PF_TEST_reconciliation_winners'; end if;
    if (select count(*) from transactions where type='adjustment' and to_amount=15 and to_account_id in
      (select md5('dev008-test-'||i)::uuid from generate_series(900,905) i))<>3
      then raise exception 'PF_TEST_reconciliation_races'; end if;
    for n in 810..819 loop
      select * into request_row from operation_requests where user_id=md5('dev008-test-1')::uuid
        and idempotency_key=md5('dev008-test-'||n)::uuid;
      if n in (816,817,818) then
        if found then raise exception 'PF_TEST_rejected_transfer_%',n; end if;
        continue;
      end if;
      if request_row.completed_at is null then raise exception 'PF_TEST_missing_transfer_%',n; end if;
      if n=813 then
        if request_row.result is distinct from '{"manual_transaction":"not_saved"}'::jsonb
          or exists(select from audit_log where request_id=request_row.id) then raise exception 'PF_TEST_late_transfer'; end if;
        continue;
      end if;
      select * into strict transfer_row from transactions where id=(request_row.result->>'id')::uuid;
      select * into strict fee_row from transactions where parent_transaction_id=transfer_row.id;
      if request_row.result->>'manual_transaction' is distinct from 'saved' or transfer_row.type<>'transfer' or fee_row.type<>'expense'
        or transfer_row.from_account_id<>md5('dev008-test-'||case when n=815 then 801 else 800 end)::uuid
        or transfer_row.to_account_id<>md5('dev008-test-'||case when n=815 then 800 else 801 end)::uuid
        or transfer_row.from_amount<>5 or transfer_row.to_amount<>5 or fee_row.from_amount<>1 or fee_row.from_account_id<>transfer_row.from_account_id
        or fee_row.id is distinct from (request_row.result#>>'{fee,id}')::uuid
        or (select count(*) from audit_log where request_id=request_row.id)<>2
        or (select count(distinct entity_id) from audit_log where request_id=request_row.id and action='create'
          and entity_type='transactions' and entity_id in (transfer_row.id,fee_row.id) and new_data->>'id'=entity_id::text)<>2
        then raise exception 'PF_TEST_transfer_request_%',n; end if;
    end loop;
    if (select count(*) from transactions where from_account_id in
      (md5('dev008-test-800')::uuid,md5('dev008-test-801')::uuid))<>12
      then raise exception 'PF_TEST_transfer_races'; end if;
    if (select count(*) from transactions where from_account_id=md5('dev008-test-18')::uuid)<>3
      then raise exception 'PF_TEST_manual_races'; end if;
    if exists(select from categories c join categories p on p.id=c.parent_id
        where c.archived_at is null and p.archived_at is not null)
      or (select count(*) from audit_log where entity_type='categories')<>17
      or (select count(*) from categories where name='Child')<>3
      or not exists(select from transactions where category_id=md5('dev008-test-315')::uuid)
    then raise exception 'PF_TEST_category_races'; end if;
    if (select count(*) from audit_log where entity_id=md5('dev008-test-68')::uuid and action='update')<>1
      or (select count(*) from exchange_rates where source='manual' and currency_code='RUB')<>1
      then raise exception 'PF_TEST_fx_races'; end if;
    if (select count(*) from audit_log l join operation_requests r on r.id=l.request_id
        where r.idempotency_key=md5('dev008-test-128')::uuid) <> 2
      or exists(select from accounts a join transactions t on a.id=t.to_account_id where a.archived_at is not null)
      or not exists(select from accounts where id=md5('dev008-test-121')::uuid and description='X' and name='Test')
    then raise exception 'PF_TEST_account_races'; end if;
  end $$;`)
  // Observe both sessions while B is verifiably blocked on A. A third connection must see no effects.
  const baseline = totals()
  const resolveAccount = (key:number,state:string) => owner + `do $$ begin
    if public.resolve_command(k(${key}),jsonb_build_object('owner',k(1),'family','account'))
      is distinct from '{"family":"account","state":"${state}"}'::jsonb then raise exception 'PF_TEST_resolution'; end if;
    end $$`
  const createAt = (key:number) => create.replace('k(128)','k('+key+')')
  const tests:Race[] = [
    ['account before resolver',createAt(2100),resolveAccount(2100,'saved'),'ok'],
    ['resolver before account',resolveAccount(2101,'not_saved'),createAt(2101),'P0001:payload_conflict'],
    ['two resolvers',resolveAccount(2102,'not_saved'),resolveAccount(2102,'not_saved'),'ok'],
    ['account versus category',createAt(2103),addChild(316,2103),'P0001:payload_conflict'],
    ['rollback before blocked account',createAt(2104),createAt(2104),'ok'],
    ['rollback before resolver',createAt(2105),resolveAccount(2105,'not_saved'),'ok'],
    ['account versus manual',createAt(2106),recordExpense(2106),'P0001:payload_conflict'],
    ['account versus FX',createAt(2107),rate.replace('gen_random_uuid()','k(2107)'),'P0001:payload_conflict'],
  ]
  for (const [i,test] of tests.entries()) {
    const pre=totals().join()
    await race(test,i===4 || i===5,()=>{
      if (pre!==totals().join()) throw new Error('PF_TEST_020_visibility')
      console.log('DEV-020 pg_blocking_pids verified, no partial visibility:',test[0])
    })
    const applied=![1,2,5].includes(i)
    const result=sql(`select r.request_family,r.completed_at is not null,
      (select count(*) from audit_log where request_id=r.id),
      (select count(*) from audit_log l join accounts a on l.entity_id=a.id
        where l.request_id=r.id and l.entity_type='accounts' and a.id::text=r.result->>'id'
          and l.action='create' and l.old_data is null and l.new_data=r.result->'snapshot'),
      (select count(*) from audit_log l join transactions t on l.entity_id=t.id
        where l.request_id=r.id and l.entity_type='transactions' and t.to_account_id::text=r.result->>'id'
          and t.version=1 and t.type='opening' and t.to_amount=1 and t.to_amount_eur=1 and t.deleted_at is null
          and l.action='create' and l.old_data is null and l.new_data=pf_internal.fx_snapshot(t)),
      coalesce(r.result->>'balance',r.result->>'state')
      from operation_requests r where idempotency_key=md5('dev008-test-${2100+i}')::uuid`)
    if (result!==(applied?'account|t|2|1|1|1.00':'account|t|0|0|0|not_saved')) throw new Error('PF_TEST_020_state_'+i)
  }
  if (totals().map((n,i)=>n-baseline[i]!).join()!=='8,10,5') throw new Error('PF_TEST_020_totals')
  console.log('DEV-020 verified 8 requests, 3 tombstones, 10 matching audit snapshots and 5 distinct openings of 1.00 EUR.')
}
