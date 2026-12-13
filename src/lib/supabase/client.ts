import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readConfig, type Environment } from './config'
import type { Database } from './database.types'

export function clientProvider(expected: Environment, env: Record<string, unknown>) {
  let client: SupabaseClient<Database> | undefined
  return () => {
    if (!client) {
      const { url, key } = readConfig(expected, env)
      client = createClient<Database>(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
    }
    return client
  }
}

const mode = import.meta.env.MODE
export const getSupabase = mode === 'development' || mode === 'preview' || mode === 'production'
  ? clientProvider(mode === 'development' ? 'local' : mode, {
    VITE_APP_ENV: import.meta.env.VITE_APP_ENV,
    VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
    VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  })
  : () => { throw new Error('Неизвестный режим запуска Supabase') }
