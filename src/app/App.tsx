import { Card } from '@/components/ui/card'
import { AuthProvider, useAuth } from '@/features/auth/AuthProvider'
import { LoginPage, primary } from '@/features/auth/LoginPage'
import { PinManagement, PinPage } from '@/features/auth/PinPage'
import { observe } from '@/features/transactions/recovery'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Wallet } from 'lucide-react'

const HistoryPage = lazy(() => import('@/features/history/HistoryPage'))
const AccountsPage = lazy(() => import('@/features/accounts/AccountsPage'))

const TransactionPage = lazy(() => import('@/features/transactions/TransactionPage'))
const CategoriesPage = lazy(() => import('@/features/categories/CategoriesPage'))

function Workspace() {
  const { actions } = useAuth()
  const [page,setPage] = useState<'accounts'|'entry'|'history'|'more'|'categories'>(() => {
    try { if (sessionStorage.getItem('pf.pending.'+actions.ownerId())) return 'entry' }
    catch { /* The form will refuse to send if the key cannot be saved. */ }
    return 'accounts'
  })
  const [unresolved,setUnresolved]=useState(false)
  useEffect(()=>observe(actions.ownerId(),setUnresolved),[actions])
  const tab = 'min-h-target border-b-2 border-transparent font-medium aria-pressed:border-primary aria-pressed:text-primary'
  return <div className="grid min-w-0 content-start gap-5">
    <nav aria-label="Разделы" className="grid grid-cols-4 text-sm sm:text-base border-b border-border">
      <button className={tab} aria-pressed={page==='accounts'} onClick={() => setPage('accounts')}>Счета</button>
      <button className={tab} aria-pressed={page==='entry'} onClick={() => setPage('entry')}>Внести</button>
      <button className={tab} aria-pressed={page==='history'} onClick={() => setPage('history')}>История</button>
      <button className={tab} aria-pressed={page==='categories' || page==='more'} onClick={() => setPage('more')}>Ещё</button>
    </nav>
    {unresolved && page!=='entry' && <p>Перед новой записью проверьте результат в разделе «Внести». Если отправка ещё идёт, дождитесь ответа.</p>}
    <Suspense fallback={<p role="status">Загрузка…</p>}>
      {page==='accounts' ? <AccountsPage /> : page==='entry' ? <TransactionPage /> :
        page==='history' ? <HistoryPage /> : page==='categories' ? <CategoriesPage /> :
        <button className={primary} onClick={() => setPage('categories')}>Категории</button>}
    </Suspense>
  </div>
}

function AuthGate() {
  const { state, actions } = useAuth()
  const exit = <button className={primary} onClick={() => void actions.leave()}>Выйти</button>
  switch (state.status) {
    case 'login':
    case 'busy':
      return <LoginPage busy={state.status === 'busy'} message={state.message} />
    case 'checking':
      return <p role="status">Проверяем сессию…</p>
    case 'leaving':
      return <p role="status">Завершаем сессию…</p>
    case 'config':
      return <p role="alert">{state.message}</p>
    case 'blocked':
      return <>
        <p role="alert">{state.message}</p>
        <button className={primary} onClick={() => void actions.verify()}>Повторить</button>
        {exit}
      </>
    case 'enroll':
      return <><PinPage setup />{exit}</>
    case 'locked':
      return <><PinPage setup={false} failures={state.failures} />{exit}</>
    case 'password':
      return <>
        <p role="alert">Не удалось проверить настройки PIN. Войдите по паролю.</p>
        <button className={primary} onClick={() => void actions.leave()}>Войти по паролю</button>
      </>
    case 'owner':
      return null
  }
}

function AppContent() {
  const { state, actions } = useAuth()
  if (state.status === 'owner') return (
    <main className="mx-auto grid min-h-dvh max-w-2xl grid-rows-[auto_1fr_auto] gap-6 px-4 pb-8 sm:px-8">
      <header className="flex items-center justify-between gap-2 border-b border-border py-3">
        <div className="flex items-center gap-2 font-semibold text-primary"><Wallet aria-hidden="true" />Personal Finance</div>
        <button className="min-h-target px-2 font-medium" onClick={() => void actions.leave()}>Выйти</button>
      </header>
      <Workspace />
      <footer className="grid gap-3 border-t border-border pt-4 text-sm">
        <p>Вы вошли в приложение</p>
        <PinManagement mode={state.pin} />
      </footer>
    </main>
  )
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <Card className="w-full min-w-0 max-w-sm gap-6 p-4 wrap-anywhere sm:p-8">
        <h1 className="text-center text-heading leading-tight font-semibold">Personal Finance</h1>
        <AuthGate />
      </Card>
    </main>
  )
}

export default function App() {
  return <AuthProvider><AppContent /></AuthProvider>
}
