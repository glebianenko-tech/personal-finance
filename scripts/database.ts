import { disposable } from './disposable.ts'
import { testProject } from './test-project.ts'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setupFx,checkFx } from './check-fx.ts'
import { runRaces } from './races.ts'
import { checkColumns } from './schema.ts'
import { interactiveOwner, localAuth } from './owner.ts'
import { checkAuth } from './check-auth.ts'

const command = process.argv[2]
const rebuild = ['rebuild','auth','browser','rls','isolated-types','fx'].includes(command ?? '')
const root = realpathSync(process.cwd())
const main = 'personal-finance'
const test = testProject
const project = rebuild ? test : main
const db = 'supabase_db_' + project
const cliPath = join(root, 'node_modules/supabase/dist/supabase.js')
const config = readFileSync('supabase/config.jsonc', 'utf8')
const migrations = readdirSync('supabase/migrations').filter(f => f.endsWith('.sql')).sort()
const typePath = 'src/lib/supabase/database.types.ts'
let cwd = root
let ownership:ReturnType<typeof disposable> | undefined
let expectedConfig=''

function run(program: string, args: string[], input?: string) {
  const result = spawnSync(program, args, {
    cwd, input, encoding: 'utf8', windowsHide: true,
    // A fresh CI runner downloads all the Supabase images on the first start.
    timeout: program === process.execPath && args[1] === 'start' ? 600_000 : 240_000,
    maxBuffer: 8 * 1024 * 1024,
  })
  if (result.status !== 0) {
    // Whitelist test labels and SQLSTATE only. CLI and psql diagnostics can include credentials or rows.
    const labels = (result.stderr + (args[1]==='db' ? result.stdout : '')).match(/(?:SQLSTATE |ERROR:\s+)[A-Z0-9]{5}\b|PF_TEST_[a-zA-Z0-9_]+|[0-9]+\.sql:\d+|at character \d+|line \d+|syntax error|permission denied(?: for (?:schema|function|table) [a-z_]+)?|not found|unhealthy|timeout|does not exist|not running|already exists|[a-z]+Error\b|no such file|connection refused|port is already allocated|failed to [a-z]+|not available|not ready/gi)
    throw new Error([program === 'docker' ? 'Docker ' + args[0] : 'CLI ' + args[1], ...(labels ?? [])].join(' '))
  }
  return result.stdout.trim()
}

function cli(...args: string[]) {
  if (rebuild) {
    const file=join(cwd,'supabase/config.jsonc')
    if (!expectedConfig || realpathSync(file)!==file || readFileSync(file,'utf8')!==expectedConfig ||
      !realpathSync(cwd).startsWith(join(root,'.vite','schema-test-'))) throw Error('PF_TEST_config_changed')
  }
  return run(process.execPath, [cliPath, ...args, '--workdir', cwd])
}

const docker = (...args: string[]) => run('docker', args)
const sql = (input: string) => run('docker', ['exec','-i', db,'psql','-XAtq','-U','postgres','-d','postgres',
  '-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'], input)
const testFile = (name: string) => readFileSync('supabase/tests/database/' + name + '.sql', 'utf8')

function assertTarget() {
  const identity = docker('inspect','--format','{{.Name}} {{.State.Running}} {{range .Mounts}}{{.Name}} {{end}}',db).split(/\s+/)
  if (identity[0] !== '/' + db || identity[1] !== 'true' || !identity.slice(2).includes(db)) {
    throw new Error('Неверный контейнер или том PostgreSQL')
  }
}

function generate() {
  const types = cli('gen','types','--lang','typescript','--schema','public')
    .replaceAll('\r\n','\n').replace(/[ \t]+$/gm,'') + '\n'
  if (!types.includes('export type Database') || !types.includes('fx_status') || /postgres(?:ql)?:\/\/|sb_secret_/.test(types)) {
    throw new Error('Неверный вывод gen types')
  }
  return types
}

function writeTypes() {
  const types = generate()
  mkdirSync('.vite', { recursive: true })
  const tmp = '.vite/types-' + process.pid
  writeFileSync(tmp, types, { flag: 'wx' })
  renameSync(tmp, typePath)
  console.log('Типы сгенерированы.')
}

