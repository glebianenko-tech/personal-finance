import { testProject } from './test-project.ts'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const stack = testProject
const endpoint = 'http://supabase_kong_' + stack + ':8000/functions/v1/refresh-fx'

// Only the isolated stack gets this transport. It never forwards a provider request.
export function setupFx(target: string, config: string) {
  const dir = join(target,'functions','refresh-fx')
  mkdirSync(dir,{ recursive:true })
  const src = (file:string) => readFileSync('supabase/functions/refresh-fx/'+file,'utf8')
  writeFileSync(join(dir,'handler.ts'),src('handler.ts'))
  const entry = src('index.ts')
  if (!entry.includes('refresh(request,config)')) throw new Error('PF_TEST_transport')
  writeFileSync(join(dir,'index.ts'),entry.replace('refresh(request,config)',`refresh(request,config,async (url,options) => {
    if (url === 'https://open.er-api.com/v6/latest/EUR') {
      const now = Math.floor(Date.now()/1000)
      return Response.json({ result:'success',base_code:'EUR',time_last_update_unix:now,
        time_next_update_unix:now+86400,time_eol_unix:0,rates:{EUR:1,USD:1.25,RUB:100} })
    }
    if (!String(url).startsWith(config.url+'/rest/v1/rpc/')) throw new Error('test destination')
    return fetch(url,options)
  })`))
  process.env.FX_SIGNING_KEY = randomBytes(32).toString('hex')
  process.env.FX_ENVIRONMENT = stack
  return config.replace('"edge_runtime": {','"edge_runtime": { "secrets": { "FX_SIGNING_KEY":"env(FX_SIGNING_KEY)", "FX_ENVIRONMENT":"env(FX_ENVIRONMENT)" },')
}

export async function checkFx(db:string, sql:(query:string)=>string) {
  if (db !== 'supabase_db_'+stack || !process.env.FX_SIGNING_KEY) throw new Error('Требуется тестовый стек')
  const url = 'http://127.0.0.1:54321/functions/v1/refresh-fx'
  const invalid = await fetch(url,{ method:'POST',body:'{}',headers:{ 'x-fx-id': randomUUID() },redirect:'error' })
  if (invalid.status !== 403) throw new Error('PF_TEST_unsigned_'+invalid.status)
  const schedule = readFileSync('supabase/ops/fx_schedule.sql','utf8')
    .replace(/target ~ '[^']+'/, "target = '"+endpoint+"'")
  sql(`select vault.create_secret('${process.env.FX_SIGNING_KEY}','fx_signing_key');
    select vault.create_secret('${stack}','fx_environment');
    select vault.create_secret('${endpoint}','fx_endpoint');`)
  sql(schedule)
  sql(schedule)
  sql(readFileSync('supabase/tests/database/fx-access.sql','utf8'))
  console.log('Vault и очереди pg_net закрыты для anon, authenticated, authenticator и service_role.')
  if (sql("select count(*) from cron.job where jobname='personal-finance-fx' and schedule='15 3 * * *'") !== '1') {
    throw new Error('PF_TEST_cron')
  }
  sql("select cron.alter_job(jobid,schedule:='2 seconds') from cron.job where jobname='personal-finance-fx'")
  try {
    for (let i=0;i<35;i++) {
      await sleep(1000)
      if (sql("select count(*) from pf_internal.fx_runs where outcome='success' and completed_at is not null") === '1') break
    }
  } finally {
    sql("select cron.unschedule('personal-finance-fx')")
  }
  sql('select pf_internal.enqueue_fx()')
  if (sql('select count(*) from pf_internal.fx_runs') !== '1' ||
    sql("select count(*) from exchange_rates where source='exchangerate-api' and ((currency_code='USD' and rate_to_eur=0.8) or (currency_code='RUB' and rate_to_eur=0.01))") !== '2') {
    const status = sql("select string_agg(outcome,',') from pf_internal.fx_runs")
    const http = sql('select status_code from net._http_response order by id desc limit 1')
    throw new Error('PF_TEST_schedule_'+status.replace(/[^a-z_]/g,'')+'_'+http.replace(/\D/g,''))
  }
  console.log('Cron → pg_net → Edge → RPC: подпись, отказ без неё, повтор и пара USD/RUB проверены.')
}
