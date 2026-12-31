import { blocked,guarded } from '@/features/transactions/recovery'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { FormField } from '@/components/form-field'
import { Card } from '@/components/ui/card'
import { useAuth } from '@/features/auth/AuthProvider'
import { primary } from '@/features/auth/LoginPage'
import { categoryTree, type Category, type Kind } from './model'
import { pending, readCategories, writeCategory, type Command, type Pending } from './api'

const secondary = 'min-h-target rounded-md border border-input px-3 font-medium text-primary'
const messages:Record<string,string> = {
  stale_category:'Категория уже изменилась. Обновите список и проверьте данные.',
  active_children:'Сначала перенесите или архивируйте активные подкатегории.',
  invalid_parent:'Родитель недоступен. Если он в архиве, сначала восстановите его.',
  category_cycle:'Нельзя перенести категорию внутрь своей ветви.',
  invalid_name:'Проверьте название категории.',
  payload_conflict:'Данные повтора отличаются от исходного запроса.',
}

function Editor({ item,rows,kind,save,close }: {
  item:Category|null; rows:Category[]; kind:Kind; save:(command:Command)=>void; close:()=>void
}) {
  const [name,setName] = useState(item?.name ?? '')
  const [parent,setParent] = useState(item?.parent_id ?? '')
  const [confirm,setConfirm] = useState(false)
  const [error,setError] = useState('')
  const tree = categoryTree(rows,kind,new Set(),item?.id)
  const current = tree.find(x => x.row.id===item?.id)
  const target = item && { id:item.id,version:item.version }
  const cancel = <button type="button" className={secondary} onClick={close}>Отмена</button>
  if (item && target && (confirm || item.archived_at)) {
    const blocked = item.archived_at && rows.some(r => r.id===item.parent_id && r.archived_at)
    return <Card className="gap-4 p-4">
      <h2 className="font-semibold">{item.archived_at ? 'Восстановить' : 'Архивировать'} «{current?.path}»?</h2>
      {blocked ? <p>Сначала восстановите родительскую категорию.</p> : <>
        {!item.archived_at && <p>История сохранится. Категория станет недоступна для нового ввода.</p>}
        <button className={primary} onClick={() => save({
          action:item.archived_at ? 'restore_category' : 'archive_category',payload:target,
        })}>{item.archived_at ? 'Восстановить' : 'Подтвердить архивирование'}</button>
      </>}
      {cancel}
    </Card>
  }
  return <form className="grid min-w-0 gap-4" noValidate onSubmit={event => {
    event.preventDefault()
    if (!name.trim() || Array.from(name.trim()).length>100) return setError('Введите от 1 до 100 символов.')
    const fields = { name:name.trim(),parent_id:parent || null }
    save(target ? { action:'update_category',payload:{ ...fields,...target } } :
      { action:'create_category',payload:{ ...fields,type:kind } })
  }}>
    <h2 className="font-semibold">{item ? 'Изменить категорию' : 'Новая категория'} · {kind==='income' ? 'Доходы' : 'Расходы'}</h2>
    <FormField id="category-name" label="Название" required autoFocus value={name} error={error}
      onChange={event => { setName(event.target.value); setError('') }} />
    <label className="grid min-w-0 gap-2">Родительская категория
      <select className={secondary+' w-full min-w-0'} value={parent} onChange={event => setParent(event.target.value)}>
        <option value="">Без родителя</option>
        {tree.filter(x => !x.excluded && !x.row.archived_at).map(x =>
          <option value={x.row.id} key={x.row.id}>{x.path}</option>)}
      </select>
    </label>
    {item && parent!==(item.parent_id ?? '') && <p>Вся ветвь переместится. При группировке по категориям прежние операции попадут в новую ветвь. Суммы не изменятся.</p>}
    <button className={primary}>Сохранить</button>
    {cancel}
    {item && (current?.expandable ? <p>Чтобы архивировать категорию, сначала перенесите или архивируйте активные подкатегории.</p> :
      <button type="button" className={secondary} onClick={() => setConfirm(true)}>Архивировать</button>)}
  </form>
}

