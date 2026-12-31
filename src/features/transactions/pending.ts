import { pending as accounts } from '@/features/accounts/api'
import { pending as categories } from '@/features/categories/api'
import { pendingFx } from '@/features/fx/api'
import { authorized, exclusive, reserve, resolveOther, settle } from './recovery'
import { transact, type Command } from './api'

type Pending = { key:string; entry:Command; rejection?:string }
const pending = new WeakMap<object,Pending>()

export function hasPending(owner:string) {
  try { return !!sessionStorage.getItem('pf.pending.'+owner) }
  catch { return true }
}

// A new draft never claims an existing key. Only the original in-memory command can retry.
export function synchronizeRequest(scope:object,owner:string,live:()=>boolean,entry?:Command,retry=false) {
  return exclusive(owner,async marker=>{
    if (!live()) return { state:'cancelled' } as const
    if (marker && entry) return { state:'retry',canRetry:false } as const
    if (marker && marker.family!=='manual') {
      const ticket={...marker,owner}
      const status=await resolveOther(ticket)
      if (status==='expired' || !await authorized(scope,owner,live)) return { state:'expired' } as const
      await settle(ticket,live)
      for (const cache of [accounts,categories,pendingFx]) {
        if (cache.get(scope)?.key===ticket.key) cache.delete(scope)
      }
      return {state:'resolved',status} as const
    }
    const key=marker?.key ?? (entry ? crypto.randomUUID() : null)
    if (!key) return { state:'empty' } as const
    const ticket={owner,key,family:'manual'} as const
    if (entry) {
      await reserve(ticket)
      pending.set(scope,{ key,entry })
    }
    if (!live()) return { state:'cancelled' } as const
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
    if (!await authorized(scope,owner,live)) return {state:'expired'} as const
    await settle(ticket,live)
    pending.delete(scope)
    return result===null ? { state:'rejected',entry:command?.entry,reason:command?.rejection ?? 'not_saved' } as const :
      { state:'confirmed',receipt:result } as const
  })
}