function checkTypes(generated: string) {
  if (readFileSync(typePath,'utf8').replaceAll('\r\n','\n') !== generated) {
    throw new Error('Обновите типы базы в ' + typePath)
  }
  console.log('Типы актуальны.')
}

// Only run DEV-008 fixtures on an empty isolated database.
function assertEmpty() {
  sql(`do $$
    declare t regclass; populated boolean;
    begin
      for t in select 'auth.users'::regclass union all
        select oid::regclass from pg_class where relnamespace='public'::regnamespace
          and relkind='r' and relname <> 'currencies'
      loop
        execute format('select exists (select from %s)', t) into populated;
        if populated then raise exception 'PF_TEST_nonempty_%', t; end if;
      end loop;
    end $$;`)
}

function verify() {
  assertTarget()
  const history = sql('select version from supabase_migrations.schema_migrations order by version;')
  if (history.replaceAll('\r','') !== migrations.map(f => f.split('_')[0]).join('\n')) throw new Error('История миграций')
  checkColumns(sql)
  sql('begin;\n' + testFile('structure') + '\nrollback;')
  if (!rebuild) {
    console.log('Проверены структура и права Local без изменения данных.')
    return
  }
  assertEmpty()
  sql('begin;\nset local statement_timeout = \'10s\';\n' +
    ['fixtures','role-probes','constraints','accounts'].map(testFile).join('\n') + '\nrollback;')
  sql('begin;\n' + testFile('fixtures') + '\ngrant execute on function pg_temp.k(integer) to authenticated;\n' +
    testFile('fx') + '\nrollback;')
  sql('begin;\n' + testFile('fixtures') + '\n' + testFile('categories') + '\nrollback;')
  sql('begin;\n' + testFile('fixtures') + '\n' + testFile('manual') + '\nrollback;')
  sql('begin;\n' + testFile('fixtures') + '\n' + testFile('transfers') + '\nrollback;')
  sql('begin;\n' + testFile('fixtures') + '\n' + testFile('reconciliation') + '\nrollback;')
  sql('begin;\n' + testFile('fixtures') + '\n' + testFile('lifecycle') + '\nrollback;')
  console.log('DEV-019 lifecycle, pairs, FX, rollback, version and recovery passed.')
  sql('begin;\n' + testFile('fixtures') + '\n' + testFile('recovery') + '\nrollback;')
  console.log('DEV-020: 8 exact rollbacks, 13 negative cases, legacy/incomplete isolation, 3 tombstones, 7 commands, 9 events, pair v1 balances 79.00/70.00.')
  console.log('DEV-020 manual tombstone 100.00, one recovered expense v1 87.50, USD 100.00 frozen EUR 90.00 after 0.80. Additional 6 requests and 7 audits.')
  checkHistory()
  for (const level of ['read committed', 'read uncommitted', 'repeatable read', 'serializable']) {
    const actual = sql(`begin isolation level ${level};
      show transaction_isolation;
      ${testFile('isolation')}
      rollback;`)
    if (actual !== level) throw new Error('Не подтверждён уровень изоляции ' + level)
  }
  console.log('TL-008-01 проверено на записях операций и изменениях счетов при четырёх уровнях изоляции.')
  assertEmpty()
  console.log('Проверены структура, права ролей, положительные и отрицательные сценарии.')
}

function checkHistory() {
  // Explain the actual limited scan, since EXPLAIN of the scalar RPC hides it.
  const source = readFileSync('supabase/migrations/20261228001800_history.sql','utf8')
  const scan = source.split('with page as materialized (')[1]?.split('limit 51')[0]
  if (!scan) throw new Error('PF_TEST_history_plan')
  const statuses = ['active','deleted']
  const plans = sql(['begin;',testFile('fixtures'),testFile('history'),
    ...statuses.map(status => 'explain (analyze,buffers,format json) ' + scan
      .replaceAll('deletion',"'"+status+"'").replaceAll('search_text',"''")
      .replace(/\b(start_date|end_date|account_filter|category_filter|kind|cursor_date|cursor_time|cursor_id)\b/g,'null')
      + 'limit 51;'), 'rollback;'].join('\n'))
  const results = JSON.parse(plans.replace(/\]\s*\[/,','))
  for (const [i,status] of statuses.entries()) {
    const plan = results[i].Plan
    if (plan['Actual Rows']!==51) throw new Error('PF_TEST_history_plan_rows')
    type Node = { 'Node Type':string; 'Index Name'?:string; Plans?:Node[] }
    function describe(node:Node):string[] {
      return [node['Index Name'] ?? node['Node Type'],...(node.Plans ?? []).flatMap(describe)]
    }
    const nodes = describe(plan)
    console.log('History',status,nodes.join(' / '),plan['Shared Hit Blocks'],'hits',results[i]['Execution Time'],'ms')
  }
}

