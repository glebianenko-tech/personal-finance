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
import { positiveAmount, transact, type Entry, type Receipt } from './api'

const choices = new WeakMap<object,Pick<Entry,'account'|'type'>>()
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

export default function TransactionPage() {
  const { actions } = useAuth()
  const scope = actions.sessionScope()
  const owner = actions.ownerId()
  const storage = 'pf.pending.'+owner
  const [type,setType] = useState<Kind>(choices.get(scope)?.type ?? 'expense')
  const [account,setAccount] = useState(choices.get(scope)?.account ?? '')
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
  const retry = useRef<{ key:string; entry:Entry } | null>(null)

  async function run(entry?:Entry) {
    const current = ++active.current
    const live = () => current===active.current && actions.sessionScope()===scope
    setPhase(entry ? 'saving' : 'loading')
    setMessage('')
    setReceipt(undefined)
    try {
      let key = sessionStorage.getItem(storage)
      if (entry && !key) {
        key = crypto.randomUUID()
        sessionStorage.setItem(storage,key)
        retry.current = { key,entry }
      }
      if (key) {
        const original = retry.current?.key===key ? retry.current.entry : undefined
        let result = await transact(key,owner,original)
        if (!live()) return
        let rejection = 'not_saved'
        if (original && typeof result==='string' && result!=='expired' && result!=='unknown') {
          // A rejected retry says nothing about an earlier delivery of the same key.
          if (Object.hasOwn(messages,result)) rejection=result
          retry.current=null
          result = await transact(key,owner)
          if (!live()) return
        }
        if (result==='expired') return void actions.verify()
        if (typeof result==='string') {
          setPhase('retry')
          return
        }
        if (sessionStorage.getItem(storage)!==key) throw new Error('request_changed')
        sessionStorage.removeItem(storage)
        retry.current=null
        if (result===null) {
          setMessage(messages[rejection]!)
          if (rejection==='stale_account') setAccount('')
          if (rejection==='stale_category') setCategory('')
        } else {
          choices.set(scope,{ account:result.account,type:result.type })
          setReceipt(result)
          setAccount(result.account)
          setType(result.type)
          setAmount('')
          setCategory('')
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
      setLists({ accounts,categories })
      setAccount(id => accounts.some(a => a.id===id) ? id : '')
      setCategory(id => categories.some(c => c.id===id && !c.archived_at) ? id : '')
      setPhase('ready')
    } catch {
      if (live()) setPhase('failed')
    }
  }

  useEffect(() => {
    void run()
    return () => { active.current++ }
  },[scope])

  const selected = lists?.accounts.find(a => a.id===account)
  const categories = categoryTree(lists?.categories ?? [],type,new Set()).filter(c => !c.row.archived_at)
  const savedAccount = lists?.accounts.find(a => a.id===receipt?.account)
  const iso = parseDate(date)
  const busy = phase==='saving'

  function submit(e:FormEvent) {
    e.preventDefault()
    if (phase!=='ready') return
    const value = positiveAmount(amount)
    const row = categories.find(c => c.row.id===category)?.row
    const invalid = {
      account:selected ? '' : 'Выберите счёт',
      category:row ? '' : 'Выберите категорию',
      amount:value ? '' : 'Введите сумму больше нуля, до 16 целых и двух дробных цифр',
      date:iso ? '' : 'Введите существующую дату в формате ДД.ММ.ГГГГ',
      description:Array.from(description).length>500 ? 'Не более 500 символов' : '',
    }
    setErrors(invalid)
    if (!selected || !row || !value || !iso || invalid.description) return
    void run({ owner,account,currency:selected.snapshot.currency_code,category,version:row.version,
      type,date:iso,amount:value,description:description.trim() || null })
  }

  return <section className="grid min-w-0 gap-4 wrap-anywhere">
    <h1 className="text-xl font-semibold">Внести операцию</h1>
    {receipt && <Card role="status" className="gap-1 p-4">
      <strong>Операция сохранена</strong>
      <p>{receipt.type==='income' ? 'Доход' : 'Расход'} · {money(receipt.amount,receipt.currency)} · {displayDate(receipt.date)}</p>
      {receipt.date>today() && <p>Остаток изменится в день операции.</p>}
      {receipt.eur===null ? <p>Нет курса на дату операции. Сумма сохранена без оценки в EUR.</p> :
        receipt.currency!=='EUR' && <p>На дату операции · {money(receipt.eur,'EUR')}</p>}
      {phase==='ready' && savedAccount && <p>Остаток · {savedAccount.snapshot.name} · {money(savedAccount.balance,receipt.currency)}</p>}
    </Card>}
    {message && <p role="alert">{message}</p>}
    {phase==='loading' && <p role="status">Проверяем данные…</p>}
    {(phase==='failed' || phase==='retry') && <>
      <p role="alert">{phase==='failed' ? 'Не удалось обновить счета и категории.' :
        'Сохранение не подтверждено. Проверьте подключение и доступ к хранилищу браузера.'}</p>
      <button className={primary} onClick={() => void run()}>{phase==='failed' ? 'Обновить' :
        retry.current ? 'Повторить сохранение' : 'Проверить результат'}</button>
    </>}
    {lists && (phase==='ready' || busy) && (!lists.accounts.length ?
      <p>Сначала добавьте счёт в разделе «Счета».</p> :
      <form noValidate autoComplete="off" onSubmit={submit} className="min-w-0">
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-border p-1">
            {(['expense','income'] as const).map(kind =>
              <button key={kind} type="button" aria-pressed={type===kind}
                className="min-h-target rounded-md font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                onClick={() => { if (kind!==type) { setType(kind); setCategory(''); setErrors({}) } }}>
                {kind==='income' ? 'Доход' : 'Расход'}
              </button>)}
          </div>
          <label className="min-w-0 font-medium">Счёт *
            <select id="entry-account" className={select} required value={account} onChange={e => setAccount(e.target.value)}>
              <option value="">Выберите счёт</option>
              {lists.accounts.map(a => <option key={a.id} value={a.id}>
                {a.snapshot.name} · {money(a.balance,a.snapshot.currency_code)}
                {lists.accounts.some(b => b.id!==a.id && b.snapshot.name===a.snapshot.name &&
                  b.snapshot.currency_code===a.snapshot.currency_code) && ' · '+a.id}
              </option>)}
            </select>
            {errors.account && <span role="alert" className="text-sm text-destructive">{errors.account}</span>}
          </label>
          <FormField id="entry-amount" label={'Сумма'+(selected ? ', '+selected.snapshot.currency_code : '')}
            value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00"
            required error={errors.amount || ''}/>
          <label className="min-w-0 font-medium">Категория *
            <select id="entry-category" className={select} required value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">Выберите категорию</option>
              {categories.map(c => <option key={c.row.id} value={c.row.id}>{c.path}</option>)}
            </select>
            {!categories.length ? <span>Добавьте категорию через «Ещё» → «Категории».</span> :
              errors.category && <span role="alert" className="text-sm text-destructive">{errors.category}</span>}
          </label>
          <FormField id="entry-date" label="Дата" required placeholder="ДД.ММ.ГГГГ" inputMode="numeric"
            value={date} onChange={e => setDate(formatDateInput(e.target.value))} error={errors.date || ''}/>
          {iso && iso>today() && <p>До этой даты операция не повлияет на остаток.</p>}
          <FormField id="entry-description" label="Описание" value={description}
            description="Необязательно, до 500 символов" error={errors.description || ''}
            onChange={e => setDescription(e.target.value)}/>
          <button disabled={!categories.length} className={primary}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>
        </fieldset>
      </form>)}
  </section>
}