export default function CategoriesPage() {
  const { actions } = useAuth()
  const scope = actions.sessionScope()
  const [retry,setRetry] = useState(() => pending.get(scope))
  const [rows,setRows] = useState<Category[]>()
  const [kind,setKind] = useState<Kind>('expense')
  const [archive,setArchive] = useState(false)
  const [collapsed,setCollapsed] = useState(new Set<string>())
  const [editing,setEditing] = useState<Category|null>()
  const [revision,setRevision] = useState(0)
  const [error,setError] = useState('')
  const [status,setStatus] = useState('')
  const [busy,setBusy] = useState(false)
  const active = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const expire = () => actions.leave('Сессия истекла. Войдите снова.')
  useEffect(() => {
    active.current = true
    let cancelled = false
    async function load() {
      try {
        const result = await readCategories({scope,owner:actions.ownerId(),live:()=>!cancelled && actions.sessionScope()===scope})
        if (cancelled) return
        if (result==='expired') return void expire()
        setRows(result)
      } catch (error) {
        if (!cancelled) setError(error instanceof Error && error.message===blocked ? blocked :
          'Не удалось загрузить категории. Проверьте подключение.')
      }
    }
    queueMicrotask(()=>{ if (!cancelled) void load() })
    return () => { cancelled=true; active.current=false }
  },[revision])

  function refresh() {
    setRows(undefined)
    setEditing(undefined)
    setError('')
    setCollapsed(new Set())
    setRevision(n => n+1)
    heading.current?.focus()
  }
  async function send(request:Pending) {
    if (busy) return
    pending.set(scope,request)
    setBusy(true)
    setStatus('')
    const live=()=>active.current && actions.sessionScope()===scope && pending.get(scope)===request
    const result = await guarded(scope,actions.ownerId(),live,'category',request.key,retry===request,
      ()=>writeCategory(request)).catch(()=>'blocked' as const)
    if (!live()) return
    if (result==='blocked') {
      pending.delete(scope)
      setBusy(false)
      setRetry(undefined)
      setError(blocked)
      return
    }
    setBusy(false)
    if (result==='expired') return void expire()
    if (result==='unknown') return setRetry(request)
    pending.delete(scope)
    setRetry(undefined)
    if (result!=='saved') {
      setError(messages[result] ?? 'Изменения отклонены. Обновите список.')
      return
    }
    setStatus('Изменения сохранены')
    refresh()
  }
  const visible = categoryTree(rows ?? [],kind,collapsed).filter(x =>
    archive ? !!x.row.archived_at : !x.hidden && !x.row.archived_at)
  const tab = 'min-h-target rounded-md px-2 font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground'
  return <section className="grid min-w-0 gap-4 wrap-anywhere">
    <h1 tabIndex={-1} ref={heading} className="text-heading font-semibold">Категории</h1>
    {status && <p role="status">{status}</p>}
    {busy ? <p role="status">Сохраняем…</p> : retry ? <>
      <p role="alert">Нет подтверждения от сервера. Проверьте связь и повторите тот же запрос.</p>
      <button className={primary} onClick={() => void send(retry)}>Повторить сохранение</button>
    </> : error ? <>
      <p role="alert">{error}</p>
      <button className={secondary} onClick={refresh}>Обновить список</button>
    </> : !rows ? <p role="status">Загружаем категории…</p> : editing!==undefined ?
      <Editor item={editing} rows={rows} kind={kind} save={cmd => {
        if (!pending.has(scope)) void send({ ...cmd,key:crypto.randomUUID() })
      }}
        close={() => { setEditing(undefined); heading.current?.focus() }} /> : <>
      <div className="grid grid-cols-2 rounded-md border border-border p-1">
        <button className={tab} aria-pressed={kind==='expense'} onClick={() => setKind('expense')}>Расходы</button>
        <button className={tab} aria-pressed={kind==='income'} onClick={() => setKind('income')}>Доходы</button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{archive ? 'Архив' : 'Активные'}</h2>
        <button className={secondary} onClick={() => setArchive(!archive)}>{archive ? 'К активным' : 'Открыть архив'}</button>
      </div>
      {!visible.length ? <p>{archive ? 'Архив пуст' : 'Нет активных категорий'}</p> :
        <Card className="gap-0 divide-y divide-border p-0">
          {visible.map(({ row,label,depth,path,expandable }) =>
            <div key={row.id} className="flex min-w-0 items-center" style={{ paddingLeft:archive ? 0 : Math.min(depth,5)*14 }}>
              {!archive && expandable && <button className="grid size-target shrink-0 place-items-center text-primary"
                aria-label={'Подкатегории '+label} aria-expanded={!collapsed.has(row.id)} onClick={() => {
                  const next = new Set(collapsed)
                  if (!next.delete(row.id)) next.add(row.id)
                  setCollapsed(next)
                }}>{collapsed.has(row.id) ? <ChevronRight /> : <ChevronDown />}</button>}
              {!archive && !expandable && <span className="w-target shrink-0" aria-hidden="true" />}
              <button className={'min-h-target min-w-0 flex-1 p-3 text-left '+(!archive && expandable ? 'font-semibold' : '')}
                aria-label={path} onClick={() => { setStatus(''); setEditing(row) }}>
                {archive || depth>5 ? path : label}
              </button>
            </div>)}
        </Card>}
      {!archive && <button className={primary} onClick={() => { setStatus(''); setEditing(null) }}>Добавить категорию</button>}
      <button className={secondary} onClick={refresh}>Обновить список</button>
    </>}
  </section>
}
