import { blocked,guarded } from '@/features/transactions/recovery'
import { useEffect, useRef, useState } from 'react'
import { Card } from '@/components/ui/card'
import { FormField } from '@/components/form-field'
import { money } from '@/features/accounts/model'
import { useAuth } from '@/features/auth/AuthProvider'
import { primary } from '@/features/auth/LoginPage'
import { displayDate, displayTimestamp, formatDateInput, parseDate, today } from '@/lib/dateTime'
import { missing, pendingFx, rateInput, saveFx, type Foreign, type FxRequest, type Overview, type Quote, type Side } from './api'

const button = 'min-h-target rounded-md border border-input px-3 font-medium text-primary'
const sources = { manual:'Вручную','exchangerate-api':'ExchangeRate-API' }
const states:Record<string,string> = {
  success:'Курсы получены', waiting:'Ожидаем обновления', queued:'В очереди', running:'Загружаем курсы',
  stale:'Источник вернул прежние данные', missed:'Обновление пропущено', expired:'Результат не получен',
  rate_conflict:'Котировка за эту дату отличается', older_snapshot:'Источник вернул более старую дату',
  http_429:'Источник ограничил запросы', timeout:'Время ожидания истекло', network:'Источник недоступен',
}
const errors:Record<string,string> = {
  rate_conflict:'Курс на эту дату уже есть. Его нельзя заменить.',
  stale_fx:'Операция или курс изменились. Обновите список перед подтверждением.',
  invalid_rate:'Проверьте дату и значение курса.', overflow:'Эквивалент выходит за допустимый диапазон.',
}
export function Attribution() {
  return <a className="justify-self-start text-sm text-primary underline underline-offset-4"
    href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">Rates By Exchange Rate API</a>
}

export function quotation(q:Quote) {
  return q.value.replace(/\.?0+$/,'').replace('.',',') + ' EUR · ' + displayDate(q.date) + ' · ' + sources[q.source]
}

function rateText(data:Overview, currency:Foreign) {
  const { quote,stale } = data.rates[currency]
  return quote ? quotation(quote) + (stale ? ' · Курс устарел' : '') : 'Нет курса'
}

export function Summary({ data, show }: { data:Overview; show:()=>void }) {
  const excluded = data.accounts.filter(a => !a.snapshot.archived_at && a.eur === null)
  return <Card className="gap-2">
    <h2 className="text-sm font-medium">Денежный остаток</h2>
    {data.total === null ? <>
      <p className="font-semibold" role="status">Оценка в EUR неполная</p>
      {data.known !== null && <p>По известным счетам · {money(data.known,'EUR')}</p>}
      <p className="text-sm">Нет курса. Исключены из итога — {excluded.map(a =>
        [a.snapshot.institution,a.snapshot.name].filter(Boolean).join(' · ')+' ('+a.snapshot.currency_code+')').join(', ')}</p>
    </> : <p className="amount">{money(data.total,'EUR')}</p>}
    {(['USD','RUB'] as const).map(c => data.accounts.some(a => !a.snapshot.archived_at && a.snapshot.currency_code === c) &&
      <p key={c} className="text-sm">{c} · {rateText(data,c)}</p>)}
    {!['success','waiting','running','queued'].includes(data.state) && <p className="text-sm">
      {states[data.state] ?? 'Ошибка обновления курсов'}. Для оценки используются последние доступные курсы.
    </p>}
    <button className={button} onClick={show}>Курсы валют</button>
  </Card>
}

function RateForm({ onSave }: { onSave:(command:FxRequest)=>void }) {
  const [currency,setCurrency] = useState<Foreign>('USD')
  const [day,setDay] = useState(() => displayDate(today()))
  const [value,setValue] = useState('')
  const [confirm,setConfirm] = useState(false)
  const date = parseDate(day)
  const rate = rateInput(value)
  const [checked,setChecked] = useState(false)
  return <form className="grid gap-3" autoComplete="off" noValidate onSubmit={event => {
    event.preventDefault()
    setChecked(true)
    if (!rate || !date || date>today()) return
    if (!confirm) return setConfirm(true)
    onSave({ action:'add_manual_rate',key:crypto.randomUUID(),payload:{ date,currency,value:rate } })
  }}>
    <h2 className="font-semibold">Добавить недостающий курс</h2>
    {confirm && rate && date ? <>
      <p>{displayDate(date)} · 1 {currency} = {rate.replace('.',',')} EUR</p>
      <p>Курс будет доступен для новых оценок. Изменить его после сохранения нельзя.</p>
      <button className={button} type="button" onClick={() => setConfirm(false)}>Исправить</button>
    </> : <>
      <label>Валюта курса
        <select className={button+' mt-2 block w-full bg-card'} value={currency}
          onChange={event => setCurrency(event.target.value as Foreign)}>
          <option>USD</option><option>RUB</option>
        </select>
      </label>
      <FormField id="fx-date" label="Дата курса" value={day} placeholder="ДД.ММ.ГГГГ" inputMode="numeric"
        onChange={event => setDay(formatDateInput(event.target.value))}
        error={checked && (!date || date>today()) ? 'Укажите существующую дату не позже сегодня' : ''} />
      <FormField id="fx-value" label={'EUR за 1 '+currency} value={value} inputMode="decimal"
        onChange={event => setValue(event.target.value)}
        error={checked && !rate ? 'Положительный курс до 12 целых и 12 дробных цифр' : ''} />
    </>}
    <button className={primary}>{confirm ? 'Подтвердить курс' : 'Проверить курс'}</button>
  </form>
}

