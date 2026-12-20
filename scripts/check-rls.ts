import { readFileSync } from 'node:fs'
import type { Session } from '@supabase/supabase-js'
import type { localAuth } from './owner.ts'
import type { Database } from '../src/lib/supabase/database.types.ts'

type Local = ReturnType<typeof localAuth>
type Sql = (input: string) => string
type Actor = { role: 'anon'|'service_role' } | { role: 'owner'|'other', token: string }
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
  const script = readFileSync('supabase/tests/database/rls.sql','utf8')
  sql(`begin; set local pf.owner_id='${a}'; set local pf.other_id='${b}';\n${script}\ncommit;`)
  const snapshot = () => sql(tables.map(t =>
    `select row_to_json(r) from public.${t} r order by ${key(t)};`).join('\n'))
  const before = snapshot()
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
  console.log('Проверены связанные выборки, RPC, закрытые схемы и актуальный логический признак владельца.')
}
