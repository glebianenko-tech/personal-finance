import { useLayoutEffect, useMemo, useState } from 'react'
import { TransactionDetail } from './TransactionDetail'
import { useAuth } from '@/features/auth/AuthProvider'
import { primary } from '@/features/auth/LoginPage'
import { hasPending } from '@/features/transactions/pending'
import { displayDate, formatDateInput, parseDate } from '@/lib/dateTime'
import { defaults, kinds, options, readPage, sideLabel, sortedOptions, type Filters, type List, type Page } from './api'

const field = 'block w-full min-w-0 min-h-target rounded-md border border-input bg-card px-2'
const empty:Page = { rows:[],more:false }

function useOptions(table:'accounts'|'categories') {
  const { actions } = useAuth()
  const scope = actions.sessionScope()
  const [list,setList] = useState<List>({ rows:[],more:false })
  const [request,setRequest] = useState<List>(list)
  const [phase,setPhase] = useState<'loading'|'ready'|'failed'>('loading')
  useLayoutEffect(() => {
    const controller = new AbortController()
    const live = () => !controller.signal.aborted && scope===actions.sessionScope()
    void options(table,actions.ownerId(),controller.signal,request.rows).then(next => {
      if (!live()) return
      setList(next)
      setPhase('ready')
    }).catch(error => {
      if (!live()) return
      if (error instanceof Error && error.message==='expired') void actions.verify()
      else setPhase('failed')
    })
    return () => controller.abort()
  },[actions,scope,table,request])
  const rows = useMemo(() => sortedOptions(list.rows),[list])
  const label = table==='accounts' ? 'счета' : 'категории'
  const control = phase==='loading' ? <p role="status">Загружаем {label}…</p> :
    (phase==='failed' || list.more) && <button className="min-h-target" type="button" onClick={() => {
      setPhase('loading')
      setRequest({ ...list })
    }}>{phase==='failed' ? 'Повторить загрузку' : 'Загрузить ещё'} · {label}</button>
  return { rows,control }
}

export default function HistoryPage() {
  const { actions } = useAuth()
  const scope = actions.sessionScope()
  const owner = actions.ownerId()
  const accounts = useOptions('accounts')
  const categories = useOptions('categories')
  const [selected,setSelected] = useState('')
  const [draft,setDraft] = useState(defaults)
  const [query,setQuery] = useState<{ filters:Filters; previous:Page }>({ filters:defaults,previous:empty })
  const [page,setPage] = useState(empty)
  const [phase,setPhase] = useState<'loading'|'ready'|'failed'|'invalid'>('loading')
  const start = draft.start_date && parseDate(draft.start_date)
  const end = draft.end_date && parseDate(draft.end_date)
  const invalid = start===null || end===null ? 'Введите дату в формате ДД.ММ.ГГГГ.' :
    start && end && start>end ? 'Начальная дата позже конечной.' : ''

  useLayoutEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const live = () => !signal.aborted && actions.sessionScope()===scope && actions.ownerId()===owner
    async function run() {
      try {
        if (!navigator.onLine) throw new Error('offline')
        const previous = query.previous.rows
        const next = await readPage(query.filters,previous,signal)
        if (!live()) return
        setPage({ rows:previous.concat(next.rows),more:next.more })
        setPhase('ready')
      } catch (error) {
        if (!live()) return
        if (error instanceof Error && error.message==='expired') void actions.verify()
        else setPhase(error instanceof Error && error.message==='invalid_history' ? 'invalid' : 'failed')
      }
    }
    void run()
    return () => controller.abort()
  },[actions,owner,scope,query])

  function load(filters:Filters,previous=empty) {
    setPage(previous)
    setPhase('loading')
    setQuery({ filters,previous })
  }
  function bind(key:keyof Filters) {
    return { className:field,value:draft[key],onChange:({target}:{target:{value:string}}) =>
      setDraft({ ...draft,[key]:key.endsWith('_date') ? formatDateInput(target.value) : target.value }) }
  }
  if (selected) return <TransactionDetail key={selected} id={selected} open={setSelected}
    refresh={() => load(query.filters)} />
  return <section className="grid min-w-0 gap-4 wrap-anywhere">
    <h1 className="text-heading font-semibold">История</h1>
    {hasPending(owner) && <p role="status">Есть операция без подтверждения. Проверьте результат в разделе «Внести».</p>}
    <form className="grid min-w-0 gap-3 sm:grid-cols-2" onSubmit={event => {
      event.preventDefault()
      if (!invalid && start!==null && end!==null) load({ ...draft,start_date:start,end_date:end })
    }}>
      <label className="sm:col-span-2">Поиск по описанию
        <input type="search" {...bind('search_text')} maxLength={200} />
      </label>
      <label>Дата с<input inputMode="numeric" placeholder="ДД.ММ.ГГГГ" {...bind('start_date')} /></label>
      <label>Дата по<input inputMode="numeric" placeholder="ДД.ММ.ГГГГ" {...bind('end_date')} /></label>
      <label className="min-w-0">Счёт<select {...bind('account_filter')}>
        <option value="">Все счета</option>
        {accounts.rows.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
      </select></label>
      <label className="min-w-0">Категория<select {...bind('category_filter')}>
        <option value="">Все категории</option>
        {categories.rows.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select></label>
      {accounts.control}
      {categories.control}
      <label>Тип операции<select {...bind('kind')}>
        <option value="">Все типы</option>
        {Object.entries(kinds).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Статус<select {...bind('deletion')}>
        <option value="active">Активные</option><option value="deleted">Удалённые</option><option value="all">Все</option>
      </select></label>
      {invalid && <p className="sm:col-span-2" role="alert">{invalid}</p>}
      <button className={primary} disabled={!!invalid}>Применить</button>
      <button type="button" className="min-h-target" onClick={() => { setDraft(defaults); load(defaults) }}>Сбросить фильтры</button>
    </form>
    <ol className="grid gap-3">
      {page.rows.map(row => <li key={row.id} className="grid gap-1 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap justify-between gap-2">
          <strong>{row.parent ? 'Комиссия за перевод' : kinds[row.type]}</strong>
          <time dateTime={row.date}>{displayDate(row.date)}</time>
        </div>
        {row.deleted && <strong>Удалена</strong>}
        {row.description && <p>{row.description}</p>}
        {row.category && <p className="text-sm">{row.category}</p>}
        {row.outgoing && <p className="font-medium tabular-nums">{sideLabel(row.outgoing,'−')}</p>}
        {row.incoming && <p className="font-medium tabular-nums">{sideLabel(row.incoming,'+')}</p>}
        <button className="min-h-target text-left font-medium text-primary" onClick={() => setSelected(row.id)}>Открыть операцию</button>
      </li>)}
    </ol>
    {phase==='loading' ? <p role="status">Загрузка истории…</p> : phase==='failed' || phase==='invalid' ? <>
      <p role="alert">{phase==='invalid' ? 'Не удалось проверить данные истории. Повторите загрузку.' :
        'Не удалось загрузить историю. Проверьте подключение к сети.'}</p>
      <button className={primary} onClick={() => load(query.filters,query.previous)}>Повторить</button>
    </> : !page.rows.length ? <p role="status">Нет подходящих операций</p> :
      page.more && <button className={primary} onClick={() => load(query.filters,page)}>Показать ещё</button>}
  </section>
}
