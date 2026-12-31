import { blocked,guarded } from '@/features/transactions/recovery'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, Landmark, Plus, Wallet } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { displayDate, displayTimestamp } from '@/lib/dateTime'
import { useAuth } from '@/features/auth/AuthProvider'
import { primary } from '@/features/auth/LoginPage'
import { hasPending } from '@/features/transactions/pending'
import { ReconciliationForm } from './ReconciliationForm'
import { AccountForm } from './AccountForm'
import { pending, writeAccount, type Command, type Pending } from './api'
import { overview, pendingFx, type Overview, type Valued } from '@/features/fx/api'
import { Attribution, quotation, RatesPanel, Summary } from '@/features/fx/RatesPanel'
import { kinds, money, type Account } from './model'

const outline = 'min-h-target rounded-md border border-input px-3 font-medium text-primary'
const loadError = 'Не удалось загрузить счета. Проверьте подключение.'
const messages: Record<string,string> = {
  overflow:'Эквивалент в EUR слишком велик. Проверьте сумму и курс.',
  stale_account:'Счёт изменён в другой вкладке или на другом устройстве.',
  account_history:'У счёта есть история. Изменить валюту или тип нельзя.',
  nonzero_balance:'Для архива нужен нулевой остаток.',
  future_movements:'У счёта есть будущие операции.',
  payload_conflict:'Данные повтора отличаются от исходного запроса.',
  unavailable:'Счёт недоступен.',
  invalid_date:'Проверьте дату начального остатка.',
  future_date:'Дата остатка ещё не наступила в Никосии.',
  invalid_amount:'Проверьте сумму начального остатка.',
}

function Balance({ item }: { item: Account }) {
  return <span className={'font-semibold tabular-nums ' + (item.balance.startsWith('-') ? 'text-expense' : '')}>
    {money(item.balance,item.snapshot.currency_code)}
  </span>
}

function AccountList({ items, archived, open, add }: {
  items:Valued[]; archived:boolean; open:(id:string) => void; add:() => void
}) {
  const groups = new Map<string,Valued[]>()
  for (const item of items) {
    if (Boolean(item.snapshot.archived_at) !== archived) continue
    const name = item.snapshot.institution || kinds[item.snapshot.type]
    if (!groups.has(name)) groups.set(name,[])
    groups.get(name)!.push(item)
  }
  if (!groups.size) return <Card className="items-center gap-3 px-5 py-10 text-center">
    <Wallet size={40} className="text-primary" aria-hidden="true" />
    <h2 className="text-xl font-semibold">{archived ? 'Архив пуст' : 'Добавьте первый счёт'}</h2>
    {!archived && <>
      <p className="max-w-sm">Укажите остаток на банковском счёте, в кошельке или наличными.</p>
      <button className={primary + ' mt-2'} onClick={add}>Добавить счёт</button>
    </>}
  </Card>
  return <>
    {[...groups].map(([group,rows]) => <section key={group} className="grid gap-2">
      <h2 className="flex items-center gap-2 font-semibold"><Landmark size={18} aria-hidden="true" />{group}</h2>
      <Card className="gap-0 divide-y divide-border p-0">
        {rows.map(item => <button key={item.id} onClick={() => open(item.id)}
          className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-2 p-4 text-left first:rounded-t-card last:rounded-b-card hover:bg-background">
          <span className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span>{item.snapshot.name}</span><span className="grid justify-items-end"><Balance item={item} />
              {item.snapshot.currency_code !== 'EUR' && <span className="text-sm">{item.eur === null ?
                'Нет курса' : '≈ '+money(item.eur,'EUR')}</span>}
            </span>
          </span>
          <ChevronRight className="text-primary" size={18} aria-hidden="true" />
        </button>)}
      </Card>
    </section>)}
    {!archived && <button className={primary + ' flex items-center justify-center gap-2'} onClick={add}>
      <Plus size={18} aria-hidden="true" />Добавить счёт
    </button>}
  </>
}

