import { useState } from 'react'
import { decimal, money } from '@/features/accounts/model'
import { primary } from '@/features/auth/LoginPage'
import { categoryTree, type Kind } from '@/features/categories/model'
import { positiveAmount, type Changes, type Preview, type ZeroCorrection } from '@/features/transactions/api'
import { displayDate, formatDateInput, parseDate } from '@/lib/dateTime'
import type { CardData } from './detail'

const field = 'block w-full min-w-0 min-h-target rounded-md border border-input bg-card px-2'
const native = (value:string|null) => value?.replace(/(\.\d{2})00$/,'$1').replace('.',',') ?? ''

type Props = {
  data:CardData; disabled:boolean; preview:Preview|undefined; clear:()=>void
  calculate:(date:string,actual:string)=>void; save:(changes:Changes)=>void; remove:(zero?:ZeroCorrection)=>void
}

export function TransactionEdit({data,disabled,preview,clear,calculate,save,remove}:Props) {
  const { item:t,accounts,categories,parent } = data
  const transfer = t.type==='transfer'
  const fee = transfer ? data.fee : null
  const opening = t.type==='opening'
  const adjustment = t.type==='adjustment'
  const [date,setDate] = useState(displayDate(t.operation_date))
  const [amount,setAmount] = useState(adjustment ? '' :
    (opening && t.from_amount ? '-' : '')+native(t.from_amount ?? t.to_amount))
  const [toAmount,setToAmount] = useState(native(t.to_amount))
  const [account,setAccount] = useState(t.from_account_id ?? t.to_account_id ?? '')
  const [to,setTo] = useState(t.to_account_id ?? '')
  const [category,setCategory] = useState(t.category_id ?? '')
  const [description,setDescription] = useState(t.description ?? '')
  const [payer,setPayer] = useState(fee?.from_account_id ?? '')
  const [cost,setCost] = useState(native(fee?.from_amount ?? null))
  const [feeCategory,setFeeCategory] = useState(fee?.category_id ?? '')
  const active = accounts.filter(a => !a.snapshot.archived_at)
  const src = active.find(a => a.id===account)
  const dst = active.find(a => a.id===to)
  const iso = parseDate(date)
  const value = opening || adjustment ? decimal(amount) : positiveAmount(amount)
  const zero = opening && value && !/[1-9]/.test(value) || adjustment && preview?.difference==='0.00'
  const accountOptions = (ids?:string[]) => <>
    <option value="">Выберите счёт</option>
    {active.filter(a => !ids || ids.includes(a.id)).map(a => <option key={a.id} value={a.id}>
      {[a.snapshot.name,a.snapshot.institution,money(a.balance,a.snapshot.currency_code)].filter(Boolean).join(' · ')}
    </option>)}
  </>
  const categoryOptions = (kind:Kind) => <>
    <option value="">Выберите категорию</option>
    {categoryTree(categories,kind,new Set()).filter(c => !c.row.archived_at).map(c =>
      <option key={c.row.id} value={c.row.id}>{c.path}</option>)}
  </>
  function changes():Changes|null {
    if (!src || !iso || !value || zero) return null
    const base = { account,expected:src.snapshot,date:iso,description:description.trim() || null }
    if (adjustment) return preview ? { ...base,actual:value,preview } : null
    if (opening) return { ...base,amount:value }
    if (!transfer) {
      const cat = categories.find(c => c.id===category && !c.archived_at && c.type===t.type)
      return cat ? { ...base,amount:value,category,version:cat.version } : null
    }
    const incoming = positiveAmount(toAmount)
    if (!dst || account===to || !incoming) return null
    const cat = categories.find(c => c.id===feeCategory && !c.archived_at && c.type==='expense')
    const charge = positiveAmount(cost)
    const nextFee = cat && charge && [account,to].includes(payer) ?
      { account:payer,amount:charge,category:cat.id,version:cat.version } : null
    if ((fee || cost || feeCategory || payer) && !nextFee) return null
    return { ...base,amount:value,toAccount:to,toExpected:dst.snapshot,toAmount:incoming,fee:nextFee }
  }
  const next = changes()
  return <fieldset disabled={disabled} onChange={clear} className="grid min-w-0 gap-3">
    <label>Дата операции<input className={field} disabled={!!parent} inputMode="numeric"
      value={date} onChange={e => setDate(formatDateInput(e.target.value))}/></label>
    <label>{transfer ? 'Счёт списания' : 'Счёт'}
      <select className={field} disabled={opening || adjustment} value={account} onChange={e => setAccount(e.target.value)}>
        {accountOptions(parent ? [parent.from_account_id!,parent.to_account_id!] : undefined)}
      </select>
    </label>
    <label>{adjustment ? 'Фактический остаток' : opening ? 'Начальный остаток со знаком' : transfer ? 'Сумма списания' : 'Сумма'}
      <input className={field} inputMode={opening || adjustment ? 'text' : 'decimal'} value={amount} onChange={e => setAmount(e.target.value)}/>
    </label>
    {(t.type==='expense' || t.type==='income') && <label>Категория
      <select className={field} value={category} onChange={e => setCategory(e.target.value)}>{categoryOptions(t.type)}</select>
    </label>}
    {transfer && <>
      <label>Счёт зачисления<select className={field} value={to} onChange={e => setTo(e.target.value)}>{accountOptions()}</select></label>
      <label>Сумма зачисления<input className={field} inputMode="decimal" value={toAmount} onChange={e => setToAmount(e.target.value)}/></label>
      <label>Комиссия{!fee && ' (необязательно)'}<input className={field} inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)}/></label>
      {(fee || cost || payer || feeCategory) && <>
        <label>Счёт комиссии<select className={field} value={payer} onChange={e => setPayer(e.target.value)}>{accountOptions([account,to])}</select></label>
        <label>Категория комиссии<select className={field} value={feeCategory} onChange={e => setFeeCategory(e.target.value)}>{categoryOptions('expense')}</select></label>
      </>}
      {fee && <p>Удалить комиссию можно отдельно в её карточке.</p>}
    </>}
    <label>Описание<input className={field} maxLength={500} value={description} onChange={e => setDescription(e.target.value)}/></label>
    {adjustment && src && <>
      <p>Расчёт исключает эту корректировку. Изменятся и последующие остатки.</p>
      {preview && <p role="status">Без корректировки · {money(preview.balance,src.snapshot.currency_code)}<br/>
        Разница · {money(preview.difference,src.snapshot.currency_code)} · {preview.eur===null ? 'нет курса' : money(preview.eur,'EUR')}</p>}
      {!preview && <button className={primary} disabled={!iso || !value} onClick={() => iso && value && calculate(iso,value)}>Рассчитать разницу</button>}
    </>}
    {zero ? <>
      <p>Сумма равна нулю. Чтобы убрать операцию, подтвердите удаление.</p>
      <button className={primary} onClick={() => remove(adjustment && preview && iso && src && value ?
        { account,expected:src.snapshot,date:iso,actual:value,preview } : undefined)}>Перейти к удалению</button>
    </> : (!adjustment || preview) && <button className={primary} disabled={!next} onClick={() => next && save(next)}>Сохранить изменения</button>}
  </fieldset>
}
