export function technicalEmail(login: string) {
  const name = login.trim()
  if (!/^[a-zA-Z0-9_-]{3,32}$/.test(name)) return null
  return name.toLowerCase() + '@personal-finance.invalid'
}

export function isOwner(user: { app_metadata: Record<string, unknown> }) {
  return user.app_metadata.personal_finance_owner === true
}

export const unavailable = 'Сервис входа временно недоступен. Попробуйте ещё раз.'
export const expired = 'Сессия истекла. Войдите снова.'
export const unconfirmed = 'Выход на этом устройстве выполнен. Завершение сессии на сервере не подтверждено.'

export function loginError(error: { status?: number | undefined; code?: string | undefined }) {
  if (error.status === 429) return 'Слишком много попыток. Попробуйте позже.'
  if (error.code === 'invalid_credentials' || error.status === 400 || error.status === 422) {
    return 'Неверный логин или пароль'
  }
  return unavailable
}

export function delaySeconds(attempts: number) {
  return attempts >= 5 ? 15 : attempts === 4 ? 5 : attempts === 3 ? 2 : 0
}
