import { readFileSync } from 'node:fs'
import type { Session } from '@supabase/supabase-js'
import type { localAuth } from './owner.ts'
import type { Database } from '../src/lib/supabase/database.types.ts'

type Local = ReturnType<typeof localAuth>
type Sql = (input: string) => string
type Actor = { role: 'anon'|'service_role' } | { role: 'owner'|'other', token: string }
const categoryActions = ['create_category','update_category','archive_category','restore_category','initialize_categories']
const system = new Set(['ai_usage','operation_requests','audit_log','backup_history'])
const shared = new Set(['currencies','exchange_rates'])
const tables = [
  'currencies','exchange_rates','profiles','user_settings','accounts','categories','transactions',
  'debts','debt_schedule','debt_payments','vehicles','vehicle_valuations','categorization_rules',
  'notifications','ai_usage','operation_requests','audit_log','backup_history',
] as const satisfies readonly (keyof Database['public']['Tables'])[]

function expect(ok: unknown, label: string): asserts ok {
  if (!ok) throw new Error('PF_TEST_' + label)
}

function request(auth: Local, actor: Actor, path: string, init: RequestInit = {}) {
  if (actor.role === 'service_role') return auth.serviceRequest(path, init)
  const headers = new Headers(init.headers)
  headers.set('apikey', auth.key)
  if ('token' in actor) headers.set('Authorization','Bearer ' + actor.token)
  return fetch(auth.url + '/rest/v1/' + path, {
    ...init, headers, redirect: 'error', signal: AbortSignal.timeout(10000),
  })
}

async function denied(response: Response, label: string) {
  const { code } = await response.json()
  expect(([401,403].includes(response.status) && code === '42501') ||
    (response.status === 404 && code === 'PGRST205'), label + '_' + response.status)
}

const ownerField = (table: string) => table === 'profiles' ? 'id' : 'user_id'
const key = (table: string) => table === 'currencies' ? 'code' : table === 'user_settings' ? 'user_id' : 'id'

// A still correctly signed, revoked JWT reaches RLS. Require zero rows, not a
// transport error, and prove that the same endpoint returns the active profile.
export async function checkReads(auth: Local, token: string, owner?: string, sql?: Sql) {
  const actor = { role: owner ? 'owner' : 'other', token } as const
  const accounts = await request(auth, actor,'rpc/read_accounts')
  const data = await accounts.json()
  expect(accounts.ok && (owner ? Array.isArray(data) : data === null),'rpc_session')
  for (const name of ['read_account_overview','read_pending_fx']) {
    const res = await request(auth,actor,'rpc/'+name)
    const result = await res.json()
    expect(res.ok && (owner ? Array.isArray(name==='read_pending_fx' ? result : result?.accounts) : result===null),name)
  }
  const history = await request(auth,actor,'rpc/read_history',{ method:'POST',
    headers:{ 'Content-Type':'application/json' },body:'{}' })
  const page = await history.json()
  expect(owner ? history.ok && Array.isArray(page?.rows) : history.status===403 && page.code==='42501','history_session')
  if (!owner) {
    for (const name of [...categoryActions,'read_transaction','preview_reconciliation','create_transaction','resolve_transaction','resolve_command','add_manual_rate','complete_missing_fx']) {
      const res = await request(auth,actor,'rpc/'+name,{ method:'POST',headers:{ 'Content-Type':'application/json' },
        body:JSON.stringify(name==='initialize_categories' ? {} : name==='read_transaction' || name==='preview_reconciliation' ? { payload:{} } : { request_key:crypto.randomUUID(),payload:{} }) })
      expect(res.status===403 && (await res.json()).code==='42501','denied_'+name)
    }
    const write = await request(auth,actor,'rpc/create_account',{
      method:'POST', headers:{ 'Content-Type':'application/json' },
      body: JSON.stringify({ request_key:crypto.randomUUID(), payload:{} }),
    })
    expect(write.status === 403 && (await write.json()).code === '42501','rpc_session_write')
  }
  for (const table of tables) {
    const response = await request(auth, { role: owner ? 'owner' : 'other', token }, table + '?select=*', {
      headers: { Prefer: 'count=exact' },
    })
    if (system.has(table)) {
      await denied(response,'closed_' + table)
      continue
    }
    const rows = await response.json()
    expect(response.status === 200 && Array.isArray(rows) &&
      response.headers.get('content-range')?.endsWith('/' + rows.length), 'read_' + table + '_' + response.status)
    if (!owner) {
      expect(rows.length === 0,'leak_' + table)
      continue
    }
    if (table==='transactions' && !rows.length) {
      expect(page.rows.length===0 && page.more===false,'history_empty_owner')
      console.log('AR-018-08: active owner, empty ledger, empty page.')
    }
    if (!shared.has(table)) expect(rows.every(row => row[ownerField(table)] === owner),'scope_' + table)
    if (['profiles','user_settings','currencies'].includes(table)) {
      expect(rows.length === (table === 'currencies' ? 3 : 1),'positive_' + table)
    }
    if (sql) {
      const where = shared.has(table) ? '' : `where ${ownerField(table)}='${owner}'`
      const ids = sql(`select ${key(table)} from public.${table} ${where} order by 1`).split(/\r?\n/)
      expect(rows.length > 0 && rows.map(row => row[key(table)]).sort().join() === ids.join(),'ids_' + table)
    }
  }
}