function resetTestOnly() {
  if (!rebuild || project !== test || !realpathSync(cwd).startsWith(join(root,'.vite','schema-test-')) ||
      !readFileSync(join(cwd, 'supabase/config.jsonc'),'utf8').includes('"project_id": "' + test + '"') ||
      docker('ps','--filter','name=^/supabase_db_' + main + '$','-q')) throw new Error('Сброс запрещён')
  assertTarget()
  if (!ownership) throw Error('PF_TEST_missing_proof')
  ownership.reset(()=>cli('db','reset','--no-seed'))
  assertTarget()
}

function upgradeFx(target: string, deferred: string[]) {
  if (project !== test || command !== 'fx' || deferred.length !== 10) throw new Error('PF_TEST_upgrade_target')
  assertTarget()
  assertEmpty()
  sql(testFile('fixtures'))
  sql(`insert into public.transactions(user_id,type,to_account_id,to_amount,operation_date,fx_status,source)
    values(md5('dev008-test-1')::uuid,'opening',md5('dev008-test-17')::uuid,42,'2026-01-01','missing','manual')`)
  const snapshot = () => sql(`select md5(jsonb_agg(to_jsonb(t) order by id)::text) from public.transactions t`)
  const before = snapshot()
  for (const f of deferred.slice(0,2)) writeFileSync(join(target,'migrations',f),readFileSync(join('supabase/migrations',f)))
  cli('migration','up')
  if (before !== snapshot()) throw new Error('PF_TEST_upgrade_history')
  console.log('Обновление 011 → 013 сохранило операции и не заполнило пропуски без подтверждения.')
  const categories = () => sql("select md5(jsonb_agg(to_jsonb(c)-'version' order by id)::text) from categories c")
  const original = categories()
  const file = deferred[2]!
  writeFileSync(join(target,'migrations',file),readFileSync(join('supabase/migrations',file)))
  cli('migration','up')
  if (before !== snapshot() || categories() !== original || sql('select bool_and(version=1) from categories') !== 't')
    throw new Error('PF_TEST_upgrade_categories')
  console.log('Обновление 013 → 014 сохранило операции и категории.')
  const manual = deferred[3]!
  writeFileSync(join(target,'migrations',manual),readFileSync(join('supabase/migrations',manual)))
  cli('migration','up')
  if (before !== snapshot() || categories() !== original) throw new Error('PF_TEST_upgrade_manual')
  const receipt = sql(testFile('upgrade-transfer'))
  if (JSON.parse(receipt).manual_transaction!=='saved') throw new Error('PF_TEST_legacy_receipt')
  const legacy = () => sql(`select md5(jsonb_agg(to_jsonb(t)-'parent_transaction_id'-'deleted_with_parent' order by id)::text)
    from public.transactions t;
    select md5(jsonb_agg(to_jsonb(r) order by id)::text) from operation_requests r;
    select md5(jsonb_agg(to_jsonb(a) order by id)::text) from audit_log a;`)
  const prior = legacy()
  const transfer = deferred[4]!
  writeFileSync(join(target,'migrations',transfer),readFileSync(join('supabase/migrations',transfer)))
  cli('migration','up')
  if (legacy() !== prior || sql('select bool_and(parent_transaction_id is null and not deleted_with_parent) from transactions') !== 't')
    throw new Error('PF_TEST_upgrade_transfer')
  if (sql(testFile('upgrade-transfer')) !== receipt || legacy() !== prior) throw new Error('PF_TEST_replay_legacy')
  const guard = deferred[5]!
  writeFileSync(join(target,'migrations',guard),readFileSync(join('supabase/migrations',guard)))
  cli('migration','up')
  if (sql(testFile('upgrade-transfer')) !== receipt || legacy() !== prior) throw new Error('PF_TEST_replay_guard')
  const reconciliation = deferred[6]!
  const history = deferred[7]!
  writeFileSync(join(target,'migrations',history),readFileSync(join('supabase/migrations',history)))
  writeFileSync(join(target,'migrations',reconciliation),readFileSync(join('supabase/migrations',reconciliation)))
  cli('migration','up')
  if (sql(testFile('upgrade-transfer')) !== receipt || legacy() !== prior) throw new Error('PF_TEST_replay_reconciliation')
  const lifecycle = deferred[8]!
  writeFileSync(join(target,'migrations',lifecycle),readFileSync(join('supabase/migrations',lifecycle)))
  cli('migration','up')
  if (sql(testFile('upgrade-transfer')) !== receipt || legacy() !== prior) throw new Error('PF_TEST_replay_lifecycle')
  console.log('015 → 016 → 01610 → 017 → 018 → 019 preserved history, audit and replay.')
  const previousCommands=sql(testFile('upgrade-recovery'))
  const before020=legacy()
  const recovery = deferred[9]!
  writeFileSync(join(target,'migrations',recovery),readFileSync(join('supabase/migrations',recovery)))
  cli('migration','up')
  const upgraded = () => sql(`select md5(jsonb_agg(to_jsonb(t)-'parent_transaction_id'-'deleted_with_parent' order by id)::text)
    from public.transactions t;
    select md5(jsonb_agg(to_jsonb(r)-'request_family' order by id)::text) from operation_requests r;
    select md5(jsonb_agg(to_jsonb(a) order by id)::text) from audit_log a;`)
  if (upgraded() !== before020 || sql(testFile('upgrade-transfer')) !== receipt ||
    sql(testFile('upgrade-recovery')) !== previousCommands || upgraded() !== before020 ||
    sql('select count(*) from operation_requests where request_family is not null') !== '0') throw new Error('PF_TEST_020_upgrade')
  console.log('DEV-020 populated upgrade: historical digests, receipts, exact replay across five families, ledger and audit preserved. No backfill.')
  resetTestOnly()
}

