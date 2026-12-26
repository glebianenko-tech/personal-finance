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
const resolveExpense = (key:number) => owner + `select public.resolve_transaction(k(${key}),jsonb_build_object('owner',k(1)))`
const raceCases: Race[] = [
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

function session(db: string, name: string, query: string) {
  const child = spawn('docker',['exec','-i',db,'psql','-XAtq','-U','postgres','-d','postgres',
    '-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],{ windowsHide:true, timeout:30000 })
  let error = ''
  child.stderr.on('data', chunk => { error += chunk })
  child.stdout.resume()
  const done = new Promise<string>(resolve => {
    child.on('error', () => resolve('spawn'))
    child.on('close',code => resolve(code === 0 ? 'ok' : error.match(/ERROR:\s+([0-9A-Z]{5}):/)?.[1] ?? 'psql'))
  })
  const statement = query.replace(/\bk\((\d+)\)/g, "md5('dev008-test-$1')::uuid")
  child.stdin.write("set application_name = '" + name + "'; set statement_timeout='15s'; begin;\n" + statement + ';\n')
  return { done, finish: () => child.stdin.end('commit;\n') }
}

// A holds the first write until B demonstrably waits on it. Opposite roles
// are mutually exclusive by type, so B must fail even before A commits.
export async function runRaces(db: string, sql: (s: string) => string) {
  if (db !== 'supabase_db_personal-finance-schema-test') throw new Error('Требуется тестовая БД')
  async function until(condition: string) {
    const limit = Date.now() + 10000
    while (Date.now() < limit) {
      if (sql('select exists (select from pg_stat_activity where ' + condition + ');') === 't') return
      await sleep(50)
    }
    throw new Error('Не подтверждено пересечение транзакций')
  }
  sql(`insert into accounts(id,user_id,name,type,currency_code)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','bank','EUR' from generate_series(510,511) i;
    insert into categories(id,user_id,name,type)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','expense' from generate_series(512,513) i;
    insert into categories(id,user_id,name,type)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','expense' from generate_series(301,318) i;
    insert into categories(id,user_id,name,type,parent_id,archived_at)
    select md5('dev008-test-'||i)::uuid,md5('dev008-test-1')::uuid,'Test','expense',
      md5('dev008-test-'||(i-8))::uuid,now() from generate_series(320,321) i;`)
  for (const [label, first, second, expected, waits = true] of raceCases) {
    const a = session(db,'dev008_a',first)
    let b
    try {
      await until("application_name='dev008_a' and state='idle in transaction'")
      b = session(db,'dev008_b',second)
      b.finish()
      if (waits) await until("application_name='dev008_b' and cardinality(pg_blocking_pids(pid))>0")
      else await b.done
    } finally {
      a.finish()
    }
    const result = await Promise.all([a.done,b.done])
    if (result[0] !== 'ok' || result[1] !== expected) throw new Error(label + ' ' + result.join('/'))
    console.log('Concurrent OK: ' + label + ' ' + expected)
  }
  sql(`do $$ begin
    if (select count(*) from transactions where from_account_id=md5('dev008-test-18')::uuid)<>3
      then raise exception 'PF_TEST_manual_races'; end if;
    if exists(select from categories c join categories p on p.id=c.parent_id
        where c.archived_at is null and p.archived_at is not null)
      or (select count(*) from audit_log where entity_type='categories')<>16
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
}
