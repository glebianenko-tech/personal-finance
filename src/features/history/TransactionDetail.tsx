import { useLayoutEffect, useRef, useState } from 'react'
import { useAuth } from '@/features/auth/AuthProvider'
import { primary } from '@/features/auth/LoginPage'
import { money } from '@/features/accounts/model'
import { previewReconciliation, type Lifecycle, type Preview, type ZeroCorrection } from '@/features/transactions/api'
import { hasPending, synchronizeRequest } from '@/features/transactions/pending'
import { displayDate, displayTimestamp } from '@/lib/dateTime'
import { kinds, sideLabel } from './api'
import { confirmations, loadDetail, messages, type CardData } from './detail'
import { TransactionEdit } from './TransactionEdit'

const events:Record<string,string> = { create:'Создана',update:'Изменена',delete:'Удалена',restore:'Восстановлена' }
const sources:Record<string,string> = { manual:'Вручную',text:'Текст',ai:'ИИ',restore:'Восстановление' }
type Props = { id:string; open:(id:string)=>void; refresh:()=>void }

export function TransactionDetail({ id,open,refresh }:Props) {
  const { actions } = useAuth()
  const scope = actions.sessionScope()
  const owner = actions.ownerId()
  const [revision,setRevision] = useState(0)
  const [data,setData] = useState<CardData>()
  const [mode,setMode] = useState<'view'|'edit'|'delete'|'restore'>('view')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [zero,setZero] = useState<ZeroCorrection>()
  const [preview,setPreview] = useState<Preview>()
  const active = useRef(false)
  const sending = useRef(false)
  const live = () => active.current && scope===actions.sessionScope() && owner===actions.ownerId()
  useLayoutEffect(() => {
    const controller = new AbortController()
    active.current=true
    void loadDetail(id,owner,controller.signal).then(result => {
      if (!controller.signal.aborted && scope===actions.sessionScope()) setData(result)
    }).catch(reason => {
      if (controller.signal.aborted || scope!==actions.sessionScope()) return
      if (reason instanceof Error && reason.message==='expired') void actions.verify()
      else setError('Не удалось загрузить или проверить данные операции. Повторите загрузку.')
    })
    return () => { active.current=false; controller.abort() }
  },[actions,scope,owner,id,revision])

  function change(next:typeof mode) {
    setMode(next)
    setZero(undefined)
    setError('')
    setPreview(undefined)
    setNotice('')
  }
  function reload() {
    change('view')
    setData(undefined)
    setRevision(n => n+1)
    refresh()
  }
  async function submit(command:Lifecycle) {
    if (sending.current || hasPending(owner)) return
    if (!navigator.onLine) return setError('Нет сети. Изменения не отправлены.')
    sending.current=true
    setBusy(true)
    setError('')
    try {
      const result = await synchronizeRequest(scope,owner,live,command)
      if (!live() || result.state==='cancelled') return
      if (result.state==='expired') return void actions.verify()
      if (result.state==='confirmed' && result.receipt.type==='lifecycle') {
        reload()
        setNotice(confirmations[result.receipt.action])
      } else if (result.state==='rejected') {
        setPreview(undefined)
        setError(messages[result.reason] ?? 'Изменения не сохранены. Проверьте данные.')
      } else setError('Нет подтверждения. Проверьте результат в разделе «Внести».')
    } catch {
      if (live()) setError('Не удалось проверить результат. Перейдите в раздел «Внести».')
    } finally {
      sending.current=false
      if (live()) setBusy(false)
    }
  }
  async function calculate(date:string,actual:string) {
    const account = data?.accounts.find(a => a.id===(data.item.from_account_id ?? data.item.to_account_id))
    if (!account || busy) return
    setBusy(true)
    setError('')
    const result = await previewReconciliation({ owner,type:'adjustment',date,actual,
      account:account.id,expected:account.snapshot,exclude:id }).catch(() => 'unknown')
    if (!live()) return
    setBusy(false)
    if (result==='expired') return void actions.verify()
    if (typeof result==='string') setError(messages[result] ?? 'Проверьте сумму, дату и подключение.')
    else setPreview(result)
  }
  const pending = hasPending(owner)
  const header = <>
    <button className="min-h-target text-left" disabled={busy} onClick={() => open('')}>← К истории</button>
    <h1 className="text-heading font-semibold">Карточка операции</h1>
    {notice && <p role="status">{notice}</p>}
    {error && <><p role="alert">{error}</p><button className={primary} onClick={reload}>Загрузить актуальную запись</button></>}
    {pending && !busy && <p role="status">Есть запрос без подтверждения. Проверьте результат в разделе «Внести».</p>}
  </>
  if (!data) return <section>{header}{!error && <p role="status">Загрузка операции…</p>}</section>
  const { item:t,guard,fee,parent,accounts,categories } = data
  const command = { owner,type:'lifecycle' as const,guard }
  const paired = t.type==='transfer' && fee
  const occupied = !!parent && !!t.deleted_at && !!fee && fee.id!==id
  const blocked = data.linked || occupied || t.deleted_with_parent || !!parent?.deleted_at
  const category = categories.find(c => c.id===t.category_id)
  return <section className="grid min-w-0 gap-3 wrap-anywhere">
    {header}
    <article className="grid gap-2 rounded-xl border border-border bg-card p-4">
      <h2 className="font-semibold">{parent ? 'Комиссия за перевод' : kinds[t.type]} · {displayDate(t.operation_date)}</h2>
      <p>{t.deleted_at ? 'Удалена' : 'Активна'} · Версия {t.version} · {sources[t.source]}</p>
      {(['from','to'] as const).map(side => {
        const accountId = side==='from' ? t.from_account_id : t.to_account_id
        if (accountId===null) return null
        const { name,currency } = data.references.find(ref => ref.id===accountId)!
        const account = accounts.find(a => a.id===accountId)
        const rate = side==='from' ? data.fromRate : data.toRate
        const amount = side==='from' ? t.from_amount! : t.to_amount!
        const eur = side==='from' ? t.from_amount_eur : t.to_amount_eur
        return <div key={side}>
          <strong>{sideLabel({ name,currency,amount,eur },side==='from' ? '−' : '+')}</strong>
          {rate && <p>Курс · 1 {currency} = {rate.replace('.',',')} EUR</p>}
          {account && <p>Текущий остаток · {money(account.balance,currency)}</p>}
        </div>
      })}
      {category && <p>Категория · {category.name}</p>}
      {t.description && <p>{t.description}</p>}
      {parent && <button className="min-h-target" disabled={busy} onClick={() => open(parent.id)}>Открыть перевод</button>}
      {paired && <button className="min-h-target" disabled={busy} onClick={() => open(paired.id)}>Открыть комиссию · {paired.from_amount?.replace('.',',')}</button>}
      <details><summary className="min-h-target">История изменений</summary>
        {data.events.length===0 && <p>Нет записей об изменениях.</p>}
        {data.events.map((e,i) => <p key={i}>{events[e.action]} · {displayTimestamp(e.at)}{e.version && ' · Версия '+e.version}</p>)}
      </details>
    </article>
    {busy && <p role="status">Ждём ответ сервера…</p>}
    {blocked ? <p>{data.linked ? 'Изменения доступны только в составе платежа или продажи.' : occupied ? 'У перевода уже есть активная комиссия.' : 'Сначала восстановите перевод.'}</p> :
      !pending && mode==='view' ? (t.deleted_at ?
        <button className={primary} onClick={() => change('restore')}>Восстановить</button> : <>
          <button className={primary} onClick={() => change('edit')}>Редактировать</button>
          <button className="min-h-target text-destructive" onClick={() => change('delete')}>Удалить</button>
        </>) : null}
    {mode==='edit' && <TransactionEdit data={data} disabled={busy || pending} preview={preview} clear={() => setPreview(undefined)}
      calculate={calculate} save={changes => void submit({ ...command,action:'update',changes })} remove={correction => { change('delete'); setZero(correction) }}/>}
    {(mode==='delete' || mode==='restore') && <>
      <p>{mode==='delete' ? 'Удалить операцию' : 'Восстановить операцию'}{paired ? ' вместе с комиссией' : ''}? Остатки и статистика будут пересчитаны.</p>
      <button className={primary} disabled={busy || pending} onClick={() => void submit(zero ? { ...command,action:'delete',changes:zero } : { ...command,action:mode,changes:null })}>
        {mode==='delete' ? 'Подтвердить удаление' : 'Подтвердить восстановление'}
      </button>
    </>}
    {mode!=='view' && <button className="min-h-target" disabled={busy} onClick={() => change('view')}>Отмена</button>}
  </section>
}