async function checkWrites(auth: Local, actor: Actor, table: string, row: string, filter: string) {
  for (const action of ['insert','update','delete','upsert']) {
    const method = action === 'update' ? 'PATCH' : action === 'delete' ? 'DELETE' : 'POST'
    const response = await request(auth, actor, method === 'POST' ? table : table + filter, {
      method, headers: { 'Content-Type': 'application/json',
        Prefer: action === 'upsert' ? 'resolution=merge-duplicates' : 'return=minimal' },
      ...(method === 'DELETE' ? {} : { body: row }),
    })
    await denied(response, [actor.role,table,action].join('_'))
  }
}

async function checkGraphql(auth: Local, actor: Extract<Actor, {token:string}>, id: string, enabled: boolean) {
  const result = await fetch(auth.url + '/graphql/v1', {
    method: 'POST', headers: { apikey: auth.key, Authorization: 'Bearer ' + actor.token, 'Content-Type': 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ query: '{ profilesCollection { edges { node { id } } } }' }),
  })
  const body = await result.json()
  const edges = body.data?.profilesCollection?.edges
  if (!enabled) {
    expect(result.status === 200 && (body.data === null || body.data === undefined) &&
      body.errors?.[0]?.message?.includes('not enabled'),
      'graphql_disabled_' + actor.role)
    return
  }
  expect(result.status === 200 && !body.errors?.length && Array.isArray(edges) &&
    (actor.role === 'owner' ? edges.length === 1 && edges[0].node.id === id : edges.length === 0),
    'graphql_' + actor.role)
}

