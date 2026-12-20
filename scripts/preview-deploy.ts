import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { branch, hasSecret, previewOnly, project, requireCI } from './preview-gate.ts'
import { previewProject } from './preview-supabase.ts'

const tool = resolve('tools/pages-tools/node_modules/wrangler/bin/wrangler.js')
const work = mkdtempSync(join(tmpdir(), 'pf-pages-'))
const dist = join(work, 'dist')
const check = process.argv[2] === '--check'
let stage = 'аргументы'

function ensure(condition: unknown): asserts condition {
  if (!condition) throw new Error()
}

function run(cmd: string, args: string[], cwd = work, env = process.env) {
  return execFileSync(cmd, args, {
    cwd, env, windowsHide: true, encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function git(...args: string[]) {
  return run('git', args, process.cwd())
}

function wrangler(...args: string[]) {
  return run(process.execPath, [tool, ...args], work, {
    ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true',
    CLOUDFLARE_AUTH_USE_KEYRING: 'true',
  })
}

async function pages() {
  const who = JSON.parse(wrangler('whoami', '--json'))
  ensure(who.loggedIn && who.accounts.length === 1 && /^[a-f0-9]{32}$/.test(who.accounts[0].id))
  const credentials = JSON.parse(wrangler('auth', 'token', '--json'))
  ensure(credentials.type === 'oauth' && credentials.token)
  const endpoint = 'https://api.cloudflare.com/client/v4/accounts/' + who.accounts[0].id + '/pages/projects/' + project
  const response = await fetch(endpoint, {
    redirect: 'error', headers: { Authorization: 'Bearer ' + credentials.token }, signal: AbortSignal.timeout(20000),
  })
  ensure(response.ok)
  const { result } = await response.json()
  ensure(previewOnly(result) && /^[a-z0-9-]+\.pages\.dev$/.test(result.subdomain))
  const production = JSON.parse(wrangler('pages', 'deployment', 'list', '--project-name', project,
    '--environment', 'production', '--json'))
  ensure(Array.isArray(production) && production.length === 0)
  return result
}

function build(sha: string, url: string, key: string) {
  // Extract only the CI-checked frontend. Never build from the working directory.
  const archive = join(work, 'source.tar')
  stage = 'выгрузка исходных файлов'
  git('archive', '--format=tar', '-o', archive, sha, '--', 'src', 'index.html', 'package.json',
    'package-lock.json', 'vite.config.ts', 'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json')
  run('tar', ['-xf', archive])
  const npm = process.env.npm_execpath
  ensure(npm)
  const env: NodeJS.ProcessEnv = {}
  for (const [k,v] of Object.entries(process.env)) {
    if (/^(path|systemroot|windir|comspec|temp|tmp|home|userprofile|appdata|localappdata|pathext|npm_config_cache)$/i.test(k)) env[k] = v
  }
  stage = 'чистая установка зависимостей'
  run(process.execPath, [npm, 'ci', '--ignore-scripts', '--no-fund', '--no-audit'], work, env)
  stage = 'Vite build'
  run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--mode', 'preview'], work, {
    ...env, VITE_APP_ENV: 'preview', VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key,
  })
  stage = 'список файлов Preview'
  let combined = ''
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  for (const f of files) {
    if (f.isDirectory()) continue
    ensure(f.isFile() && /^(index\.html|[a-zA-Z0-9_-]+\.(css|js))$/.test(f.name) && f.name !== '_worker.js')
    combined += readFileSync(join(f.parentPath, f.name), 'utf8')
  }
  stage = 'проверка подключения Preview'
  ensure(combined.includes(url) && combined.includes(key))
  stage = 'проверка чувствительных данных'
  ensure(!hasSecret(combined))
  stage = 'проверка адресов Supabase'
  ensure([...combined.matchAll(/https:\/\/[a-z0-9]+\.supabase\.co\b/g)].every(m => m[0] === url))
  writeFileSync(join(dist, '_headers'), [
    '/*',
    "  Content-Security-Policy: default-src 'self'; connect-src " + url +
      "; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
    '  Referrer-Policy: no-referrer',
    '  X-Content-Type-Options: nosniff',
    '  X-Robots-Tag: noindex, nofollow',
    '  Cache-Control: no-store',
    '',
  ].join('\n'), { flag: 'wx' })
}

try {
  ensure(process.argv.length === (check ? 3 : 2))
  ensure(!process.env.CLOUDFLARE_ACCOUNT_ID && !process.env.CLOUDFLARE_API_TOKEN && !process.env.CLOUDFLARE_API_KEY)
  stage = 'ветка и GitHub Actions'
  ensure(git('branch', '--show-current') === branch)
  const sha = git('rev-parse', 'HEAD')
  const id = await requireCI(sha)
  console.log('CI подтверждён', id, sha)
  stage = 'тестовый Supabase'
  const { url, key } = previewProject()
  const cfg = await fetch(url + '/auth/v1/settings', { headers: { apikey: key }, redirect: 'error', signal: AbortSignal.timeout(15000) })
  ensure(cfg.ok)
  const settings = await cfg.json()
  ensure(settings.disable_signup === true && !settings.external.anonymous && settings.external.email === true)
  stage = 'изолированная сборка Preview'
  build(sha, url, key)
  stage = 'проверка проекта Pages'
  const info = await pages()
  stage = 'повторная проверка SHA и CI'
  ensure(git('branch', '--show-current') === branch && git('rev-parse', 'HEAD') === sha && await requireCI(sha) === id)
  if (check) console.log('Проверки пройдены. Публикация не выполнялась.')
  else {
    stage = 'загрузка Preview'
    // Wrangler 4.176.0 uses --force to keep Pages deployments on Pages instead of Workers.
    wrangler('pages', 'deploy', dist, '--force', '--project-name', project, '--branch', branch,
      '--commit-hash', sha, '--commit-message', 'DEV-011.C Preview')
    stage = 'проверка результата Pages'
    const latest = (await pages()).latest_deployment
    ensure(latest.environment === 'preview' && latest.deployment_trigger.metadata.branch === branch &&
      latest.deployment_trigger.metadata.commit_hash === sha && latest.latest_stage.status === 'success')
    console.log('Preview', 'https://' + branch + '.' + info.subdomain)
  }
} catch {
  console.error('Остановка на этапе «' + stage + '». Проверьте доступ и состояние проекта перед повтором.')
  process.exitCode = 1
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 3 })
}