function snapshot() {
  verify()
  // pg_dump generates a fresh restrict key for each dump. Compare everything else, including ACLs.
  const schema = docker('exec', db, 'pg_dump','-U','postgres','-d','postgres','--schema-only','-n','public','-n','pf_internal')
    .replace(/^\\(?:un)?restrict .*$/gm,'')
  const rows = sql("select row_to_json(c) from public.currencies c order by code;")
  return { schema, rows, types: generate() }
}

async function isolated() {
  const running = () => docker('ps','--filter','name=^/supabase_.*_personal-finance(-schema-test(-dev020)?)?$','-q')
  if (running()) throw new Error('Сначала остановите Local и тестовый стек')
  const mainVolumes = () => docker('volume','ls','--filter','name=_personal-finance$','--format','{{.Name}} {{.Mountpoint}}')
  const before = mainVolumes()
  const guard = disposable(test,docker,!!process.env.CI)
  ownership=guard
  function stopAndVerify() {
    guard.stop(()=>cli('stop','--no-backup'))
    if (running()) throw new Error('После остановки остались контейнеры проекта')
    if (before !== mainVolumes()) throw new Error('Изменился набор томов Local')
    console.log('Тестовый стек остановлен, тома Local сохранены.')
  }
  const parent = resolve('.vite')
  mkdirSync(parent, { recursive: true })
  if (realpathSync(parent) !== parent) throw new Error('Недопустимый тестовый каталог')
  cwd = mkdtempSync(join(parent,'schema-test-'))
  const target = join(cwd,'supabase')
  mkdirSync(join(target,'migrations'), { recursive: true })
  const isolatedConfig = config.replace('"project_id": "' + main + '"','"project_id": "' + test + '"')
  if (command !== 'fx') {
    mkdirSync(join(target,'functions','refresh-fx'),{ recursive:true })
    for (const file of ['index.ts','handler.ts']) {
      writeFileSync(join(target,'functions','refresh-fx',file),readFileSync(join('supabase/functions/refresh-fx',file)))
    }
  }
  expectedConfig=command === 'fx' ? setupFx(target,isolatedConfig) : isolatedConfig
  if (!expectedConfig.includes('"project_id": "'+test+'"') || expectedConfig.match(/^\s*"project_id"\s*:/gm)?.length!==1)
    throw Error('PF_TEST_project_config')
  writeFileSync(join(target,'config.jsonc'),expectedConfig,{flag:'wx'})
  const deferred = command === 'fx' ? migrations.filter(f => f.includes('_fx_') || f.endsWith('_categories_rpc.sql') || f.endsWith('_manual_transactions.sql') || f.endsWith('_transfers.sql') || f.endsWith('_fee_snapshot.sql') || f.endsWith('_reconciliation.sql') || f.endsWith('_history.sql') || f.endsWith('_lifecycle.sql') || f.endsWith('_recovery.sql')) : []
  for (const f of migrations) {
    if (!deferred.includes(f)) writeFileSync(join(target,'migrations',f),readFileSync(join('supabase/migrations',f)))
  }
  console.log('Запуск отдельной тестовой базы ' + test)
  guard.start(()=>cli('start','-x',command === 'fx' ? 'logflare,vector' : 'logflare,vector,edge-runtime'))
  try {
    resetTestOnly()
    if (command === 'fx') {
      upgradeFx(target,deferred)
      verify()
      assertTarget()
      run('docker',['exec','-i',db,'psql','-XAtq','-U','supabase_admin','-d','postgres',
        '-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],readFileSync('supabase/ops/fx_extension_access.sql','utf8'))
      await checkFx(db,sql)
      sql('begin;\n' + testFile('structure') + '\nrollback;')
      return
    }
    if (command === 'isolated-types') {
      verify()
      writeTypes()
      return
    }
    if (command === 'auth' || command === 'browser' || command === 'rls') {
      verify()
      const auth = localAuth(authStatus())
      await checkAuth(db, auth, sql, command)
      if (command === 'rls') {
        // Run the original Vitest suite against the populated isolated stack.
        const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs','run','--mode','integration'], {
          cwd: root, windowsHide: true, timeout: 90000, stdio: 'inherit',
          env: { ...process.env, PF_SCHEMA_TEST: '1', PF_PROBE_PROJECT:test, VITE_APP_ENV: 'local',
            VITE_SUPABASE_URL: auth.url, VITE_SUPABASE_PUBLISHABLE_KEY: auth.key },
        })
        if (result.status !== 0) throw new Error('Проверка изолированного API не завершена')
      }
    } else {
      const first = snapshot()
      sql(testFile('fixtures'))
      await runRaces(db, sql)
      resetTestOnly()
      const second = snapshot()
      for (const key of ['schema','rows','types'] as const) {
        if (first[key] !== second[key]) throw new Error('Различие после reset — ' + key)
      }
      checkTypes(second.types)
      cli('migration','up')
      verify()
      console.log('Два чистых развёртывания совпали. Повторное применение проверено.')
    }
  } finally {
    stopAndVerify()
  }
}

