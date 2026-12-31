import { useEffect, useRef, useState } from 'react'
import { FormField } from '@/components/form-field'
import { Card } from '@/components/ui/card'
import { useAuth } from '@/features/auth/AuthProvider'
import { primary } from '@/features/auth/LoginPage'
import { AdjustmentStatus } from '@/features/transactions/AdjustmentStatus'
import { previewReconciliation, type Adjustment, type AdjustmentReceipt } from '@/features/transactions/api'
import { synchronizeRequest } from '@/features/transactions/pending'
import { displayDate, formatDateInput, parseDate, today } from '@/lib/dateTime'
import { decimal, money, type Account } from './model'

const errors:Record<string,string> = {
  stale_account:'Счёт изменился. Вернитесь к карточке и проверьте данные.',
  stale_preview:'Остаток или данные сверки изменились. Проверьте новый расчёт и подтвердите ещё раз.',
  before_opening:'Дата раньше начального остатка.',
  future_date:'Выберите сегодняшнюю или прошедшую дату.',
  invalid_difference:'Разница слишком велика или содержит больше двух дробных знаков.',
  overflow:'Эквивалент в EUR слишком велик.',
}

export function ReconciliationForm({ account,close }:{ account:Account|undefined; close:()=>void }) {
  const { actions } = useAuth()
  const scope = actions.sessionScope()
  const owner = actions.ownerId()
  const currency = account?.snapshot.currency_code
  const [date,setDate] = useState(() => displayDate(today()))
  const [actual,setActual] = useState('')
  const [draft,setDraft] = useState<Adjustment>()
  const [receipt,setReceipt] = useState<AdjustmentReceipt>()
  const [message,setMessage] = useState('')
  const [phase,setPhase] = useState<'ready'|'busy'|'retry'|'lookup'|'done'>(account ? 'ready' : 'busy')
  const generation = useRef(0)
  const sending = useRef(false)
  const iso = parseDate(date)
  const amount = decimal(actual)
  const busy = phase==='busy'
  const historical = iso && iso<(draft?.preview.today ?? today())

  async function calculate(stale=false) {
    if (!account || !iso || !amount) return
    const id = ++generation.current
    const input = { owner,type:'adjustment' as const,account:account.id,expected:account.snapshot,date:iso,actual:amount }
    setDraft(undefined)
    setPhase('busy')
    const result = await previewReconciliation(input).catch(() => 'unknown')
    if (generation.current!==id || actions.sessionScope()!==scope) return
    if (result==='expired') return void actions.verify()
    setPhase('ready')
    if (typeof result==='string') {
      setMessage(Object.hasOwn(errors,result) ? errors[result]! : 'Не удалось рассчитать разницу. Проверьте подключение.')
      return
    }
    setMessage(stale ? errors.stale_preview! : '')
    setDraft({ ...input,preview:result })
  }

  async function submit(entry?:Adjustment) {
    if (sending.current) return
    sending.current=true
    const id = ++generation.current
    const live = () => generation.current===id && actions.sessionScope()===scope
    setPhase('busy')
    setMessage('')
    try {
      const result = await synchronizeRequest(scope,owner,live,entry,phase==='retry')
      if (!live() || result.state==='cancelled') return
      if (result.state==='expired') return void actions.verify()
      if (result.state==='retry') return setPhase(result.canRetry ? 'retry' : 'lookup')
      setDraft(undefined)
      if (result.state==='resolved') {
        setMessage(result.status==='not_saved' ? 'Запрос не был сохранён.' : 'Запрос подтверждён. Обновите соответствующий раздел.')
        setPhase('done')
      } else if (result.state==='confirmed') {
        if (result.receipt.type==='adjustment') setReceipt(result.receipt)
        else setMessage('Операция сохранена. Обновите список счетов.')
        setPhase('done')
      } else if (result.state==='rejected' && account) {
        if (result.reason==='stale_preview') return await calculate(true)
        setMessage(Object.hasOwn(errors,result.reason) ? errors[result.reason]! : 'Операция не сохранена. Проверьте данные.')
        setPhase(result.reason==='stale_account' ? 'done' : 'ready')
      } else {
        setMessage(result.state==='empty' ? 'Ключ запроса недоступен. Проверьте остаток перед новой операцией.' :
          'Операция не сохранена. Проверьте остаток перед новой операцией.')
        setPhase('done')
      }
    } catch {
      if (live()) setPhase('lookup')
    } finally {
      sending.current=false
    }
  }

  useEffect(() => {
    // Skip a discarded StrictMode mount before starting a resolving RPC.
    const id = generation.current
    if (!account) queueMicrotask(() => {
      if (generation.current===id) void submit()
    })
    return () => { generation.current++ }
  },[scope])

  return <Card className="gap-4 wrap-anywhere">
    <h2 className="text-xl font-semibold">{account ? 'Сверка · '+account.snapshot.name : 'Проверка операции'}</h2>
    {message && <p role="alert">{message}</p>}
    {receipt && <AdjustmentStatus receipt={receipt}/>}
    {busy && <p role="status">Проверяем данные…</p>}
    {phase==='retry' || phase==='lookup' ? <>
      <p role="alert">Сохранение не подтверждено. Проверьте подключение и доступ к хранилищу браузера.</p>
      <button className={primary} onClick={() => void submit()}>
        {phase==='retry' ? 'Повторить сохранение' : 'Проверить результат'}
      </button>
    </> : <>
      {account && currency && phase!=='done' && <fieldset disabled={busy} className="grid min-w-0 gap-4"
        onChange={() => { setDraft(undefined); setMessage('') }}>
        <FormField id="reconcile-date" label="Дата сверки" required value={date} inputMode="numeric"
          placeholder="ДД.ММ.ГГГГ" onChange={e => setDate(formatDateInput(e.target.value))}
          error={!iso ? 'Введите дату в формате ДД.ММ.ГГГГ' : iso>today() ? errors.future_date! :
            account.opening && iso<account.opening.date ? errors.before_opening! : ''}/>
        {historical && <p>Сверка за прошлую дату изменит остаток на конец этого дня и все последующие остатки, включая сегодняшний. Позднейшие операции сохранятся.</p>}
        <FormField id="reconcile-actual" label={'Фактический остаток, '+currency} required value={actual}
          placeholder="0,00" onChange={e => setActual(e.target.value)}
          error={actual && !amount ? 'До 16 целых и двух дробных цифр. Можно указать минус.' : ''}/>
        <p>Не считается доходом или расходом.</p>
        {!draft ? <button className={primary} disabled={!amount || !iso || iso>today() || !!(account.opening && iso<account.opening.date)}
          onClick={() => void calculate()}>Рассчитать разницу</button> : <>
          <div role="status" className="grid gap-1 tabular-nums">
            <p>Расчётный остаток · {money(draft.preview.balance,currency)}</p>
            <p>Фактический остаток · {money(draft.actual,currency)}</p>
            <strong>Разница · {money(draft.preview.difference,currency)}</strong>
            {draft.preview.eur===null ? <p>Нет курса на дату сверки. Сумма сохранится без оценки в EUR.</p> :
              currency!=='EUR' && draft.preview.difference!=='0.00' && <p>Сумма корректировки в EUR · {money(draft.preview.eur,'EUR')}</p>}
          </div>
          {draft.preview.difference==='0.00' ? <p>Остатки совпадают. Операция не нужна.</p> :
            <button className={primary} onClick={() => void submit(draft)}>Подтвердить корректировку</button>}
        </>}
      </fieldset>}
      {!busy && <button className="min-h-target font-medium text-primary" onClick={close}>
        {phase==='done' ? account ? 'К счёту' : 'К списку' : 'Отмена'}
      </button>}
    </>}
  </Card>
}
