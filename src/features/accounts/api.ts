import { validKey } from '@/features/transactions/recovery'
import { getSupabase } from '@/lib/supabase/client'
import type { Account, Fields } from './model'
import { currencies, kinds } from './model'

type Target = { id: string; expected: Account['snapshot'] }
export type Command =
  | { action:'create_account'; payload:{ fields:Fields; amount:string; date:string } }
  | { action:'update_account'; payload: Target & { fields:Fields } }
  | { action:'archive_account'; payload: Target }

export type Pending = Command & { key:string }
export const pending = new WeakMap<object,Pending>()

export function validAccount(item: unknown): item is Account {
  if (!item || typeof item !== 'object') return false
  const { id,snapshot,balance,history,future,opening } = item as Account
  const amount = (v: unknown) => typeof v === 'string' && /^-?\d+\.\d{2}$/.test(v)
  const optional = (v: unknown) => v === null || typeof v === 'string'
  return typeof id === 'string' && !!snapshot && typeof snapshot.name === 'string' &&
    Object.hasOwn(kinds,snapshot.type) && currencies.includes(snapshot.currency_code) &&
    optional(snapshot.institution) && optional(snapshot.description) && optional(snapshot.archived_at) &&
    amount(balance) && typeof history === 'boolean' && typeof future === 'boolean' &&
    (opening === null || (!!opening && typeof opening.date === 'string' && amount(opening.amount) &&
      (opening.eur === null || amount(opening.eur))))
}

export async function writeAccount(request: Pending) {
  const { data,error,status } = await getSupabase().rpc(request.action,{
    request_key:request.key,payload:request.payload,
  })
  if (status === 401 || status === 403) return 'expired'
  if (error) {
    if (error.code === 'P0001') return error.message
    if (error.code === '22003') return 'overflow'
    if (error.code === '22008') return 'invalid_date'
    return 'unknown'
  }
  return validAccount(data) && validKey(data.id) && (!('id' in request.payload) || data.id===request.payload.id) ? data : 'unknown'
}
