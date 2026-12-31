import { validKey } from '@/features/transactions/recovery'
import { getSupabase } from '@/lib/supabase/client'
import { validAccount } from '@/features/accounts/api'
import type { Account } from '@/features/accounts/model'

export type Foreign = 'USD'|'RUB'
export type Quote = { id:string; date:string; value:string; source:'manual'|'exchangerate-api'; received:string }
export type Valued = Account & { eur:string|null; historical:Quote|null }
export type Overview = {
  accounts:Valued[]; total:string|null; known:string|null
  rates:Record<Foreign,{ quote:Quote|null; stale:boolean }>
  state:string; attempt:string|null; outcome:string|null; eol:string|null
}
export type Side = {
  id:string; version:number; side:'from'|'to'; name:string; date:string
  amount:string; currency:Foreign; quote:Quote|null; eur:string|null
}
export type FxRequest = {
  key:string
  action:'add_manual_rate'|'complete_missing_fx'
  payload:{ currency:Foreign; date:string; value:string } |
    { items:{ id:string; version:number; side:Side['side']; rate:string }[] }
}
export const pendingFx = new WeakMap<object,FxRequest>()

export function rateInput(input:string) {
  const value = input.trim().replace(',','.')
  return /^(0|[1-9]\d{0,11})(\.\d{1,12})?$/.test(value) && /[1-9]/.test(value) ? value : null
}

const amount = (v:unknown) => typeof v === 'string' && /^-?\d+\.\d{2}$/.test(v)
const timestamp = (v:unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v))
const day = (v:unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
function quote(q:Quote|null) {
  return q === null || (!!q && typeof q.id === 'string' && day(q.date) && timestamp(q.received) &&
    typeof q.value === 'string' && /^\d{1,12}\.\d{12}$/.test(q.value) && rateInput(q.value) !== null &&
    (q.source === 'manual' || q.source === 'exchangerate-api'))
}

export function validOverview(value:unknown):value is Overview {
  const data = value as Overview
  return !!data && Array.isArray(data.accounts) &&
    data.accounts.every(item => validAccount(item) && (item.eur === null || amount(item.eur)) && quote(item.historical)) &&
    (data.total === null || amount(data.total)) && (data.known === null || amount(data.known)) &&
    (['USD','RUB'] as const).every(code => typeof data.rates?.[code]?.stale === 'boolean' && quote(data.rates[code].quote)) &&
    typeof data.state === 'string' && (data.attempt === null || timestamp(data.attempt)) &&
    (data.outcome === null || typeof data.outcome === 'string') && (data.eol === null || timestamp(data.eol))
}

function validSide(item:Side) {
  return !!item && typeof item.id === 'string' && typeof item.name === 'string' && Number.isInteger(item.version) &&
    (item.side === 'from' || item.side === 'to') && day(item.date) && amount(item.amount) &&
    (item.currency === 'USD' || item.currency === 'RUB') && quote(item.quote) &&
    (item.quote === null ? item.eur === null : amount(item.eur))
}

export async function overview(id?:string) {
  const { data,error,status } = await getSupabase().rpc('read_account_overview',id ? { account_id:id } : {},{ get:true })
  if (status === 401 || status === 403 || (!error && data === null)) return 'expired'
  if (error || !validOverview(data)) throw new Error('read')
  return data
}

export async function missing() {
  const { data,error,status } = await getSupabase().rpc('read_pending_fx',{}, { get:true })
  if (status === 401 || status === 403 || (!error && data === null)) return 'expired'
  const sides = data as Side[]
  if (error || !Array.isArray(sides) || !sides.every(validSide)) throw new Error('read')
  return sides
}

export async function saveFx(request:FxRequest) {
  const { data,error,status } = await getSupabase().rpc(request.action,{
    request_key:request.key,payload:request.payload,
  })
  if (status === 401 || status === 403) return 'expired'
  if (error) return error.code === 'P0001' ? error.message : error.code === '22003' ? 'overflow' : 'unknown'
  if (data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length===1 &&
    (request.action === 'add_manual_rate' ? validKey(data.id) : 'items' in request.payload &&
      data.changed===new Set(request.payload.items.map(i=>i.id)).size && data.changed>0)) return 'ok'
  return 'unknown'
}
