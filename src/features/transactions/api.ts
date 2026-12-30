import { displayDate, parseDate } from '@/lib/dateTime'
import { getSupabase } from '@/lib/supabase/client'
import { currencies, decimal, type Account } from '@/features/accounts/model'
import type { Kind } from '@/features/categories/model'

type Single = {
  owner:string; account:string; currency:string; type:Kind; category:string; version:number
  date:string; amount:string; description:string|null
}
type Transfer = Pick<Single,'owner'|'account'|'amount'|'date'|'description'> & {
  type:'transfer'; expected:Account['snapshot']; toAccount:string; toExpected:Account['snapshot']; toAmount:string
  fee:Pick<Single,'account'|'amount'|'category'|'version'>|null
}
export type Entry = Single | Transfer
export type Reconciliation = {
  owner:string; account:string; expected:Account['snapshot']; type:'adjustment'; date:string; actual:string
}
export type Preview = { balance:string; difference:string; eur:string|null; today:string; revision:string }
export type Adjustment = Reconciliation & { preview:Preview }
export type Guard = { id:string; version:number; root:string; rootVersion:number; fee:string|null; feeVersion:number|null }
type Base = Pick<Reconciliation,'account'|'expected'|'date'> & { description:string|null }
export type Changes = Base & (
  { amount:string } | { actual:string; preview:Preview } |
  Pick<Single,'amount'|'category'|'version'> | Pick<Transfer,'amount'|'toAccount'|'toExpected'|'toAmount'|'fee'>
)
export type ZeroCorrection = Omit<Adjustment,'owner'|'type'>
export type Lifecycle = { owner:string; type:'lifecycle'; guard:Guard } & (
  { action:'update'; changes:Changes } | { action:'delete'|'restore'; changes:null } |
  { action:'delete'; changes:ZeroCorrection }
)
export type Changed = Pick<Lifecycle,'action'|'type'> & {
  id:string; version:number; manual_transaction:'changed'
}
export type Command = Entry | Adjustment | Lifecycle
export type AdjustmentReceipt = Pick<Adjustment,'type'|'account'|'actual'|'date'|'preview'> & {
  currency:string; id:string|null; manual_transaction:'saved'|'unchanged'
}
type Side = { account:string; currency:string; amount:string; eur:string|null }
export type Receipt = Side & { id:string; manual_transaction:'saved'; date:string } & (
  { type:Kind } | { type:'transfer'; toAccount:string; toCurrency:string; toAmount:string; toEur:string|null
    fee:(Side & { id:string })|null }
)

// Preview only. PostgreSQL computes and records the actual balances.
export function netChange(principal:string, fee:string, outgoing:boolean) {
  const value = (outgoing ? -1n : 1n)*cents(principal)-cents(fee)
  const digits = (value<0n ? -value : value).toString().padStart(3,'0')
  return (value<0n ? '-' : '')+digits.slice(0,-2)+'.'+digits.slice(-2)
}

export function positiveAmount(input:string) {
  const value = decimal(input)
  return value && !value.startsWith('-') && /[1-9]/.test(value) ? value : null
}

const uuid = (id:unknown) => typeof id==='string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
const cents = (s:string) => {
  const [whole,fraction=''] = s.split('.')
  return BigInt(whole! + fraction.padEnd(2,'0'))
}

function validSide(side:Side) {
  return uuid(side.account) && currencies.some(c => c===side.currency) &&
    typeof side.amount==='string' && /^(0|[1-9]\d{0,15})\.\d{2}$/.test(side.amount) && cents(side.amount)>0n &&
    (side.currency==='EUR' ? side.eur===side.amount :
      side.eur===null || (typeof side.eur==='string' && /^(0|[1-9]\d{0,17})\.\d{2}$/.test(side.eur)))
}

// Verify that at least one positive numeric(24,12) quote can produce all
// supplied EUR values for this currency. For positive half-up rounding,
// the lower half-cent is inclusive and the upper half-cent is exclusive.
function consistentValuations(...sides:Side[]) {
  if (sides.some(s => s.eur===null)) return sides.every(s => s.eur===null)
  const scale = 10n**12n
  let low = 1n, high = 10n**24n-1n
  for (const side of sides) {
    const amount = 2n*cents(side.amount)
    const value = 2n*cents(side.eur!)
    const first = ((value-1n)*scale+amount-1n)/amount
    const last = ((value+1n)*scale-1n)/amount
    if (first>low) low=first
    if (last<high) high=last
  }
  return low<=high
}

