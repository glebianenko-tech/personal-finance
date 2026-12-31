import { testProject } from './test-project.ts'
import { randomBytes } from 'node:crypto'
import { exclusive, provision, type localAuth } from './owner.ts'
import { technicalEmail, isOwner } from '../src/features/auth/login.ts'
import { browserCheck } from './check-browser.ts'
import { checkRls, checkReads } from './check-rls.ts'

type Local = ReturnType<typeof localAuth>
const password = () => randomBytes(24).toString('base64url')

export async function checkAuth(db: string, auth: Local, sql: (v: string) => string, mode: 'browser'|'auth'|'rls') {
  let phase = 'изоляция'
  function check(ok: unknown): asserts ok {
    if (!ok) throw new Error(phase)
  }
  const login = 'fixture009'
  const email = technicalEmail(login)!
  const initial = password()
  const next = password()
  const credentials = { email, password: initial }
  const setup = (action: 'password' | 'create') =>
    exclusive(db, () => provision(auth, sql, login, action, async () => action === 'password' ? next : initial))
  try {
    check(db === 'supabase_db_'+testProject)
    if (mode === 'browser') {
      phase = 'браузер'
      await setup('create')
      const adjustmentKey = await browserCheck(auth.key, login, initial,sql)
      // Correlate the browser request with the only adjustment in this isolated database.
      phase = 'VER-017-03'
      check(sql(`select r.idempotency_key from operation_requests r
        join transactions t on t.user_id=r.user_id and t.id::text=r.result->>'id'
        join audit_log a on a.user_id=r.user_id and a.request_id=r.id and a.entity_id=t.id
        where r.result->>'manual_transaction'='saved' and r.result->>'type'='adjustment'
          and r.completed_at is not null and t.type='adjustment' and t.from_amount=2.25
          and t.deleted_at is null and a.entity_type='transactions' and a.action='create'
          and a.new_data->>'id'=t.id::text and a.new_data->>'type'='adjustment'
          and (select count(*) from transactions where type='adjustment')=1
          and (select count(*) from audit_log where entity_type='transactions'
            and entity_id=t.id and action='create')=1`) === adjustmentKey)
      console.log('VER-017-03 passed: one browser write, one adjustment, one creation audit for the same request.')
      return
    }
    phase = 'блокировка'
    await exclusive(db, async () => {
      check(await setup('create').then(() => false, () => true))
    })
    phase = 'незавершённое создание'
    const partial = await provision(auth, s => sql(s.replace('insert into public.user_settings', 'select 1/0; insert into public.user_settings')),
      login, 'create', async () => initial).then(() => false, () => true)
    check(partial && sql("select count(*) from public.profiles") === '0')
    const pending = await auth.client().signInWithPassword(credentials)
    check(pending.data.user && !isOwner(pending.data.user))
    await checkReads(auth, pending.data.session.access_token)
    phase = 'повтор и значения по умолчанию'
    const id = await setup('create')
    check(sql("select count(*) from public.user_settings where base_currency='EUR' and language='ru' and timezone='Europe/Nicosia' and ai_monthly_limit_eur=0 and notifications_enabled and debt_reminder_days=3") === '1')
    sql('update public.user_settings set debt_reminder_days=7')
    check(await setup('create') === id)
    check(await provision(auth, sql, 'second', 'create', async () => initial).then(() => false, () => true))
    console.log('Блокировка, .invalid, откат, возобновление и повторная инициализация проверены.')
    phase = 'регистрация и вход'
    const a = auth.client()
    const b = auth.client()
    check((await a.signUp({ email: technicalEmail('other')!, password: initial })).error?.code === 'signup_disabled')
    check((await a.signInAnonymously()).error?.code === 'anonymous_provider_disabled')
    check((await a.signInWithPassword({ ...credentials, password: next })).error?.code === 'invalid_credentials')
    check((await a.signInWithPassword({ ...credentials, email: technicalEmail('other')! })).error?.code === 'invalid_credentials')
    const first = await a.signInWithPassword(credentials)
    check(first.data.user && isOwner(first.data.user) && first.data.user.id === id && first.data.session.expires_in === 3600)
    phase = 'права владельца'
    await checkReads(auth, first.data.session.access_token, id)
    await checkReads(auth, pending.data.session.access_token)
    phase = 'обновление и выход'
    check((await b.signInWithPassword(credentials)).data.session)
    const refreshed = (await a.refreshSession()).data.session
    check(refreshed && refreshed.refresh_token !== first.data.session.refresh_token)
    await checkReads(auth, refreshed.access_token, id)
    check(!(await a.signOut({ scope: 'local' })).error)
    await checkReads(auth, refreshed.access_token)
    check(refreshed.expires_at && refreshed.expires_at > Date.now()/1000)
    check((await auth.client().refreshSession(refreshed)).error)
    const old = (await b.refreshSession()).data.session
    check(old)
    phase = 'обязательный текущий пароль'
    const noCurrent = await b.updateUser({ password: password() })
    console.log('Смена без текущего пароля:', noCurrent.error?.code ?? 'разрешена')
    check(noCurrent.error)
    phase = 'восстановление пароля'
    sql(`insert into public.accounts(id,user_id,name,type,currency_code)
      select gen_random_uuid(),id,'Test','cash','EUR' from public.profiles;
      insert into public.transactions(id,user_id,type,to_account_id,to_amount,to_amount_eur,operation_date,fx_status,source)
      select gen_random_uuid(),user_id,'opening',id,1,1,date '2026-01-10','complete','manual' from public.accounts;`)
    const snapshot = () => sql(`select row_to_json(p),row_to_json(s),row_to_json(a),row_to_json(t)
      from public.profiles p join public.user_settings s on p.id=s.user_id
      join public.accounts a on a.user_id=p.id join public.transactions t on t.to_account_id=a.id`)
    const before = snapshot()
    await checkReads(auth, old.access_token, id)
    check(await setup('password') === id)
    await checkReads(auth, old.access_token)
    check(old.expires_at && old.expires_at > Date.now()/1000)
    check(before && before === snapshot())
    check((await auth.client().refreshSession(old)).error)
    check((await a.signInWithPassword(credentials)).error?.code === 'invalid_credentials')
    const restored = await a.signInWithPassword({ email, password: next })
    check(restored.data.user?.id === id && restored.data.session)
    await checkReads(auth, restored.data.session.access_token, id)
    check(sql('select debt_reminder_days from public.user_settings') === '7')
    console.log('Регистрация закрыта. JWT 3600 с, обновление, выход, независимая сессия и отзыв после сброса проверены.')
    console.log('Профиль, настройки, вымышленный счёт и начальная операция сохранены.')
    phase = 'посторонний пользователь'
    const other = { email: technicalEmail('other')!, password: password() }
    check((await auth.admin.createUser({ ...other, email_confirm: true, user_metadata: { personal_finance_owner: true } })).data.user)
    const foreign = await auth.client().signInWithPassword(other)
    check(foreign.data.user && !isOwner(foreign.data.user) && foreign.data.session)
    await checkReads(auth, foreign.data.session.access_token)
    console.log('Владелец читает 14 таблиц. Посторонний, незавершённый вход и прежние JWT после выхода и сброса не получают данные.')
    if (mode === 'rls') {
      phase = 'RLS'
      await checkRls(auth, sql, restored.data.session, foreign.data.session)
      return
    }
    phase = 'ограничение password grant'
    // Bounded check of the configured local threshold with synthetic credentials only.
    let limited = false
    for (let n = 1; n <= 31; n++) {
      const res = await fetch(auth.url + '/auth/v1/token?grant_type=password', {
        method: 'POST', headers: { apikey: auth.key, 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials), redirect: 'error', signal: AbortSignal.timeout(5000),
      })
      if (res.status === 429) { limited = true; console.log('HTTP 429 на запросе', n); break }
      check(res.status === 400 && (await res.json()).error_code === 'invalid_credentials')
    }
    if (!limited) console.log('РИСК: 31 отказ password grant без HTTP 429.')
  } catch (error) {
    if (error instanceof Error && /^PF_TEST_[a-zA-Z0-9_]+$/.test(error.message)) throw error
    if (error instanceof Error && error.message.startsWith('Docker exec ')) throw error
    throw new Error('Проверка Auth не завершена — ' + phase)
  }
}
