import { loadEnv } from 'vite'
import { expect, it } from 'vitest'
import { readConfig } from '@/lib/supabase/config'

const env = loadEnv('development',process.cwd(),'VITE_')
it.each(['read_transaction','preview_reconciliation','create_transaction','resolve_transaction','resolve_command','create_category','update_category','archive_category','restore_category','initialize_categories',
  'read_accounts','create_account','update_account','archive_account','read_account_overview','read_pending_fx',
  'add_manual_rate','complete_missing_fx','claim_fx_run','finish_fx_run'])(
  'denies anonymous RPC %s', async name => {
    const { url,key } = readConfig('local',env)
    const result = await fetch(url+'/rest/v1/rpc/'+name,{
      method:'POST',headers:{ apikey:key,'Content-Type':'application/json' },
      body:JSON.stringify((name.startsWith('read_') && name!=='read_transaction') || name==='initialize_categories' ? {} : name==='read_transaction' || name==='preview_reconciliation' ? { payload:{} } :
        name.endsWith('_run') ? { run_id:crypto.randomUUID(),...(name==='finish_fx_run' ? { body:null,failure:'network' } : {}) } :
        { request_key:crypto.randomUUID(),payload:{} }),
      redirect:'error',signal:AbortSignal.timeout(5000),
    })
    expect([401,403,404]).toContain(result.status)
    expect(['42501','PGRST202']).toContain((await result.json()).code)
  })
