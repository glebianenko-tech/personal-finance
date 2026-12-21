import { loadEnv } from 'vite'
import { expect, it } from 'vitest'
import { readConfig } from '@/lib/supabase/config'

const env = loadEnv('development',process.cwd(),'VITE_')
it.each(['read_accounts','create_account','update_account','archive_account'])(
  'denies anonymous RPC %s', async name => {
    const { url,key } = readConfig('local',env)
    const result = await fetch(url+'/rest/v1/rpc/'+name,{
      method:'POST',headers:{ apikey:key,'Content-Type':'application/json' },
      body:JSON.stringify(name === 'read_accounts' ? {} : { request_key:crypto.randomUUID(),payload:{} }),
      redirect:'error',signal:AbortSignal.timeout(5000),
    })
    expect([401,403,404]).toContain(result.status)
    expect(['42501','PGRST202']).toContain((await result.json()).code)
  })
