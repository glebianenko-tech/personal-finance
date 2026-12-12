export type Environment = 'local' | 'preview' | 'production'
export const localOrigin = 'http://127.0.0.1:54321'

export function readConfig(expected: Environment, env: Record<string, unknown>) {
  const url = env.VITE_SUPABASE_URL
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (env.VITE_APP_ENV !== expected || !['local', 'preview', 'production'].includes(expected)) {
    throw new Error('Окружение Supabase не соответствует режиму запуска')
  }
  if (typeof url !== 'string' || (expected === 'local'
    ? url !== localOrigin
    : !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url))) {
    throw new Error('Недопустимый адрес Supabase')
  }
  if (typeof key !== 'string' || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) {
    throw new Error('Требуется публичный ключ Supabase')
  }
  return { url, key }
}
