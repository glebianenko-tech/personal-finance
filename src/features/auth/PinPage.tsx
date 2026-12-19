import { useState, type FormEvent } from 'react'
import { FormField } from '@/components/form-field'
import { useAuth } from './AuthProvider'
import { primary } from './LoginPage'
import { maxAttempts, validPin } from './pin'

const field = {
  type: 'password', inputMode: 'numeric', autoComplete: 'off', maxLength: 4, required: true,
  className: 'text-center text-xl tracking-[0.5em]',
} as const
const secondary = 'min-h-target rounded-md border border-input px-3 text-primary font-medium'

export function PinPage({ setup, failures = 0 }: { setup: boolean; failures?: number }) {
  const { actions } = useAuth()
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const input = form.elements.namedItem('pin') as HTMLInputElement
    const confirmation = form.elements.namedItem('confirmation') as HTMLInputElement | null
    const value = input.value
    if (!validPin(value) || (confirmation && value !== confirmation.value)) {
      setError(!validPin(value) ? 'Введите ровно четыре цифры' : 'Коды не совпали. Повторите ввод.')
      form.reset()
      input.focus()
      return
    }
    form.reset()
    void actions.pinAction(value)
  }

  return (
    <form className="grid gap-4" noValidate onSubmit={submit} autoComplete="off">
      <h2 className="text-xl font-semibold">{setup ? 'Быстрый доступ' : 'Введите PIN'}</h2>
      {setup && <p>Четыре цифры для блокировки экрана в этом браузере. PIN не заменяет пароль.</p>}
      <FormField {...field} id="pin" label={setup ? 'Новый PIN' : 'PIN'} error={error} />
      {setup && <FormField {...field} id="confirmation" label="Повторите PIN" />}
      {failures > 0 && <p role="alert" className="text-destructive">
        Неверный PIN. Осталось попыток — {maxAttempts - failures}
      </p>}
      <button className={primary} type="submit">{setup ? 'Установить PIN' : 'Продолжить'}</button>
      {setup
        ? <button className={secondary} type="button" onClick={() => void actions.pinAction(null)}>Пропустить</button>
        : <button className={secondary} type="button" onClick={() => void actions.leave('Чтобы сбросить PIN, войдите по паролю.')}>Забыли PIN?</button>}
    </form>
  )
}

export function PinManagement({ mode }: { mode: 'enabled' | 'disabled' | 'unsupported' }) {
  const { actions } = useAuth()
  const [intent, setIntent] = useState('')
  if (mode === 'unsupported') return <p>PIN недоступен. При следующем открытии потребуется пароль.</p>
  if (intent) return <div className="grid gap-3">
    <p>Для этого нужно завершить текущую сессию и снова войти по паролю. После входа {intent}.</p>
    <button className={primary} onClick={() => void actions.leave('Войдите по паролю, затем ' + intent + '.')}>Перейти ко входу</button>
    <button className={secondary} onClick={() => setIntent('')}>Отмена</button>
  </div>
  return <div className="grid gap-3">
    <button className={secondary} onClick={() => setIntent('задайте новый PIN')}>
      {mode === 'enabled' ? 'Изменить PIN' : 'Установить PIN'}
    </button>
    {mode === 'enabled' && <button className={secondary} onClick={() => setIntent('нажмите «Пропустить»')}>Отключить PIN</button>}
  </div>
}