function Details({ account, data, edit, archive, reconcile, busy }: {
  account: Valued; data:Overview; edit:()=>void; archive:()=>void; reconcile:()=>void; busy:boolean
}) {
  const [confirm,setConfirm] = useState(false)
  const { snapshot:s,opening } = account
  const reason = account.future ? messages.future_movements : account.balance !== '0.00' ? messages.nonzero_balance : ''
  return <>
    <Card>
      <div>
        <p>{s.institution && s.institution + ' · '}{kinds[s.type]} · {s.currency_code}</p>
        <p className="amount mt-2"><Balance item={account} /></p>
        {s.currency_code !== 'EUR' && <div className="text-sm">
          {account.eur !== null && <p>Сейчас ≈ {money(account.eur,'EUR')}</p>}
          {data.rates[s.currency_code].quote ? <p>1 {s.currency_code} = {quotation(data.rates[s.currency_code].quote!)}
            {data.rates[s.currency_code].stale && ' · Курс устарел'}</p> : 'Нет курса для пересчёта в EUR'}
        </div>}
      </div>
      {s.description && <p>{s.description}</p>}
      <div className="border-t border-border pt-3">
        <h2 className="font-semibold">Начальный остаток</h2>
        {opening ? <>
          <p>{displayDate(opening.date)} · {opening.amount.startsWith('-') ? 'Списание' : 'Зачисление'}</p>
          <p>{money(opening.amount,s.currency_code)}</p>
          {s.currency_code !== 'EUR' && <p className="text-sm">{opening.eur === null ?
            'Историческая оценка отсутствует' : 'Зафиксировано · '+money(opening.eur,'EUR')}
            {account.historical && <><br />1 {s.currency_code} = {quotation(account.historical)}</>}</p>}
        </> : <p>Начальной операции нет</p>}
      </div>
    </Card>
    {s.archived_at ? <div>
      <p>В архиве · Только просмотр</p>
      <p className="text-sm">Дата архивации — {displayTimestamp(s.archived_at)}</p>
    </div> : confirm ?
      <Card>
        <h2 className="font-semibold">Перенести счёт в архив?</h2>
        <p>История сохранится. Новые операции будут недоступны.</p>
        <button className={primary} disabled={busy} onClick={archive}>Подтвердить архивирование</button>
        <button className={outline} disabled={busy} onClick={() => setConfirm(false)}>Отмена</button>
      </Card> : <>
        <button className={primary} onClick={reconcile}>Сверить остаток</button>
        <button className={outline} onClick={edit}>Редактировать</button>
        <button className={outline + ' disabled:opacity-60'} disabled={!!reason}
          onClick={() => setConfirm(true)}>Архивировать</button>
        {reason && <p className="text-sm">{reason}</p>}
      </>}
  </>
}