export async function checkRls(auth: Local, sql: Sql, session: Session, foreign: Session) {
  const a = session.user.id
  const b = foreign.user.id
  expect(a !== b && [a,b].every(id => /^[0-9a-f-]{36}$/.test(id)), 'subjects')
  const owner = { role: 'owner', token: session.access_token } as const
  const other = { role: 'other', token: foreign.access_token } as const
  const actors: Actor[] = [owner, other, { role: 'anon' }, { role: 'service_role' }]
  const seed = () => request(auth,owner,'rpc/initialize_categories',{
    method:'POST',headers:{ 'Content-Type':'application/json' },body:'{}',
  })
  const results = await Promise.all([seed(),seed()])
  expect(results.every(r => r.ok) && sql("select count(*) from categories") === '5' &&
    sql("select count(*) from audit_log where entity_type='categories'") === '5','category_seed')
  const script = readFileSync('supabase/tests/database/rls.sql','utf8')
  sql(`begin; set local pf.owner_id='${a}'; set local pf.other_id='${b}';\n${script}\ncommit;`)
  const snapshot = () => sql(tables.map(t =>
    `select row_to_json(r) from public.${t} r order by ${key(t)};`).join('\n'))
  const before = snapshot()
  const transaction = (user:string) => sql(`select id from transactions where user_id='${user}' limit 1`)
  const detail = (actor:Actor,id:string) => request(auth,actor,'rpc/read_transaction',{
    method:'POST',headers:{ 'Content-Type':'application/json' },body:JSON.stringify({payload:{owner:a,id}}),
  })
  const ownId = transaction(a)
  const own = await detail(owner,ownId)
  const card = await own.json()
  expect(own.ok && card.guard.id===ownId && !('user_id' in card.item),'detail_owner')
  const deniedDetail = await detail(other,ownId)
  expect(deniedDetail.status===403 && (await deniedDetail.json()).code==='42501','detail_session')
  const foreignId = transaction(b)
  const hiddenDetail = await detail(owner,foreignId)
  expect(!hiddenDetail.ok && (await hiddenDetail.json()).message==='not_found','detail_foreign')
  for (const actor of [other,owner]) {
    const guard = actor===owner ? { ...card.guard,id:foreignId,root:foreignId } : card.guard
    const result = await request(auth,actor,'rpc/create_transaction',{
      method:'POST',headers:{ 'Content-Type':'application/json' },body:JSON.stringify({request_key:crypto.randomUUID(),
        payload:{ owner:a,type:'lifecycle',guard,action:'delete',changes:null }}),
    })
    expect(!result.ok && (actor===other ? result.status===403 : (await result.json()).message==='not_found'),'lifecycle_foreign')
  }
  expect(snapshot()===before,'lifecycle_denied_mutation')
  console.log('DEV-019 owner detail, foreign targets, session and unchanged database passed.')
  for (const deletion of ['active','deleted','all']) {
    const history = await request(auth,owner,'rpc/read_history',{
      method:'POST',headers:{ 'Content-Type':'application/json' },body:JSON.stringify({deletion}),
    })
    expect(history.ok && Array.isArray((await history.json()).rows),'history_read')
    expect(snapshot()===before,'history_mutation')
  }
  console.log('AR-018-08: identical snapshots of all '+tables.length+' tables after each history status.')
  const invalid = await request(auth, { role: 'other', token: 'invalid' }, 'profiles')
  expect(invalid.status === 401, 'invalid_token')
  await checkReads(auth, owner.token, a, sql)
  await checkReads(auth, other.token)
  for (const table of tables) {
    const field = key(table)
    const sample = (id: string) => {
      const where = shared.has(table) ? '' : `where ${ownerField(table)}='${id}'`
      const row = sql(`select row_to_json(r) from public.${table} r ${where} order by ${field} limit 1`)
      expect(row,'fixture_' + table)
      return { row, filter: '?' + field + '=eq.' + JSON.parse(row)[field] }
    }
    const own = sample(a)
    const target = shared.has(table) ? own : sample(b)
    if (!shared.has(table) && !system.has(table)) {
      const result = await request(auth, owner, table + target.filter, { headers: { Prefer: 'count=exact' } })
      expect(result.status === 200 && result.headers.get('content-range') === '*/0' &&
        await result.text() === '[]','foreign_' + table)
    }
    for (const actor of actors) {
      if (!('token' in actor)) await denied(await request(auth, actor, table),'select_' + actor.role + '_' + table)
      await checkWrites(auth, actor, table, own.row, own.filter)
    }
    if (!shared.has(table)) await checkWrites(auth, owner, table, target.row, target.filter)
    expect(before === snapshot(),'mutation_' + table)
  }
  console.log('18 таблиц, 4 роли, собственные и чужие строки, DML и upsert. Снимки совпали. RLS-23 — запись курсов закрыта.')
  for (const [path,body] of [
    ['accounts?user_id=eq.' + a, { user_id: b }],
    ['user_settings?user_id=eq.' + a, { ai_monthly_limit_eur: '1' }],
    ['transactions?user_id=eq.' + a, { from_account_id: sql(`select id from accounts where user_id='${b}' limit 1`) }],
    ['transactions?user_id=eq.' + b, { from_amount: '2' }],
  ] as const) {
    await denied(await request(auth, owner, path, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }), 'forbidden_change')
  }
  const graphql = sql("select exists(select from pg_extension where extname='pg_graphql')") === 't'
  await checkGraphql(auth, owner, a, graphql)
  await checkGraphql(auth, other, a, graphql)
  console.log(graphql ? 'GraphQL — профили изолированы.' : 'GraphQL отключён. Проверен отказ без данных.')
  for (const actor of actors) {
    for (const name of actor.role==='anon' ? ['read_transaction','read_history','claim_fx_run','finish_fx_run'] : actor.role==='service_role' ?
      [...categoryActions,'read_transaction','preview_reconciliation','create_transaction','resolve_transaction','resolve_command','read_history','read_account_overview','read_pending_fx','add_manual_rate','complete_missing_fx'] : ['claim_fx_run','finish_fx_run']) {
      const res = await request(auth,actor,'rpc/'+name,{ method:'POST',headers:{ 'Content-Type':'application/json' },
        body:JSON.stringify((name.startsWith('read_') && name!=='read_transaction') || name==='initialize_categories' ? {} : name==='read_transaction' || name==='preview_reconciliation' ? { payload:{} } : name.endsWith('_run') ?
          { run_id:crypto.randomUUID(),...(name==='finish_fx_run' ? { body:null,failure:'network' } : {}) } :
          { request_key:crypto.randomUUID(),payload:{} }) })
      expect([401,403,404].includes(res.status) && ['42501','PGRST202'].includes((await res.json()).code),'permissions_'+name)
    }
    const rpc = await request(auth, actor, 'rpc/is_active_owner', { method: 'POST' })
    expect(rpc.status === 404 && (await rpc.json()).code === 'PGRST202','rpc_' + actor.role)
    for (const [schema,object] of [['auth','users'],['auth','sessions'],['pf_internal','current_session']] as const) {
      const result = await request(auth, actor, object, { headers: { 'Accept-Profile': schema } })
      expect(result.status === 406 && (await result.json()).code === 'PGRST106','schema_' + actor.role)
    }
  }
  const embedded = 'profiles?select=id,accounts(id,user_id,transactions!transactions_user_id_from_account_id_fkey(user_id))'
  const response = await request(auth, owner, embedded)
  const rows = await response.json()
  expect(response.status === 200 && rows.length === 1 && rows[0].id === a &&
    rows[0].accounts.length > 0 && rows[0].accounts.every((r: {user_id:string}) => r.user_id === a) &&
    rows[0].accounts.some((r: {transactions:unknown[]}) => r.transactions.length > 0) &&
    rows[0].accounts.flatMap((r: {transactions:unknown[]}) => r.transactions).every((r: {user_id:string}) => r.user_id === a),
    'embedded')
  const hidden = await request(auth, other, embedded)
  expect(hidden.status === 200 && await hidden.text() === '[]','embedded_other')
  for (const flag of [false,'true',true]) {
    const update = await auth.admin.updateUserById(a,{ app_metadata: { personal_finance_owner: flag } })
    expect(!update.error,'metadata')
    await checkReads(auth, owner.token, flag === true ? a : undefined)
  }
  expect(before === snapshot(),'final_snapshot')
  await checkAccounts(auth,sql,owner,b,a)
  console.log('Проверены связанные выборки, RPC, закрытые схемы и актуальный логический признак владельца.')
}