function authStatus() {
  const gateway = 'supabase_kong_' + project
  if (!docker('port',gateway,'8000/tcp').split(/\r?\n/).some(line => /^(127\.0\.0\.1|0\.0\.0\.0):54321$/.test(line))) {
    throw new Error('Проверьте шлюз Local')
  }
  return JSON.parse(cli('status','-o','json'))
}

async function mainTask() {
  if (process.env.DOCKER_HOST || process.env.SUPABASE_STACK || process.env.SUPABASE_EXPERIMENTAL_STACK_ENABLED ||
      !/^(?:npipe:\/\/\/\/\.\/pipe\/|unix:\/\/\/)/.test(docker('context','inspect','--format','{{.Endpoints.docker.Host}}')) ||
      !config.includes('"project_id": "' + main + '"')) throw new Error('Требуется локальный Docker и стандартный проект')
  if (rebuild) return isolated()
  assertTarget()
  switch (command) {
    case 'create':
    case 'password':
      verify()
      try {
        await interactiveOwner(db, authStatus(), sql, command)
      } catch {
        throw new Error('Операция не подтверждена. Проверьте Local, логин и длину пароля. При частичном создании повторите с тем же логином. При сбросе проверьте пароль и сессии.')
      }
      break
    case 'migrate':
      cli('migration','up')
      console.log('Локальные миграции применены.')
      break
    case 'test':
      verify()
      break
    case 'types':
      writeTypes()
      break
    case 'types-check':
      checkTypes(generate())
      break
    default: throw new Error('Неизвестная команда')
  }
}

mainTask().catch((error: Error) => {
  console.error(error.message)
  process.exitCode = 1
})
