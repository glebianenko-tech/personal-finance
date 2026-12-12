import { readConfig } from '@/lib/supabase/config'

export async function checkLocalApi(env: Record<string, unknown>, timeout = 5000) {
  const { url, key } = readConfig('local', env)
  try {
    const response = await fetch(url + '/rest/v1/', {
      headers: { apikey: key },
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    })
    if (response.status === 200 && response.headers.get('content-type')?.includes('openapi+json')) {
      const spec = await response.json()
      if (spec?.swagger && spec.paths) return
    }
  } catch {
    throw new Error('Локальный API недоступен или не ответил вовремя')
  }
  throw new Error('Локальный API не вернул описание OpenAPI')
}