export default function AccountsPage() {
  const { actions } = useAuth()
  const scope = actions.sessionScope()
  const [reconciling,setReconciling] = useState(() => hasPending(actions.ownerId()))
  const [retry,setRetry] = useState(() => pending.get(scope))
  const [data,setData] = useState<Overview>()
  const items = data?.accounts
  const [rates,setRates] = useState(() => pendingFx.has(scope))
  const [id,setId] = useState('')
  const [archived,setArchived] = useState(false)
  const [form,setForm] = useState(false)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [reload,setReload] = useState(0)
  const active = useRef(false)
  const account = id ? items?.[0] : undefined
  const expire = () => actions.leave('Сессия истекла. Войдите снова.')

  useEffect(() => {
    if (reconciling) return
    active.current = true
    let cancelled = false
    async function load() {
      try {
        const rows = await overview(id)
        if (cancelled) return
        if (rows === 'expired') return void expire()
        if (id && rows.accounts[0]?.id !== id) throw new Error('missing')
        setData(rows)
        setError(previous => previous === loadError ? '' : previous)
      } catch {
        if (!cancelled) setError(loadError)
      }
    }
    void load()
    return () => { cancelled = true; active.current = false }
  }, [id,reload,reconciling])

  useEffect(() => {
    if (reconciling || form || busy || retry) return
    const refresh = () => {
      if (document.visibilityState === 'visible') setReload(n => n+1)
    }
    const timer = setInterval(refresh, 5*60*1000)
    document.addEventListener('visibilitychange',refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange',refresh)
    }
  },[form,busy,retry,reconciling])

  function open(next = '') {
    setData(undefined)
    setForm(false)
    setError('')
    setId(next)
    setReload(n => n+1)
  }

  async function send(request: Pending) {
    if (busy) return
    pending.set(scope,request)
    setBusy(true)
    setError('')
    const live=()=>active.current && actions.sessionScope()===scope && pending.get(scope)===request
    const result = await guarded(scope,actions.ownerId(),live,'account',request.key,retry===request,
      ()=>writeAccount(request)).catch(()=>'blocked' as const)
    if (!live()) return
    if (result==='blocked') {
      pending.delete(scope)
      setBusy(false)
      setRetry(undefined)
      setError(blocked)
      return
    }
    setBusy(false)
    if (result === 'unknown') return setRetry(request)
    pending.delete(scope)
    setRetry(undefined)
    if (result === 'expired') return void expire()
    if (typeof result === 'string') return setError(messages[result] ?? 'Не удалось сохранить счёт. Проверьте поля.')
    setArchived(request.action === 'archive_account')
    open(request.action === 'archive_account' ? '' : result.id)
  }
  function save(command: Command) {
    if (!pending.has(scope)) void send({ ...command,key:crypto.randomUUID() })
  }

  if (reconciling) return <ReconciliationForm account={account} close={() => {
    setReconciling(false)
    open(id)
  }}/>

  if (retry) return <section className="grid content-start gap-4">
    <h1 className="text-heading font-semibold">Сохранение не подтверждено</h1>
    <p>Проверьте подключение и повторите тот же запрос. Повтор не создаст дубликат.</p>
    <button className={primary} disabled={busy} onClick={() => void send(retry)}>Повторить сохранение</button>
  </section>

  return <section className="grid min-w-0 content-start gap-4 wrap-anywhere">
    {(form || id) && <button className="flex min-h-target items-center gap-2 justify-self-start font-medium text-primary"
      disabled={busy} onClick={() => open(form ? id : '')}>
      <ArrowLeft size={18} aria-hidden="true" />{form ? 'Отмена' : 'К списку'}
    </button>}
    <h1 className="text-heading font-semibold">{form ? (account ? 'Редактировать счёт' : 'Новый счёт') :
      id ? account?.snapshot.name : rates ? 'Курсы валют' : 'Счета'}</h1>
    {!form && !id && !rates && <div className="grid grid-cols-2 rounded-xl border border-border bg-card p-1">
      {['Активные','Архив'].map((label,i) => <button key={label} aria-pressed={archived === !!i}
        className="min-h-target rounded-lg font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground"
        onClick={() => setArchived(!!i)}>{label}</button>)}
    </div>}
    {error && <>
      <p role="alert" className="text-destructive">{error}</p>
      <button className={outline} onClick={() => open(id)}>{items ? 'Обновить данные' : 'Повторить загрузку'}</button>
    </>}
    {!data || !items ? !error && <p role="status">Загружаем счета…</p> :
      rates ? <RatesPanel data={data} reload={() => setReload(n => n+1)} back={() => { setRates(false); open() }} /> :
      form ? <Card><AccountForm account={account} busy={busy} onSave={save} /></Card> :
      account ? <Details reconcile={() => setReconciling(true)} account={account} data={data} busy={busy} edit={() => setForm(true)}
        archive={() => save({ action:'archive_account',payload:{ id,expected:account.snapshot } })} /> :
      <>
        {!archived && <Summary data={data} show={() => setRates(true)} />}
        <AccountList items={items} archived={archived} open={open} add={() => setForm(true)} />
      </>}
    {data && !form && <Attribution />}
  </section>
}
