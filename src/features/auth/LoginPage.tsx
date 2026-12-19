import { Eye, EyeOff } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FormField } from '@/components/form-field'
import { delaySeconds, technicalEmail } from './login'
import { useAuth } from './AuthProvider'

export const primary = 'min-h-target rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-70'

export function LoginPage({ busy, message }: { busy: boolean; message: string }) {
  const { actions } = useAuth()
  const [visible, setVisible] = useState(false)
  const [errors, setErrors] = useState({ login: '', password: '' })
  const [wait, setWait] = useState(0)
  const attempts = useRef(0)
  useEffect(() => {
    if (!wait) return
    const id = window.setTimeout(() => setWait(wait - 1), 1000)
    return () => window.clearTimeout(id)
  }, [wait])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || wait) return
    const fields = event.currentTarget.elements
    const name = fields.namedItem('login') as HTMLInputElement
    const pass = fields.namedItem('password') as HTMLInputElement
    const login = !name.value.trim() ? 'Введите логин' : !technicalEmail(name.value)
      ? 'Логин должен содержать от 3 до 32 символов. Используйте латинские буквы, цифры, дефис или подчёркивание.' : ''
    const password = pass.value ? '' : 'Введите пароль'
    setErrors({ login, password })
    if (login || password) {
      if (login) name.focus()
      else pass.focus()
      return
    }
    const result = actions.login(name.value, pass.value)
    pass.value = ''
    setVisible(false)
    if (await result) setWait(delaySeconds(++attempts.current))
  }

  return (
    <form className="grid gap-5" noValidate onSubmit={submit} aria-busy={busy}>
      <h2 className="text-xl font-semibold">Вход</h2>
      <FormField required id="login" name="login" label="Логин" autoComplete="username"
        autoCapitalize="none" autoCorrect="off" spellCheck={false} readOnly={busy} error={errors.login} />
      <div className="relative">
        <FormField required id="password" name="password" label="Пароль" autoComplete="current-password"
          type={visible ? 'text' : 'password'} readOnly={busy} className="pr-14" error={errors.password} />
        <button type="button" className="absolute top-8 right-0 grid min-h-target min-w-target place-items-center text-primary"
          aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </button>
      </div>
      {message && <p role="alert" className="text-destructive">{message}</p>}
      <button className={primary} type="submit" disabled={busy || wait > 0}>
        {busy ? 'Входим…' : wait ? 'Повтор через ' + wait + ' с' : 'Войти'}
      </button>
    </form>
  )
}
