import { currencies, kinds as accountKinds, type Account } from '@/features/accounts/model'
import type { Category } from '@/features/categories/model'
import { overview } from '@/features/fx/api'
import { readCategories } from '@/features/categories/api'
import type { Guard } from '@/features/transactions/api'
import { getSupabase } from '@/lib/supabase/client'
import { calendar, fields, kinds, uuid } from './api'

type Reference = { id:string; name:string; currency:string; type:string }
type Item = {
  id:string; version:number; type:keyof typeof kinds; description:string|null; operation_date:string
  from_amount:string|null; to_amount:string|null; from_account_id:string|null; to_account_id:string|null
  from_amount_eur:string|null; to_amount_eur:string|null; category_id:string|null
  from_fx_rate_id:string|null; to_fx_rate_id:string|null; fx_status:string
  parent_transaction_id:string|null; deleted_at:string|null; deleted_with_parent:boolean; source:string
  created_at:string; updated_at:string
}
export type Detail = {
  guard:Guard; item:Item; fee:Item|null; parent:Item|null; linked:boolean; references:Reference[]
  fromRate:string|null; toRate:string|null
  events:{ action:string; at:string; version:number }[]
}
export type CardData = Detail & { accounts:Account[]; categories:Category[] }

const itemFields = ['id','version','type','description','operation_date','source','category_id',
  'from_amount','to_amount','from_account_id','to_account_id','from_amount_eur','to_amount_eur',
  'from_fx_rate_id','to_fx_rate_id','fx_status','parent_transaction_id','deleted_at','deleted_with_parent',
  'created_at','updated_at']
const version = (v:unknown) => typeof v==='number' && Number.isInteger(v) && v>0 && v<=2147483647
function timestamp(v:unknown) {
  return typeof v==='string' && calendar(v.slice(0,10)) &&
    /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/.test(v) &&
    Number.isFinite(Date.parse(v))
}

function validReference(ref:Reference) {
  return fields(ref,['id','name','currency','type']) && uuid(ref.id) &&
    typeof ref.type==='string' && typeof ref.name==='string' && ref.name.trim()!=='' && currencies.some(code => code===ref.currency) &&
    (Object.hasOwn(accountKinds,ref.type) || ['credit_card','loan','mortgage','debt','receivable'].includes(ref.type))
}

// Amounts have four places, quotes twelve. Round the exact product once to EUR cents.
function valued(amount:string,rate:string,eur:string) {
  const digits = (s:string) => BigInt(s.replace('.',''))
  const divisor = 10n**14n
  return (digits(amount)*digits(rate)+divisor/2n)/divisor===digits(eur)
}

function validItem(t:Item,refs:Reference[],rates?:Detail) {
  if (!fields(t,itemFields) || !uuid(t.id) || !version(t.version) || typeof t.type!=='string' ||
    !Object.hasOwn(kinds,t.type) || !calendar(t.operation_date) || !timestamp(t.created_at) ||
    !timestamp(t.updated_at) || (t.deleted_at!==null && !timestamp(t.deleted_at)) ||
    !['manual','text','ai','restore'].includes(t.source) || typeof t.deleted_with_parent!=='boolean' ||
    (t.description!==null && typeof t.description!=='string') ||
    (t.type==='income' || t.type==='expense' ? !uuid(t.category_id) : t.category_id!==null) ||
    (t.parent_transaction_id!==null && (!uuid(t.parent_transaction_id) || t.type!=='expense' || t.id===t.parent_transaction_id)) ||
    (t.deleted_with_parent && (!t.parent_transaction_id || !t.deleted_at))) return false

  function side(account:string|null,amount:string|null,eur:string|null,quote:string|null,rate?:string|null) {
    const noRate = rates ? rate===null : rate===undefined
    if (account===null) return amount===null && eur===null && quote===null && noRate
    const ref = refs.find(a => a.id===account)
    if (!ref || typeof amount!=='string' || !/^(0|[1-9]\d{0,15})\.\d{4}$/.test(amount) || amount==='0.0000' ||
      (eur!==null && (typeof eur!=='string' || !/^(0|[1-9]\d{0,17})\.\d{2}$/.test(eur)))) return false
    if (ref.currency==='EUR') return quote===null && noRate && eur!==null && valued(amount,'1.000000000000',eur)
    if (quote===null) return eur===null && noRate
    if (!uuid(quote) || eur===null) return false
    // Nested rows have rate IDs but the RPC exposes quote values only for the selected row.
    return !rates || (typeof rate==='string' && /^(0|[1-9]\d{0,11})\.\d{12}$/.test(rate) &&
      /[1-9]/.test(rate) && valued(amount,rate,eur))
  }
  if (!side(t.from_account_id,t.from_amount,t.from_amount_eur,t.from_fx_rate_id,rates?.fromRate) ||
      !side(t.to_account_id,t.to_amount,t.to_amount_eur,t.to_fx_rate_id,rates?.toRate)) return false
  const debit = !!t.from_account_id
  const credit = !!t.to_account_id
  const count = [t.from_amount_eur,t.to_amount_eur].filter(x => x!==null).length
  if (t.fx_status!==(count===0 ? 'missing' : count===1 && debit && credit ? 'partial' : 'complete')) return false
  if (t.type==='transfer') {
    const currency = (id:string|null) => refs.find(a => a.id===id)?.currency
    return debit && credit && t.from_account_id!==t.to_account_id &&
      (currency(t.from_account_id)!==currency(t.to_account_id) || t.from_amount===t.to_amount)
  }
  if (t.type==='expense') return debit && !credit
  if (t.type==='income' || t.type==='asset_sale') return credit && !debit
  return debit!==credit
}