async function checkAccounts(auth: Local, sql: Sql, actor: Actor, foreign: string, uid:string) {
  const call = async (action: string, args: object, failure?: string) => {
    const res = await request(auth,actor,'rpc/' + action,{
      method:'POST',headers:{ 'Content-Type':'application/json' },body:JSON.stringify(args),
    })
    const body = await res.json()
    expect(failure ? !res.ok && body.message === failure : res.ok && body,
      'account_' + action + '_' + res.status)
    return body
  }
  const foreignCategory = sql(`select id from categories where user_id='${foreign}' limit 1`)
  const args = (payload:object) => ({ request_key:crypto.randomUUID(),payload })
  const root = { name:'Local',type:'income',parent_id:null }
  await call('create_category',args({ ...root,user_id:foreign }),'invalid_request')
  await call('create_category',args({ ...root,name:'  ' }),'invalid_name')
  await call('create_category',args({ ...root,name:'a'.repeat(101) }),'invalid_name')
  await call('create_category',args({ ...root,parent_id:foreignCategory,type:'expense' }),'invalid_parent')
  await call('archive_category',args({ id:foreignCategory,version:1 }),'unavailable')
  const created = await call('create_category',args(root))
  const edited = await call('update_category',args({ ...created,name:'Edited',parent_id:null }))
  await call('archive_category',args(created),'stale_category')
  const archivedCategory = await call('archive_category',args(edited))
  const restored = await call('restore_category',args(archivedCategory))
  const preset = sql("select id from categories where name='Кафе'")
  await call('update_category',args({ id:preset,version:1,name:'Renamed',parent_id:null }))
  await call('initialize_categories',{})
  expect(restored.id===created.id && restored.version===4 &&
    sql("select count(*) from categories where name='Кафе'") === '0' &&
    sql("select count(*) from categories where name='Renamed' and version=2") === '1','category_restore')
  const id = sql(`select id from accounts where user_id='${foreign}' and type='cash' limit 1`)
  expect((await call('read_accounts',{ account_id:id })).length === 0,'foreign_read')
  await call('archive_account',{ request_key:crypto.randomUUID(),payload:{ id } },'unavailable')
  const fields = { name:'Local',type:'wallet',currency_code:'USD',institution:null,description:null }
  const create = (amount: string, currency_code: string) => ({
    request_key:crypto.randomUUID(),payload:{ fields:{ ...fields,currency_code },amount,date:'2026-01-01' },
  })
  for (const [amount, currency] of [['-9999999999999999.99','USD'],['9999999999999999.99','EUR'],['0.01','RUB']] as const) {
    const args = create(amount,currency)
    const first = await call('create_account',args)
    const recovered=await call('resolve_command',{request_key:args.request_key,payload:{owner:uid,family:'account'}})
    expect(recovered.state==='saved' && recovered.family==='account' && Object.keys(recovered).length===2,'minimal_recovery')
    await call('resolve_command',{request_key:args.request_key,payload:{owner:foreign,family:'account'}},'invalid_request')
    await call('resolve_command',{request_key:args.request_key,payload:{owner:uid,family:'fx'}},'payload_conflict')
    const again = await call('create_account',args)
    expect(JSON.stringify(first) === JSON.stringify(again) && first.balance === amount &&
      first.opening.amount === amount && first.opening.eur === (currency === 'EUR' ? amount : null),'decimal')
    const side = amount.startsWith('-') ? 'from_amount' : 'to_amount'
    expect(sql(`select count(*) from audit_log l join operation_requests r on r.id=l.request_id
      where r.idempotency_key='${args.request_key}' and jsonb_typeof(r.result->'balance')='string'
        and (l.entity_type='accounts' or jsonb_typeof(l.new_data->'${side}')='string')`) === '2','audit')
    await call('create_account',{ ...args,payload:{ ...args.payload,amount:'1' } },'payload_conflict')
    await call('update_account',{ request_key:crypto.randomUUID(),payload:{
      id:first.id,expected:first.snapshot,fields:{ ...fields,currency_code:currency,type:'cash' },
    } },'account_history')
  }
  const empty = await call('create_account',create('0','EUR'))
  expect(!empty.history && empty.balance === '0.00' && empty.opening === null,'zero')
  const edit = { request_key:crypto.randomUUID(),payload:{ id:empty.id,expected:empty.snapshot,
    fields:{ ...fields,name:'Edited',type:'savings' } } }
  const changed = await call('update_account',edit)
  expect(changed.snapshot.name === 'Edited' && changed.snapshot.currency_code === 'USD','edit')
  await call('update_account',{ ...edit,request_key:crypto.randomUUID() },'stale_account')
  const archived = await call('archive_account',{ request_key:crypto.randomUUID(),
    payload:{ id:empty.id,expected:changed.snapshot } })
  expect(archived.snapshot.archived_at && !(await call('update_account',edit)).snapshot.archived_at,'original_result')
  const manual = { request_key:crypto.randomUUID(),payload:{ date:'2026-01-01',currency:'USD',value:'0.999999999999' } }
  const rate = await call('add_manual_rate',manual)
  expect((await call('add_manual_rate',manual)).id === rate.id,'manual_replay')
  const rows = await call('read_pending_fx',{})
  const side = rows.find((row:{ name:string; currency:string }) => row.name==='Local' && row.currency==='USD')
  expect(side?.quote?.value==='0.999999999999' && side.eur==='9999999999989999.99','pending_precision')
  const fill = { request_key:crypto.randomUUID(),payload:{ items:[
    { id:side.id,version:side.version,side:side.side,rate:rate.id },
  ] } }
  await call('complete_missing_fx',{ ...fill,payload:{ items:[{ ...fill.payload.items[0],id }] } },'stale_fx')
  expect((await call('complete_missing_fx',fill)).changed===1,'complete_fx')
  expect((await call('complete_missing_fx',fill)).changed===1,'complete_replay')
  const report = await call('read_account_overview',{})
  expect(report.rates.USD.quote.value==='0.999999999999' && report.total===null &&
    report.accounts.some((row:{eur:string})=>row.eur==='-9999999999989999.99'),'overview_precision')
  console.log('RPC счетов — проверены точность, аудит, повторы, конфликты, история, изменение и архив.')
}
