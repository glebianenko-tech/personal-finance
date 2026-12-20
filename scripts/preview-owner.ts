import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { createClient } from '@supabase/supabase-js'
import { previewAdminKey, previewProject } from './preview-supabase.ts'

async function configure() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv.length !== 2) throw new Error()
  const { ref, url } = previewProject()
  const { admin } = createClient(url, previewAdminKey(ref), {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) }) },
  }).auth
  const result = await admin.listUsers({ page: 1, perPage: 3 })
  if (result.error || result.data.users.length !== 2) throw new Error()
  const owners = result.data.users.filter(u => u.app_metadata.personal_finance_owner === true)
  const owner = owners[0]
  if (owners.length !== 1 || !owner || owner.app_metadata.dev011_fixture !== 'dev011b_free_fra_owner' ||
    !owner.email || !/^check[a-f0-9]{16}@personal-finance\.invalid$/.test(owner.email)) throw new Error()
  const output = new Writable({ write(_chunk, _encoding, done) { done() } })
  const prompt = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  prompt.on('SIGINT', () => prompt.close())
  async function ask(label: string) {
    process.stdout.write(label)
    const value = await prompt.question('')
    console.log()
    return value
  }
  try {
    console.log('Только тестовый Preview. Смена пароля завершит предыдущие сессии тестового владельца.')
    const password = await ask('Новый уникальный тестовый пароль, минимум 12 символов (ввод скрыт): ')
    if ([...password].length < 12 || password !== await ask('Повторите пароль: ')) throw new Error()
    const changed = await admin.updateUserById(owner.id, { password })
    if (changed.error || changed.data.user.id !== owner.id) throw new Error()
    console.log('Пароль изменён. Логин для Preview:', owner.email.split('@')[0])
  } finally {
    prompt.close()
  }
}

configure().catch(() => {
  console.error('Смена пароля не подтверждена. Проверьте интерактивный терминал, доступ к тестовой базе и ввод.')
  process.exitCode = 1
})
