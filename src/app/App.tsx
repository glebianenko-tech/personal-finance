import { Card } from '@/components/ui/card'
import { AuthProvider, useAuth } from '@/features/auth/AuthProvider'
import { LoginPage, primary } from '@/features/auth/LoginPage'
import { PinManagement, PinPage } from '@/features/auth/PinPage'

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
      return <><p>Вы вошли в приложение</p><PinManagement mode={state.pin} />{exit}</>
  }
}

export default function App() {
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <Card className="w-full min-w-0 max-w-sm gap-6 p-4 wrap-anywhere sm:p-8">
        <h1 className="text-center text-heading leading-tight font-semibold">Personal Finance</h1>
        <AuthProvider><AuthGate /></AuthProvider>
      </Card>
    </main>
  )
}
