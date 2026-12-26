import { getSupabase } from '@/lib/supabase/client'
import { currencies, decimal } from '@/features/accounts/model'
import type { Kind } from '@/features/categories/model'

export type Entry = {
  owner:string; account:string; currency:string; type:Kind; category:string; version:number
  date:string; amount:string; description:string|null
}
export type Receipt = Pick<Entry,'account'|'currency'|'type'|'amount'|'date'> & {
  id:string; manual_transaction:'saved'; eur:string|null
}

export function positiveAmount(input:string) {
  const value = decimal(input)
  return value && !value.startsWith('-') && /[1-9]/.test(value) ? value : null
}

export function validReceipt(value:unknown):value is Receipt {
  const r = value as Receipt
  const money = (s:unknown) => typeof s==='string' && /^\d+\.\d{2}$/.test(s)
  return r?.manual_transaction==='saved' && typeof r.id==='string' && typeof r.account==='string' &&
    currencies.some(c => c===r.currency) && (r.type==='income' || r.type==='expense') &&
    typeof r.date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && money(r.amount) &&
    (r.eur===null || money(r.eur))
}

export async function transact(key:string,owner:string,entry?:Entry) {
  const { data,error,status } = await getSupabase().rpc(entry ? 'create_transaction' : 'resolve_transaction',
    { request_key:key,payload:entry ?? { owner } })
  if (status===401 || status===403) return 'expired'
  if (error) {
    if (!entry) return 'unknown'
    if (error.code==='22003') return 'overflow'
    if (error.code==='22008') return 'invalid_date'
    return error.code==='P0001' ? error.message : 'unknown'
  }
  if (!entry && data && typeof data==='object' && 'manual_transaction' in data &&
    data.manual_transaction==='not_saved') return null
  return validReceipt(data) ? data : 'unknown'
}