export function validReceipt(value:unknown,original?:Entry):value is Receipt {
  const r = value as Receipt
  if (r?.manual_transaction!=='saved' || !uuid(r.id) || !validSide(r) || !consistentValuations(r) ||
      typeof r.date!=='string' || parseDate(displayDate(r.date))!==r.date) return false
  if (original && (original.type!==r.type || original.account!==r.account || original.date!==r.date ||
      cents(original.amount)!==cents(r.amount) ||
      (original.type==='transfer' ? original.expected.currency_code : original.currency)!==r.currency)) return false
  // All required keys are checked here, including explicit nulls.
  if (r.type!=='transfer') return (r.type==='income' || r.type==='expense') && Object.keys(r).length===8
  const to = { account:r.toAccount,amount:r.toAmount,currency:r.toCurrency,eur:r.toEur }
  if (Object.keys(r).length!==13 || !validSide(to) || !consistentValuations(to) || r.account===to.account ||
      (r.currency===to.currency && (r.amount!==to.amount || r.eur!==to.eur))) return false
  const f = r.fee
  if (f!==null) {
    if (!f || Object.keys(f).length!==5 || !uuid(f.id) || f.id===r.id || !validSide(f)) return false
    const payer = f.account===r.account ? r : f.account===to.account ? to : null
    if (!payer || payer.currency!==f.currency || !consistentValuations(payer,f)) return false
  }
  if (original?.type!=='transfer') return true
  return original.toAccount===to.account && original.toExpected.currency_code===to.currency &&
    cents(original.toAmount)===cents(to.amount) &&
    (original.fee===null ? f===null : !!f && original.fee.account===f.account &&
      cents(original.fee.amount)===cents(f.amount))
}

function validDay(day:string) {
  return typeof day==='string' && parseDate(displayDate(day))===day
}

export function validPreview(p:Preview,actual:string,date:string,currency:string,account:string) {
  if (!p || Object.keys(p).length!==5 || typeof p.revision!=='string' || !/^[a-f0-9]{64}$/.test(p.revision) ||
    !validDay(p.today) || !validDay(date) || date>p.today ||
    typeof actual!=='string' || decimal(actual)!==actual ||
    typeof p.balance!=='string' || !/^-?(0|[1-9]\d{0,16})\.\d{2}$/.test(p.balance) ||
    typeof p.difference!=='string' || !/^-?(0|[1-9]\d{0,15})\.\d{2}$/.test(p.difference) ||
    cents(actual)-cents(p.balance)!==cents(p.difference)) return false
  if (p.difference==='0.00') return p.eur==='0.00'
  const side = { account,currency,amount:p.difference.replace('-',''),eur:p.eur }
  return validSide(side) && consistentValuations(side)
}

export async function previewReconciliation(payload:Reconciliation & { exclude?:string }) {
  const { data,error,status } = await getSupabase().rpc('preview_reconciliation',{ payload })
  if (status===401 || status===403) return 'expired'
  if (error) return error.code==='22003' ? 'overflow' :
    error.code==='P0001' && typeof error.message==='string' ? error.message : 'invalid_preview'
  if (status<200 || status>=300) return 'invalid_preview'
  const p = data as Preview
  return validPreview(p,payload.actual,payload.date,payload.expected.currency_code,payload.account) ? p : 'invalid_preview'
}

export function validAdjustment(value:unknown,original?:Command):value is AdjustmentReceipt {
  const r = value as AdjustmentReceipt
  if (r?.type!=='adjustment' || Object.keys(r).length!==8 || !uuid(r.account) ||
    !currencies.some(c => c===r.currency) || !validPreview(r.preview,r.actual,r.date,r.currency,r.account)) return false
  if (r.preview.difference==='0.00' ? r.manual_transaction!=='unchanged' || r.id!==null :
    r.manual_transaction!=='saved' || !uuid(r.id)) return false
  return !original || (original.type==='adjustment' && original.account===r.account &&
    original.expected.currency_code===r.currency && original.date===r.date && original.actual===r.actual &&
    (Object.keys(original.preview) as (keyof Preview)[]).every(k => original.preview[k]===r.preview[k]))
}

export function validChange(value:unknown,original?:Command):value is Changed {
  const r = value as Changed
  return r?.manual_transaction==='changed' && r.type==='lifecycle' && Object.keys(r).length===5 &&
    uuid(r.id) && Number.isSafeInteger(r.version) && r.version>1 &&
    ['update','delete','restore'].includes(r.action) &&
    (!original || (original.type==='lifecycle' && original.action===r.action &&
      original.guard.id===r.id && original.guard.version+1===r.version))
}

export async function transact(key:string,owner:string,original?:Command,lookup=false) {
  const entry = lookup ? undefined : original
  const { data,error,status } = await getSupabase().rpc(entry ? 'create_transaction' : 'resolve_transaction',
    { request_key:key,payload:entry ?? { owner } })
  if (status===401 || status===403) return 'expired'
  if (error) {
    if (!entry || status===0) return 'unknown'
    if (error.code==='22003') return 'overflow'
    if (error.code==='22008') return 'invalid_date'
    return error.code==='P0001' && typeof error.message==='string' && error.message!=='unknown'
      ? error.message : 'invalid_receipt'
  }
  if (status<200 || status>=300) return 'invalid_receipt'
  if (!entry && data && typeof data==='object' && 'manual_transaction' in data &&
    Object.keys(data).length===1 && data.manual_transaction==='not_saved') return null
  if (validChange(data,original)) return data
  if (original?.type==='lifecycle') return 'invalid_receipt'
  if (validAdjustment(data,original)) return data
  return original?.type!=='adjustment' && validReceipt(data,original) ? data : 'invalid_receipt'
}
