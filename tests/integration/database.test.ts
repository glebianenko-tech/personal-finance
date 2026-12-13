import { loadEnv } from 'vite'
import { expect, it } from 'vitest'
import type { Database } from '@/lib/supabase/database.types'
import { readConfig } from '@/lib/supabase/config'

const tables = [
  'currencies', 'exchange_rates', 'accounts', 'categories', 'transactions', 'debts',
  'debt_schedule', 'debt_payments', 'vehicles', 'vehicle_valuations', 'categorization_rules',
  'ai_usage', 'profiles', 'user_settings', 'operation_requests', 'audit_log', 'backup_history', 'notifications',
] as const satisfies readonly (keyof Database['public']['Tables'])[]

const env = loadEnv('development', process.cwd(), 'VITE_')
it.each(tables)('denies anonymous Data API requests for %s', async table => {
  const { url, key } = readConfig('local', env)
  const response = await fetch(url + '/rest/v1/' + table + '?select=*&limit=1', {
    headers: { apikey: key },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  })
  // Even HTTP 200 with an empty result would mean an unintended SELECT grant.
  expect([401, 403, 404]).toContain(response.status)
  const body = await response.json()
  expect(['42501', 'PGRST205'].includes(body?.code)).toBe(true)
}, 7000)
