import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readConfig, type Environment } from './config'
import type { Database } from './database.types'

export const storageKey = 'personal-finance.auth.v1'

// The SDK treats some rejected logout responses as successful local cleanups.
// Only an actual 2xx response confirms server revocation.
let logoutConfirmed = false
export async function logout() {
  logoutConfirmed = false
  const { error } = await getSupabase().auth.signOut({ scope: 'local' })
  return !error && logoutConfirmed
}

async function authFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.pathname.startsWith('/rest/v1/rpc/')) {
    const timeout = AbortSignal.timeout(15000)
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout
    return fetch(input, { ...init, signal, redirect: 'error', cache: 'no-store' })
  }
  if (!url.pathname.startsWith('/auth/v1/')) return fetch(input, init)
  const timeout = AbortSignal.timeout(8000)
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  const response = await fetch(input, { ...init, signal, redirect: 'error', cache: 'no-store' })
  if (url.pathname === '/auth/v1/logout') logoutConfirmed = response.ok
  return response
}

export function clientProvider(expected: Environment, env: Record<string, unknown>) {
  let client: SupabaseClient<Database> | undefined
  return () => {
    if (!client) {
      const { url, key } = readConfig(expected, env)
      client = createClient<Database>(url, key, {
        global: { fetch: authFetch },
        auth: {
          storageKey,
          persistSession: typeof window !== 'undefined',
          autoRefreshToken: typeof window !== 'undefined',
          detectSessionInUrl: false,
        },
      })
    }
    return client
  }
}

const mode = import.meta.env.DEV && import.meta.env.MODE === 'e2e' ? 'development' : import.meta.env.MODE
export const getSupabase = mode === 'development' || mode === 'preview' || mode === 'production'
  ? clientProvider(mode === 'development' ? 'local' : mode, {
    VITE_APP_ENV: import.meta.env.VITE_APP_ENV,
    VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
    VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  })
  : () => { throw new Error('Неизвестный режим запуска Supabase') }
