import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { createClient } from '@supabase/supabase-js'
import { technicalEmail, isOwner } from '../src/features/auth/login.ts'
import { localOrigin, readConfig } from '../src/lib/supabase/config.ts'

type Sql = (input: string) => string

export function localAuth(status: Record<string, unknown>) {
  const { url, key } = readConfig('local', {
    VITE_APP_ENV: 'local', VITE_SUPABASE_URL: status.API_URL,
    VITE_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
  })
  const secret = status.SECRET_KEY
  if (url !== localOrigin || typeof secret !== 'string' || !secret.startsWith('sb_secret_')) {
    throw new Error('Проверьте Local')
  }
  function client(apiKey = key) {
    return createClient(url, apiKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: (input, init) => fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(10000) }) },
    }).auth
  }
  return { admin: client(secret).admin, client, url, key,
    serviceRequest: (path: string, init: RequestInit) => fetch(url + '/rest/v1/' + path, {
      ...init, headers: { ...init.headers, apikey: secret }, redirect: 'error', signal: AbortSignal.timeout(10000),
    }),
  }
}

// Hold the same database lock across Auth HTTP calls and profile initialization,
// even when the operator runs the tool from a second checkout.
export async function exclusive<T>(db: string, operation: () => Promise<T>) {
  const proc = spawn('docker', ['exec','-i',db,'psql','-XAtq','-U','postgres','-d','postgres'],
    { stdio: ['pipe','pipe','ignore'], windowsHide: true })
  const lines = createInterface({ input: proc.stdout })
  const failed = new Error('Не удалось получить блокировку владельца')
  proc.stdin.on('error', () => lines.close())
  proc.on('error', () => lines.close())
  try {
    proc.stdin.write('select pg_try_advisory_lock(913773009);\n')
    const row = await lines[Symbol.asyncIterator]().next()
    if (row.value !== 't') throw failed
    const result = await operation()
    if (proc.exitCode !== null) throw failed
    return result
  } finally {
    lines.close()
    proc.stdin.end()
  }
}

function ensure(condition: unknown): asserts condition {
  if (!condition) throw new Error('Проверьте состояние владельца')
}

export async function provision(auth: ReturnType<typeof localAuth>, sql: Sql,
  login: string, action: 'create' | 'password', askPassword: () => Promise<string>) {
  const email = technicalEmail(login)
  ensure(email)
  const { admin } = auth
  const list = await admin.listUsers({ page: 1, perPage: 2 })
  ensure(!list.error && list.data.users.length <= 1)
  let user = list.data.users[0]
  if (!user) {
    ensure(action === 'create' && sql('select count(*) from auth.users') === '0')
    const password = await askPassword()
    ensure([...password].length >= 12)
    const result = await admin.createUser({ email, password, email_confirm: true,
      app_metadata: { personal_finance_pending: true } })
    ensure(!result.error)
    user = result.data.user
  }
  ensure(user.email === email && (isOwner(user) || user.app_metadata.personal_finance_pending === true))
  const id = user.id
  ensure(/^[0-9a-f-]{36}$/.test(id))
  const uid = "'" + id + "'::uuid"
  ensure(sql('select count(*) from auth.users') === '1')
  const ready = () => sql(`select exists(select from public.profiles p join public.user_settings s
    on p.id=s.user_id where p.id=${uid})`) === 't'
  if (action === 'password') {
    ensure(isOwner(user) && ready())
    const password = await askPassword()
    ensure([...password].length >= 12)
    const changed = await admin.updateUserById(id, { password })
    ensure(!changed.error && changed.data.user.id === id)
    // Refuse to report success if any refreshable session survived.
    ensure(sql(`select count(*) from auth.sessions where user_id=${uid}`) === '0')
    return id
  }
  sql(`begin;
    insert into public.profiles(id,display_name) values (${uid},'Владелец') on conflict (id) do nothing;
    insert into public.user_settings(user_id) values (${uid}) on conflict (user_id) do nothing;
    commit;`)
  ensure(ready())
  if (!isOwner(user)) {
    const activated = await admin.updateUserById(id, {
      app_metadata: { personal_finance_pending: false, personal_finance_owner: true },
    })
    ensure(!activated.error && isOwner(activated.data.user))
  }
  return id
}

export async function interactiveOwner(db: string, status: Record<string, unknown>, sql: Sql,
  action: 'create' | 'password') {
  if (db !== 'supabase_db_personal-finance' || !process.stdin.isTTY || !process.stdout.isTTY ||
      process.argv.length !== 3) throw new Error('Требуется интерактивный терминал Local')
  const auth = localAuth(status)
  const muted = new Writable({ write(_chunk, _encoding, done) { done() } })
  const input = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 })
  input.on('SIGINT', () => input.close())
  async function ask(prompt: string) {
    process.stdout.write(prompt)
    const answer = await input.question('')
    console.log()
    return answer
  }
  try {
    const login = await ask('Тестовый логин (ввод скрыт, 3–32 символа): ')
    const password = async () => {
      const first = await ask('Новый вымышленный пароль (ввод скрыт, минимум 12 символов): ')
      ensure(first === await ask('Повторите пароль: '))
      return first
    }
    await exclusive(db, () => provision(auth, sql, login, action, password))
    console.log(action === 'create' ? 'Профиль и настройки владельца готовы.' : 'Пароль изменён, прежние сессии отозваны.')
  } finally {
    input.close()
  }
}