function ConversionForm({ rows,onSave }: { rows:Side[]; onSave:(command:FxRequest)=>void }) {
  const [selected,setSelected] = useState<Side[]>([])
  return <Card>
    <h2 className="font-semibold">Операции без оценки</h2>
    {!rows.length && <p>Нет пропусков</p>}
    {rows.map(item => <label key={item.id+item.side} className="flex min-h-target items-center gap-3 border-t border-border pt-3">
      <input type="checkbox" className="size-5 shrink-0" disabled={!item.quote || (selected.length>=100 && !selected.includes(item))}
        checked={selected.includes(item)} onChange={event => setSelected(event.target.checked ?
          [...selected,item] : selected.filter(row => row!==item))} />
      <span>{item.name} · {displayDate(item.date)}<br />
        {item.side==='from' ? 'Списание' : 'Зачисление'} · {money(item.amount,item.currency)}
        {item.quote && item.eur !== null ? <> → {money(item.eur,'EUR')}<br />
          <span className="text-sm">1 {item.currency} = {quotation(item.quote)}</span></> : ' · Нет подходящего курса'}
      </span>
    </label>)}
    {rows.some(item => item.quote) && <>
      <p className="text-sm">Отметьте до 100 строк. После подтверждения оценки зафиксируются.</p>
      <button className={primary} disabled={!selected.length} onClick={() => onSave({
        action:'complete_missing_fx',key:crypto.randomUUID(),payload:{
          items:selected.map(({ id,version,side,quote }) => ({ id,version,side,rate:quote!.id })),
        },
      })}>Подтвердить пересчёт ({selected.length})</button>
    </>}
  </Card>
}

export function RatesPanel({ data,reload,back }: { data:Overview; reload:()=>void; back:()=>void }) {
  const { actions } = useAuth()
  const scope = actions.sessionScope()
  const [rows,setRows] = useState<Side[]>()
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [busy,setBusy] = useState(false)
  const [retry,setRetry] = useState(() => pendingFx.get(scope))
  const [revision,setRevision] = useState(0)
  const mounted = useRef(false)
  const expire = () => actions.leave('Сессия истекла. Войдите снова.')
  useEffect(() => {
    let cancelled = false
    mounted.current = true
    void missing().then(result => {
      if (cancelled) return
      if (result === 'expired') void expire()
      else setRows(result)
    }).catch(() => { if (!cancelled) setError('Не удалось получить операции. Проверьте подключение.') })
    return () => { cancelled=true; mounted.current=false }
  },[revision])
  function update() {
    setError('')
    setRows(undefined)
    setRevision(n => n+1)
    reload()
  }
  async function send(command:FxRequest) {
    if (busy || (pendingFx.has(scope) && pendingFx.get(scope)!==command)) return
    setBusy(true)
    setError('')
    setNotice('')
    pendingFx.set(scope,command)
    const live=()=>mounted.current && actions.sessionScope()===scope && pendingFx.get(scope)===command
    const result = await guarded(scope,actions.ownerId(),live,'fx',command.key,retry===command,
      ()=>saveFx(command)).catch(()=>'blocked' as const)
    if (!live()) return
    if (result==='blocked') {
      pendingFx.delete(scope)
      setBusy(false)
      setRetry(undefined)
      setError(blocked)
      return
    }
    setBusy(false)
    if (result === 'unknown') return setRetry(command)
    pendingFx.delete(scope)
    setRetry(undefined)
    if (result === 'expired') return void expire()
    if (result !== 'ok') return setError(errors[result] ?? 'Не удалось сохранить данные.')
    setNotice(command.action==='add_manual_rate' ? 'Курс сохранён' : 'Пересчёт подтверждён')
    update()
  }
  if (retry) return <Card>
    <p role="alert">Сохранение не подтверждено. Повторите тот же запрос.</p>
    <button className={primary} disabled={busy} onClick={() => void send(retry)}>Повторить сохранение</button>
  </Card>
  return <>
    <button className={button} disabled={busy} onClick={back}>К списку счетов</button>
    <Card>
      <h2 className="font-semibold">Основная валюта · EUR</h2>
      <p>1 EUR = 1 EUR</p>
      {(['USD','RUB'] as const).map(c => {
        const { quote } = data.rates[c]
        return <div key={c}><p>{quote ? '1 '+c+' = ' : c+' · '}{rateText(data,c)}</p>
          {quote && <p className="text-sm">Получен {displayTimestamp(quote.received)}</p>}</div>
      })}
      <p role="status">{states[data.state] ?? 'Ошибка обновления курсов'}</p>
      <p className="text-sm">{data.attempt ? 'Последняя попытка · '+displayTimestamp(data.attempt)+
        (data.state===data.outcome ? '' : ' · '+(states[data.outcome ?? ''] ?? 'Ошибка обновления')) : 'Загрузок ещё не было'}</p>
      {data.eol && <p>Окончание поддержки API · {displayTimestamp(data.eol)}</p>}
      <button className={button} disabled={busy} onClick={update}>Обновить данные</button>
    </Card>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <fieldset disabled={busy} className="grid min-w-0 gap-4">
      <Card><RateForm key={revision} onSave={send} /></Card>
      {rows ? <ConversionForm rows={rows} onSave={send} /> : !error && <p role="status">Загружаем операции…</p>}
    </fieldset>
    {busy && <p role="status">Сохраняем…</p>}
  </>
}
