import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readConfig } from '../src/lib/supabase/config.ts'

// Keep CLI caches out of Local and suppress all CLI output, including error details.
function cli(...args: string[]) {
  const cwd = mkdtempSync(join(tmpdir(), 'pf-preview-'))
  try {
    const result = spawnSync(process.execPath, [
      resolve('node_modules/supabase/dist/supabase.js'), ...args, '-o', 'json',
    ], { cwd, encoding: 'utf8', windowsHide: true, timeout: 45000, stdio: ['ignore', 'pipe', 'ignore'] })
    if (result.status !== 0) throw new Error('Проверьте вход в Supabase CLI')
    const rows: unknown = JSON.parse(result.stdout)
    if (!Array.isArray(rows)) throw new Error('Неожиданный ответ CLI')
    return rows as Record<string, unknown>[]
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

function only(rows: Record<string, unknown>[]) {
  if (rows.length !== 1) throw new Error('Не удалось однозначно определить тестовое окружение')
  return rows[0]!
}

export function previewProject() {
  const org = only(cli('orgs', 'list').filter(o => o.name === 'Personal Finance Test'))
  const project = only(cli('projects', 'list').filter(p =>
    org.id && org.slug && p.organization_id === org.id && p.organization_slug === org.slug &&
    p.name === 'personal-finance-dev011-test' && p.region === 'eu-central-1' && p.status === 'ACTIVE_HEALTHY'))
  const ref = project.ref
  if (typeof ref !== 'string' || !/^[a-z0-9]{20}$/.test(ref)) throw new Error('Неверный проект')
  const keys = cli('projects', 'api-keys', '--remote=' + ref)
  const { url, key } = readConfig('preview', {
    VITE_APP_ENV: 'preview',
    VITE_SUPABASE_URL: 'https://' + ref + '.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: only(keys.filter(k => k.type === 'publishable')).api_key,
  })
  return { url, key, ref }
}

// Used only by the interactive test owner tool, never during a build.
export function previewAdminKey(ref: string) {
  const keys = cli('projects', 'api-keys', '--remote=' + ref, '--reveal')
  const secret = only(keys.filter(k => k.type === 'secret')).api_key
  if (typeof secret !== 'string' || !secret.startsWith('sb_secret_')) throw new Error('Нет ключа')
  return secret
}
