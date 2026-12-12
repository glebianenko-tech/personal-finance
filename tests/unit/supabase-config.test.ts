import { expect, it, vi } from 'vitest'
import { clientProvider, getSupabase } from '@/lib/supabase/client'
import { localOrigin, readConfig } from '@/lib/supabase/config'
import { checkLocalApi } from '../integration/probe'

const local = {
  VITE_APP_ENV: 'local',
  VITE_SUPABASE_URL: localOrigin,
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture007',
}

it('creates one local client on demand without requests', () => {
  const fetch = vi.spyOn(globalThis, 'fetch')
  try {
    const get = clientProvider('local', local)
    expect(get() === get()).toBe(true)
    expect(getSupabase).toThrow('режим')
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    fetch.mockRestore()
  }
})

it.each([
  { VITE_APP_ENV: 'preview' }, { VITE_APP_ENV: 'other' },
  { VITE_SUPABASE_URL: '' }, { VITE_SUPABASE_URL: 'invalid' },
  { VITE_SUPABASE_URL: 'https://test.supabase.co' },
  { VITE_SUPABASE_URL: localOrigin + '@example.org' },
  { VITE_SUPABASE_PUBLISHABLE_KEY: '' },
  { VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_fixture007' },
  { VITE_SUPABASE_PUBLISHABLE_KEY: 'legacy.invalid.fixture' },
])('rejects invalid local config without echoing input %#', patch => {
  expect(clientProvider('local', { ...local, ...patch })).toThrow(
    /^(Окружение Supabase не соответствует режиму запуска|Недопустимый адрес Supabase|Требуется публичный ключ Supabase)$/,
  )
})

it('blocks non-local addresses before fetch and refuses redirects', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 302 }))
  try {
    await expect(checkLocalApi({ ...local, VITE_SUPABASE_URL: 'https://test.supabase.co' })).rejects.toThrow('адрес')
    await expect(checkLocalApi({ ...local, VITE_APP_ENV: 'production' })).rejects.toThrow('Окружение')
    expect(fetch).not.toHaveBeenCalled()
    await expect(checkLocalApi(local)).rejects.toThrow('OpenAPI')
    expect(fetch.mock.calls[0]?.[1]?.redirect).toBe('error')
  } finally {
    fetch.mockRestore()
  }
})

it('fails on timeout without exposing network details', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('private details')))
  }))
  try {
    await expect(checkLocalApi(local, 10)).rejects.toThrow(/^Локальный API недоступен или не ответил вовремя$/)
  } finally {
    fetch.mockRestore()
  }
})

it.each(['preview', 'production'] as const)('requires HTTPS and explicit environment for %s', mode => {
  const env = { ...local, VITE_APP_ENV: mode }
  for (const url of [localOrigin, 'http://test.supabase.co', 'https://user@test.supabase.co']) {
    expect(() => readConfig(mode, { ...env, VITE_SUPABASE_URL: url })).toThrow('адрес')
  }
  expect(readConfig(mode, { ...env, VITE_SUPABASE_URL: 'https://test.supabase.co' }).url).toBe('https://test.supabase.co')
})
