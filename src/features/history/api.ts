import { getSupabase } from '@/lib/supabase/client'
import { money } from '@/features/accounts/model'
import { displayDate, parseDate } from '@/lib/dateTime'

export const kinds = {
  income:'Доход', expense:'Расход', transfer:'Перевод', adjustment:'Корректировка',
  opening:'Начальный остаток', asset_sale:'Продажа имущества',
}
export const defaults = { search_text:'', start_date:'', end_date:'', account_filter:'',
  category_filter:'', kind:'', deletion:'active' }
export type Filters = typeof defaults
type Side = { name:string; currency:string; amount:string; eur:string|null }
export type Row = {
  id:string; date:string; time:string; type:keyof typeof kinds; description:string|null
  deleted:boolean; category:string|null; parent:string|null; incoming:Side|null; outgoing:Side|null
}
export type Page = { rows:Row[]; more:boolean }
export type Option = { id:string; label:string }

export function sideLabel(side:Side,sign:'+'|'−') {
  const amount = side.amount.replace(/(\.\d{2})00$/,'$1')
  const eur = side.eur===null ? 'нет курса' : side.currency==='EUR' ? '' :
    (side.eur==='0.00' ? '' : sign)+money(side.eur,'EUR')
  return side.name+' · '+sign+money(amount,side.currency)+(eur ? ' · '+eur : '')
}

function check(status:number,error:{code?:string}|null) {
  if (status===401 || status===403 || error?.code==='42501') throw new Error('expired')
  if (error) throw new Error('failed')
}

export function fields(value:unknown,keys:string[]):value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(key => Object.hasOwn(value,key))
}

export function uuid(value:unknown) {
  return typeof value==='string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
}

export function calendar(value:unknown) {
  return typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && parseDate(displayDate(value))===value
}

function validSide(side:unknown):side is Side {
  return fields(side,['name','currency','amount','eur']) &&
    typeof side.name==='string' && side.name.trim()!=='' &&
    typeof side.currency==='string' && /^[A-Z]{3}$/.test(side.currency) &&
    typeof side.amount==='string' && /^(0|[1-9]\d{0,15})\.\d{4}$/.test(side.amount) && side.amount!=='0.0000' &&
    (side.eur===null || (typeof side.eur==='string' && /^(0|[1-9]\d{0,17})\.\d{2}$/.test(side.eur))) &&
    (side.currency!=='EUR' || side.amount===side.eur+'00')
}

function validRow(row:unknown):row is Row {
  if (!fields(row,['id','date','time','type','description','deleted','parent','category','incoming','outgoing'])) return false
  const { id,date,time,type,description,deleted,parent,category,incoming,outgoing } = row
  if (!uuid(id) || !calendar(date) || typeof time!=='string' || !calendar(time.slice(0,10)) ||
    !/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/.test(time) ||
    typeof deleted!=='boolean' || (description!==null && typeof description!=='string') ||
    (parent!==null && (!uuid(parent) || parent===id || type!=='expense')) ||
    (incoming!==null && !validSide(incoming)) || (outgoing!==null && !validSide(outgoing))) return false
  if (type==='income' || type==='expense') {
    if (typeof category!=='string' || !category.trim()) return false
  } else if (category!==null) return false
  switch (type) {
    case 'transfer': return !!incoming && !!outgoing
    case 'expense': return !!outgoing && !incoming
    case 'income': case 'asset_sale': return !!incoming && !outgoing
    case 'opening': case 'adjustment': return !!incoming !== !!outgoing
    default: return false
  }
}

export function validatePage(data:unknown,previous:Row[]):Page {
  if (!fields(data,['rows','more']) || !Array.isArray(data.rows) || typeof data.more!=='boolean' ||
      data.rows.length>50 || (data.more && data.rows.length!==50)) throw new Error('invalid_history')
  const seen = new Set(previous.map(row => row.id))
  const rows:Row[] = []
  let last = previous.at(-1)
  for (const row of data.rows) {
    // Fixed-width UTC and UUID strings preserve PostgreSQL order down to the microsecond.
    if (!validRow(row) || seen.has(row.id) ||
      (last && row.date+row.time+row.id >= last.date+last.time+last.id)) throw new Error('invalid_history')
    seen.add(row.id)
    rows.push(row)
    last=row
  }
  return { rows,more:data.more }
}

export async function readPage(filters:Filters,previous:Row[],signal:AbortSignal) {
  const after = previous.at(-1)
  const { data,error,status } = await getSupabase().rpc('read_history',{
    ...Object.fromEntries(Object.entries(filters).filter(([,value]) => value!=='')),
    ...(after && { cursor_date:after.date,cursor_time:after.time,cursor_id:after.id }),
  }).abortSignal(signal)
  check(status,error)
  return validatePage(data,previous)
}

export type List = { rows:Option[]; more:boolean }
export async function options(table:'accounts'|'categories',owner:string,signal:AbortSignal,previous:Option[]) {
  const client = getSupabase()
  let query = table==='accounts' ?
    client.from('accounts').select('id,name,institution,currency_code,archived_at') :
    client.from('categories').select('id,name,type,archived_at')
  const last = previous.at(-1)
  if (last) query=query.gt('id',last.id)
  const { data,error,status } = await query.eq('user_id',owner).order('id').limit(501).abortSignal(signal)
  check(status,error)
  if (!data) throw new Error('failed')
  const rows = previous.concat(data.slice(0,500).map(item => {
    const detail = 'type' in item ? (item.type==='income' ? 'Доход' : 'Расход') :
      [item.institution,item.currency_code].filter(Boolean).join(' · ')
    return { id:item.id,label:item.name+' · '+detail+(item.archived_at ? ' (архив)' : '') }
  }))
  return { rows,more:data.length>500 }
}

export function sortedOptions(rows:Option[]) {
  const result = rows.map(item => ({ ...item }))
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const {label} of result) {
    if (seen.has(label)) duplicates.add(label)
    seen.add(label)
  }
  for (const item of result) if (duplicates.has(item.label)) item.label+=' · '+item.id
  return result.sort((a,b) => a.label.localeCompare(b.label,'ru'))
}
