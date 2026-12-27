import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FormField } from '@/components/form-field'
import { Card } from '@/components/ui/card'
import { money, type Account } from '@/features/accounts/model'
import { useAuth } from '@/features/auth/AuthProvider'
import { primary } from '@/features/auth/LoginPage'
import { readCategories } from '@/features/categories/api'
import { categoryTree, type Category, type Kind } from '@/features/categories/model'
import { overview } from '@/features/fx/api'
import { displayDate, formatDateInput, parseDate, today } from '@/lib/dateTime'
import { netChange, positiveAmount, transact, type Entry, type Receipt } from './api'

const choices = new WeakMap<object,Pick<Entry,'account'|'type'> & { toAccount:string }>()
type Pending = { key:string; entry:Entry; rejection?:string }
const pending = new WeakMap<object,Pending>()
const messages:Record<string,string> = {
  stale_account:'Счёт недоступен или изменилась валюта. Выберите счёт заново.',
  stale_category:'Категория изменилась. Выберите её заново.',
  before_opening:'Дата раньше начального остатка.',
  invalid_date:'Проверьте дату операции.',
  invalid_amount:'Проверьте сумму.',
  invalid_description:'Описание должно содержать не более 500 символов.',
  overflow:'Эквивалент в EUR слишком велик. Проверьте сумму и курс.',
  not_saved:'Операция не сохранена. Можно ввести её снова.',
}
const select = 'mt-2 block min-h-target w-full min-w-0 rounded-md border border-input bg-card px-3'
type Lists = { accounts:Account[]; categories:Category[] }

function accountOptions(accounts:Account[],exclude?:string) {
  return accounts.filter(a => a.id!==exclude).map(a => <option key={a.id} value={a.id}>
    {a.snapshot.name} · {money(a.balance,a.snapshot.currency_code)}
    {accounts.some(b => b.id!==a.id && b.snapshot.name===a.snapshot.name &&
      b.snapshot.currency_code===a.snapshot.currency_code) && ' · '+a.id}
  </option>)
}