export function validDetail(value:unknown,id:string):value is Detail {
  const d = value as Detail
  if (!fields(d,['guard','item','parent','fee','linked','references','events','fromRate','toRate']) ||
    !fields(d.guard,['id','version','root','rootVersion','fee','feeVersion']) ||
    !Array.isArray(d.references) || !d.references.every(validReference) ||
    typeof d.linked!=='boolean' || !Array.isArray(d.events) ||
    !d.events.every(e => fields(e,['action','at','version']) && ['create','update','delete','restore'].includes(e.action) &&
      timestamp(e.at) && version(e.version))) return false
  const { item:t,parent,fee,guard:g,references:refs } = d
  const root = parent ?? t
  if (!validItem(t,refs,d) || d.events.some(e => e.version>t.version) || t.id!==id || g.id!==id || g.version!==t.version ||
    (t.type==='asset_sale' && !d.linked) ||
    (parent!==null && (!validItem(parent,refs) || parent.type!=='transfer')) ||
    (parent?.id ?? null)!==t.parent_transaction_id || g.root!==root.id || g.rootVersion!==root.version ||
    g.fee!==(fee?.id ?? null) || g.feeVersion!==(fee?.version ?? null)) return false
  if (fee!==null && (!validItem(fee,refs) || root.type!=='transfer' || fee.parent_transaction_id!==root.id ||
    fee.operation_date!==root.operation_date || ![root.from_account_id,root.to_account_id].includes(fee.from_account_id) ||
    !!fee.deleted_at!==!!root.deleted_at || fee.deleted_with_parent!==!!root.deleted_at)) return false
  if (parent) {
    // An independently deleted fee may predate a later parent edit or replacement.
    if (t.deleted_at && !t.deleted_with_parent) {
      if (fee?.id===id) return false
    } else if (!fee || itemFields.some(key => fee[key as keyof Item]!==t[key as keyof Item])) return false
  }
  const ids = new Set([t,parent,fee].flatMap(row => row ? [row.from_account_id,row.to_account_id] : []).filter(Boolean))
  return ids.size===refs.length && refs.every(ref => ids.delete(ref.id))
}

export function validLookups(detail:Detail,accounts:Account[],categories:Category[]) {
  for (const ref of detail.references) {
    const matches = accounts.filter(a => a.id===ref.id)
    if (!Object.hasOwn(accountKinds,ref.type)) {
      if (matches.length) return false
      continue
    }
    const snapshot = matches[0]?.snapshot
    if (matches.length!==1 || snapshot?.currency_code!==ref.currency ||
      snapshot.type!==ref.type || snapshot.name!==ref.name) return false
  }
  for (const row of [detail.item,detail.fee]) {
    if (!row?.category_id) continue
    const matches = categories.filter(c => c.id===row.category_id)
    const category = matches[0]
    if (matches.length!==1 || !category || category.type!==row.type || !version(category.version) ||
      typeof category.name!=='string' || !category.name.trim()) return false
  }
  return true
}


export async function loadDetail(id:string,owner:string,signal:AbortSignal):Promise<CardData> {
  const [detail,balances,categories] = await Promise.all([
    getSupabase().rpc('read_transaction',{ payload:{ id,owner } }).abortSignal(signal),
    overview(),readCategories(false),
  ])
  if (detail.status===401 || detail.status===403 || balances==='expired' || categories==='expired')
    throw new Error('expired')
  if (detail.error || !validDetail(detail.data,id) || !validLookups(detail.data,balances.accounts,categories)) throw new Error('invalid_detail')
  return { ...detail.data,accounts:balances.accounts,categories }
}

export const messages:Record<string,string> = {
  stale_transaction:'Операция или комиссия уже изменилась. Загрузите актуальную запись.',
  stale_preview:'Остаток или курс изменился. Повторите расчёт.',
  stale_account:'Счёт изменился или в архиве. Проверьте счета.',
  stale_category:'Категория изменилась или в архиве. Проверьте категорию.',
  before_opening:'Проверьте начальный остаток. Он должен быть единственным и не позже первой операции.',
  archived_balance:'Изменение нарушит нулевой остаток архивного счёта или добавит будущее движение.',
  fee_conflict:'Проверьте перевод, дату, счёт и наличие другой комиссии.',
  linked_transaction:'Измените связанный платёж или продажу целиком.',
  future_date:'Выберите сегодняшнюю или прошедшую дату.',
  overflow:'Сумма или оценка в евро слишком велика.',
  invalid_amount:'Проверьте суммы. Для одной валюты суммы перевода должны совпадать.',
}
export const confirmations = { update:'Изменения сохранены.', delete:'Операция удалена.', restore:'Операция восстановлена.' }
