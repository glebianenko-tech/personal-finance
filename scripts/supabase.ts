import { spawnSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { readConfig } from '../src/lib/supabase/config.ts'

// The CLI can print credentials even on successful runs. Never forward its output.
function cli(...args: string[]) {
  const result = spawnSync(process.execPath, ['node_modules/supabase/dist/supabase.js', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  })
  if (result.status !== 0) throw new Error('Supabase CLI')
  return result.stdout
}

function localConfig() {
  const status = JSON.parse(cli('status', '-o', 'json'))
  return readConfig('local', {
    VITE_APP_ENV: 'local',
    VITE_SUPABASE_URL: status.API_URL,
    VITE_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
  })
}

const action = process.argv[2]
const file = '.env.development.local'
try {
  if (action === 'stop') {
    cli('stop')
    console.log('Локальный Supabase остановлен. Тома сохранены.')
  } else if (action === 'start' || action === 'status') {
    if (action === 'start') {
      console.log('Запуск Supabase. Дождитесь загрузки образов. После работы выполните npm run db:stop.')
      cli('start')
    }
    const { url, key } = localConfig()
    if (action === 'start' && !existsSync(file)) {
      writeFileSync(file, [
        'VITE_APP_ENV=local',
        'VITE_SUPABASE_URL=' + url,
        'VITE_SUPABASE_PUBLISHABLE_KEY=' + key,
        '',
      ].join('\n'), { flag: 'wx', mode: 0o600 })
    }
    console.log('Локальный Supabase запущен. Для проверки API и базы выполните npm run test:integration.')
  } else {
    throw new Error('Invalid command')
  }
} catch {
  console.error(action === 'status'
    ? 'Локальный Supabase остановлен или недоступен. Проверьте Docker Desktop.'
    : 'Команда Supabase не завершена. Проверьте Docker Desktop, занятость портов и npm run db:status.')
  process.exitCode = 1
}
