import { transact, type Command } from './api'

type Pending = { key:string; entry:Command; rejection?:string }
const pending = new WeakMap<object,Pending>()

export function hasPending(owner:string) {
  try { return !!sessionStorage.getItem('pf.pending.'+owner) }
  catch { return true }
}

// One owner-scoped key for all manual writes. Navigation and reload only resolve.
export async function synchronizeRequest(scope:object,owner:string,live:()=>boolean,entry?:Command,retry=false) {
  const storage = 'pf.pending.'+owner
  let key = sessionStorage.getItem(storage)
  if (entry && !key) {
    key = crypto.randomUUID()
    sessionStorage.setItem(storage,key)
    pending.set(scope,{ key,entry })
  }
  if (!key) return { state:'empty' } as const
  const context = pending.get(scope)
  const command = context?.key===key ? context : undefined
  const write = !!command && !command.rejection && (entry===command.entry || retry)
  let result = await transact(key,owner,command?.entry,!write)
  if (!live()) return { state:'cancelled' } as const
  if (write && command && typeof result==='string' && result!=='expired' && result!=='unknown') {
    // Rejection cannot rule out an earlier successful delivery of this key.
    command.rejection=result
    if (result!=='invalid_receipt') {
      result = await transact(key,owner,command.entry,true)
      if (!live()) return { state:'cancelled' } as const
    }
  }
  if (result==='expired') return { state:'expired' } as const
  if (typeof result==='string') return { state:'retry',canRetry:write && !command?.rejection && result==='unknown' } as const
  if (sessionStorage.getItem(storage)!==key) throw new Error('request_changed')
  sessionStorage.removeItem(storage)
  pending.delete(scope)
  return result===null ? { state:'rejected',entry:command?.entry,reason:command?.rejection ?? 'not_saved' } as const :
    { state:'confirmed',receipt:result } as const
}