export default function TransactionPage() {
  const { actions } = useAuth()
  const scope = actions.sessionScope()
  const owner = actions.ownerId()
  const storage = 'pf.pending.'+owner
  const [type,setType] = useState<Kind|'transfer'>(choices.get(scope)?.type ?? 'expense')
  const [account,setAccount] = useState(choices.get(scope)?.account ?? '')
  const [toAccount,setToAccount] = useState(choices.get(scope)?.toAccount ?? '')
  const [toAmount,setToAmount] = useState('')
  const [withFee,setWithFee] = useState(false)
  const [feeAccount,setFeeAccount] = useState('')
  const [feeAmount,setFeeAmount] = useState('')
  const [category,setCategory] = useState('')
  const [amount,setAmount] = useState('')
  const [date,setDate] = useState(() => displayDate(today()))
  const [description,setDescription] = useState('')
  const [errors,setErrors] = useState<Record<string,string>>({})
  const [lists,setLists] = useState<Lists>()
  const [receipt,setReceipt] = useState<Receipt>()
  const [message,setMessage] = useState('')
  const [phase,setPhase] = useState<'loading'|'ready'|'saving'|'retry'|'failed'>('loading')
  const active = useRef(0)
  const inFlight = useRef(false)
  const [canRetry,setCanRetry] = useState(false)
  const [confirmation,setConfirmation] = useState<'none'|'required'|'confirmed'>('none')

  function clearFee() {
    setWithFee(false)
    setFeeAccount('')
    setFeeAmount('')
    setCategory('')
  }

  function invalidateDraft() {
    setAccount('')
    setToAccount('')
    setAmount('')
    setToAmount('')
    clearFee()
    setErrors({})
    setConfirmation('required')
  }

  // React may batch two clicks before the disabled state reaches the DOM.
  async function run(entry?:Entry) {
    if (inFlight.current) return
    inFlight.current=true
    try {
      await synchronize(entry)
    } finally {
      inFlight.current=false
    }
  }

  async function synchronize(entry?:Entry) {
    const current = ++active.current
    const live = () => current===active.current && actions.sessionScope()===scope
    setPhase(entry ? 'saving' : 'loading')
    setCanRetry(false)
    setMessage('')
    setReceipt(undefined)
    let refreshDraft = false
    try {
      let key = sessionStorage.getItem(storage)
      refreshDraft = !entry && !key
      if (entry && !key) {
        key = crypto.randomUUID()
        sessionStorage.setItem(storage,key)
        pending.set(scope,{ key,entry })
      }
      if (key) {
        const context = pending.get(scope)
        const command = context?.key===key ? context : undefined
        // Only an explicit retry of an unanswered write may resend its payload.
        const write = !!command && !command.rejection && (!!entry || canRetry)
        let result = await transact(key,owner,command?.entry,!write)
        if (!live()) return
        if (write && command && typeof result==='string' && result!=='expired' && result!=='unknown') {
          // A rejected retry says nothing about an earlier delivery of the same key.
          command.rejection=Object.hasOwn(messages,result) ? result : 'not_saved'
          if (result!=='invalid_receipt') {
            result = await transact(key,owner,command.entry,true)
            if (!live()) return
          }
        }
        if (result==='expired') return void actions.verify()
        if (typeof result==='string') {
          setCanRetry(write && !command?.rejection && result==='unknown')
          setPhase('retry')
          return
        }
        if (sessionStorage.getItem(storage)!==key) throw new Error('request_changed')
        sessionStorage.removeItem(storage)
        pending.delete(scope)
        if (result===null) {
          const rejection = command?.rejection ?? 'not_saved'
          setMessage(messages[rejection]!)
          // A new command must never inherit amounts under refreshed metadata.
          if (!command || command.entry.type==='transfer' || rejection==='stale_account') invalidateDraft()
          else if (rejection==='stale_category') {
            setCategory('')
            setConfirmation('required')
          }
        } else {
          setConfirmation('none')
          const destination = result.type==='transfer' ? result.toAccount : ''
          choices.set(scope,{ account:result.account,type:result.type,toAccount:destination })
          setToAccount(destination)
          setToAmount('')
          clearFee()
          setReceipt(result)
          setAccount(result.account)
          setType(result.type)
          setAmount('')
          setDescription('')
          setDate(displayDate(today()))
          setErrors({})
        }
      }
    } catch {
      if (live()) setPhase('retry')
      return
    }
    try {
      const [data,categories] = await Promise.all([overview(),readCategories()])
      if (!live()) return
      if (data==='expired' || categories==='expired') return void actions.verify()
      const accounts = data.accounts.filter(a => !a.snapshot.archived_at)
      // Storage can fail before any key exists. Refreshing then must not
      // relabel an unsubmitted draft if a different tab changed its accounts.
      if (lists && refreshDraft && type==='transfer' && (amount || toAmount || feeAmount)) {
        const changed = [account,toAccount].some(id => id &&
          JSON.stringify(lists.accounts.find(a => a.id===id)?.snapshot) !==
          JSON.stringify(accounts.find(a => a.id===id)?.snapshot))
        const oldCategory = lists.categories.find(c => c.id===category)
        if (changed || (oldCategory && !categories.some(c =>
          c.id===category && !c.archived_at && c.version===oldCategory.version))) invalidateDraft()
      }
      setLists({ accounts,categories })
      setAccount(id => accounts.some(a => a.id===id) ? id : '')
      setToAccount(id => accounts.some(a => a.id===id) ? id : '')
      setCategory(id => categories.some(c => c.id===id && !c.archived_at) ? id : '')
      setPhase('ready')
    } catch {
      if (live()) setPhase('failed')
    }
  }

  useEffect(() => {
    void synchronize()
    return () => { active.current++ }
  },[scope])

  const selected = lists?.accounts.find(a => a.id===account)
  const transfer = type==='transfer'
  const destination = lists?.accounts.find(a => a.id===toAccount && a.id!==account)
  const exchange = transfer && selected && destination && selected.snapshot.currency_code!==destination.snapshot.currency_code
  const charge = transfer && withFee
  const needsCategory = !transfer || charge
  const payer = [selected,destination].find(a => a?.id===feeAccount)
  const value = positiveAmount(amount)
  const credit = exchange ? positiveAmount(toAmount) : value
  const fee = charge ? positiveAmount(feeAmount) : '0'
  const categories = categoryTree(lists?.categories ?? [],transfer ? 'expense' : type,new Set()).filter(c => !c.row.archived_at)
  const savedAccount = lists?.accounts.find(a => a.id===receipt?.account)
  const iso = parseDate(date)
  const busy = phase==='saving'

  function submit(e:FormEvent) {
    e.preventDefault()
    if (phase!=='ready' || confirmation==='required') return
    const row = categories.find(c => c.row.id===category)?.row
    const invalid = {
      account:selected ? '' : 'Выберите счёт',
      destination:!transfer || destination ? '' : 'Выберите другой счёт',
      credit:!exchange || credit ? '' : 'Введите сумму зачисления с точностью до двух знаков',
      payer:!charge || payer ? '' : 'Выберите счёт комиссии',
      fee:fee ? '' : 'Введите комиссию больше нуля с точностью до двух знаков',
      category:!needsCategory || row ? '' : 'Выберите категорию',
      amount:value ? '' : 'Введите сумму больше нуля, до 16 целых и двух дробных цифр',
      date:!iso ? 'Введите существующую дату в формате ДД.ММ.ГГГГ' :
        transfer && [selected,destination].some(a => a?.opening && a.opening.date>iso) ? messages.before_opening! : '',
      description:Array.from(description).length>500 ? 'Не более 500 символов' : '',
    }
    setErrors(invalid)
    if (!selected || !value || !iso || Object.values(invalid).some(Boolean)) return
    const base = { owner,account,date:iso,amount:value,description:description.trim() || null }
    if (transfer && destination && credit) {
      void run({ ...base,type,expected:selected.snapshot,toAccount,toExpected:destination.snapshot,toAmount:credit,
        fee:charge && row && fee && payer ? { account:payer.id,amount:fee,category,version:row.version } : null })
    } else if (!transfer && row) {
      void run({ ...base,type,currency:selected.snapshot.currency_code,category,version:row.version })
    }
  }

  return <section className="grid min-w-0 gap-4 wrap-anywhere">
    <h1 className="text-xl font-semibold">Внести операцию</h1>
    {receipt && <Card role="status" className="gap-1 p-4">
      <strong>Операция сохранена</strong>
      {receipt.type==='transfer' ? <>
        <p>{savedAccount?.snapshot.name} {money(receipt.amount,receipt.currency)} → {lists?.accounts.find(a => a.id===receipt.toAccount)?.snapshot.name} {money(receipt.toAmount,receipt.toCurrency)}</p>
        <p>{displayDate(receipt.date)}</p>
        {receipt.fee && <p>Комиссия · {money(receipt.fee.amount,receipt.fee.currency)} · {lists?.accounts.find(a => a.id===receipt.fee?.account)?.snapshot.name}</p>}
        {(receipt.eur===null || receipt.toEur===null || receipt.fee?.eur===null) &&
          <p>Не все курсы доступны. Исходные суммы сохранены.</p>}
      </> : <p>{receipt.type==='income' ? 'Доход' : 'Расход'} · {money(receipt.amount,receipt.currency)} · {displayDate(receipt.date)}</p>}
      {receipt.date>today() && <p>Остаток изменится в день операции.</p>}
      {receipt.type!=='transfer' && (receipt.eur===null ? <p>Нет курса на дату операции. Сумма сохранена без оценки в EUR.</p> :
        receipt.currency!=='EUR' && <p>На дату операции · {money(receipt.eur,'EUR')}</p>)}
      {phase==='ready' && savedAccount && <p>Остаток · {savedAccount.snapshot.name} · {money(savedAccount.balance,receipt.currency)}</p>}
    </Card>}
    {message && <p role="alert">{message}</p>}
    {phase==='loading' && <p role="status">Проверяем данные…</p>}
    {(phase==='failed' || phase==='retry') && <>
      <p role="alert">{phase==='failed' ? 'Не удалось обновить счета и категории.' :
        'Сохранение не подтверждено. Проверьте подключение и доступ к хранилищу браузера.'}</p>
      <button className={primary} onClick={() => void run()}>{phase==='failed' ? 'Обновить' :
        canRetry ? 'Повторить сохранение' : 'Проверить результат'}</button>
    </>}
    {lists && (phase==='ready' || busy) && (!lists.accounts.length ?
      <p>Сначала добавьте счёт в разделе «Счета».</p> :
      <form noValidate autoComplete="off" onChange={e => {
        if (confirmation==='confirmed' && e.target!==e.currentTarget.elements.namedItem('reconfirm')) setConfirmation('required')
      }} onSubmit={submit} className="min-w-0">
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-border p-1">
            {(['expense','income','transfer'] as const).map(kind =>
              <button key={kind} type="button" aria-pressed={type===kind}
                className="min-h-target rounded-md font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                onClick={() => {
                  if (kind===type) return
                  if (confirmation==='confirmed') setConfirmation('required')
                  setType(kind)
                  clearFee()
                  setAmount('')
                  setToAmount('')
                  setErrors({})
                }}>
                {kind==='transfer' ? 'Перевод' : kind==='income' ? 'Доход' : 'Расход'}
              </button>)}
          </div>
          <label className="min-w-0 font-medium">{transfer ? 'Счёт списания' : 'Счёт'} *
            <select id="entry-account" className={select} required value={account} onChange={e => {
              setAccount(e.target.value)
              if (e.target.value===toAccount) setToAccount('')
              if (transfer) {
                setAmount('')
                setToAmount('')
                clearFee()
              }
            }}>
              <option value="">Выберите счёт</option>
              {accountOptions(lists.accounts)}
            </select>
            {errors.account && <span role="alert" className="text-sm text-destructive">{errors.account}</span>}
          </label>
          <FormField id="entry-amount" label={(transfer ? 'Сумма списания' : 'Сумма')+(selected ? ', '+selected.snapshot.currency_code : '')}
            value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00"
            required error={errors.amount || ''}/>
          {transfer && <>
            {lists.accounts.length<2 && <p>Добавьте второй счёт в разделе «Счета».</p>}
            <label className="min-w-0 font-medium">Счёт зачисления *
              <select id="entry-to" className={select} required value={toAccount} onChange={e => {
                setToAccount(e.target.value)
                setToAmount('')
                clearFee()
              }}>
                <option value="">Выберите счёт</option>
                {accountOptions(lists.accounts,account)}
              </select>
              {errors.destination && <span role="alert" className="text-sm text-destructive">{errors.destination}</span>}
            </label>
            {exchange && <FormField id="entry-credit" label={'Сумма зачисления, '+destination.snapshot.currency_code}
              value={toAmount} required inputMode="decimal" placeholder="0,00" error={errors.credit || ''}
              onChange={e => setToAmount(e.target.value)}/>}
            <label className="flex min-h-target items-center gap-3">
              <input type="checkbox" checked={withFee} onChange={e => e.target.checked ? setWithFee(true) : clearFee()}/>
              Учесть комиссию
            </label>
            {charge && <>
              <p>Укажите суммы перевода без комиссии. Комиссия спишется отдельно.</p>
              <label className="min-w-0 font-medium">Счёт комиссии *
                <select id="entry-payer" required className={select} value={feeAccount}
                  onChange={e => { setFeeAccount(e.target.value); setFeeAmount('') }}>
                  <option value="">Выберите счёт</option>
                  {selected && <option value={account}>Списание · {selected.snapshot.name} · {selected.snapshot.currency_code}</option>}
                  {destination && <option value={toAccount}>Зачисление · {destination.snapshot.name} · {destination.snapshot.currency_code}</option>}
                </select>
                {errors.payer && <span role="alert" className="text-sm text-destructive">{errors.payer}</span>}
              </label>
              <FormField id="entry-fee" label={'Комиссия'+(payer ? ', '+payer.snapshot.currency_code : '')}
                value={feeAmount} required inputMode="decimal" placeholder="0,00" error={errors.fee || ''}
                onChange={e => setFeeAmount(e.target.value)}/>
            </>}
            {selected && destination && value && credit && fee && (!charge || payer) && <Card className="gap-1 p-4">
              <strong>Изменение остатков</strong>
              <p>{selected.snapshot.name} · {money(netChange(value,feeAccount===account ? fee : '0',true),selected.snapshot.currency_code)}</p>
              <p>{destination.snapshot.name} · {money(netChange(credit,feeAccount===toAccount ? fee : '0',false),destination.snapshot.currency_code)}</p>
            </Card>}
          </>}
          {needsCategory && <label className="min-w-0 font-medium">{charge ? 'Категория комиссии' : 'Категория'} *
            <select id="entry-category" className={select} required value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">Выберите категорию</option>
              {categories.map(c => <option key={c.row.id} value={c.row.id}>{c.path}</option>)}
            </select>
            {!categories.length ? <span>Добавьте категорию через «Ещё» → «Категории».</span> :
              errors.category && <span role="alert" className="text-sm text-destructive">{errors.category}</span>}
          </label>}
          <FormField id="entry-date" label="Дата" required placeholder="ДД.ММ.ГГГГ" inputMode="numeric"
            value={date} onChange={e => setDate(formatDateInput(e.target.value))} error={errors.date || ''}/>
          {iso && iso>today() && <p>До этой даты операция не повлияет на остаток.</p>}
          <FormField id="entry-description" label="Описание" value={description}
            description="Необязательно, до 500 символов" error={errors.description || ''}
            onChange={e => setDescription(e.target.value)}/>
          {confirmation!=='none' && <label className="flex min-h-target items-center gap-3">
            <input name="reconfirm" type="checkbox" checked={confirmation==='confirmed'}
              onChange={e => setConfirmation(e.target.checked ? 'confirmed' : 'required')}/>
            Данные проверены. Подтверждаю новую операцию
          </label>}
          <button disabled={confirmation==='required' || (needsCategory && !categories.length) || (transfer && lists.accounts.length<2)} className={primary}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>
        </fieldset>
      </form>)}
  </section>
}
