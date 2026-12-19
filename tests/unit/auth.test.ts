import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { delaySeconds, expired, isOwner, loginError, technicalEmail, unavailable, unconfirmed } from '@/features/auth/login'
import { sessionController } from '@/features/auth/session'

const api = vi.hoisted(() => ({
  signInWithPassword: vi.fn(), getSession: vi.fn(), getUser: vi.fn(), onAuthStateChange: vi.fn(),
}))
const client = vi.hoisted(() => ({ getSupabase: vi.fn(), logout: vi.fn(), storageKey: 'fixture' }))
vi.mock('@/lib/supabase/client', () => client)

it.each(['', 'ab', 'a'.repeat(33), 'x@y', 'abc def', 'тест', 'Kab'])('rejects invalid login %#', name => {
  expect(technicalEmail(name)).toBeNull()
})
it.each(['AbC','A_1-','a'.repeat(32)])('accepts valid login %#', name => {
  expect(technicalEmail(' ' + name + ' ')).toBe(name.toLowerCase() + '@personal-finance.invalid')
})
it('requires a boolean server marker', () => {
  expect(isOwner({ app_metadata: { personal_finance_owner: 'true' } })).toBe(false)
})
it('normalizes errors and caps delay', () => {
  expect(loginError({ status: 400 })).toBe(loginError({ code: 'invalid_credentials' }))
  expect(loginError({ status: 429 })).toMatch(/попыток/)
  expect(loginError({ status: 500 })).toBe(unavailable)
  expect(loginError({ code: 'unknown' })).toBe(unavailable)
  expect([1,2,3,4,5,9].map(delaySeconds)).toEqual([0,0,2,5,15,15])
})

const render = vi.fn()
const unsubscribe = vi.fn()
const owner = { data: { user: { id: 'alice', app_metadata: { personal_finance_owner: true } } } }
const session = { access_token: 'header.' + btoa(JSON.stringify({ sub: 'alice', session_id: crypto.randomUUID() })) + '.test' }
let controller: ReturnType<typeof sessionController>
let notify: (event: string) => void
beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }))
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('localStorage', { getItem: vi.fn(), removeItem: vi.fn() })
  api.onAuthStateChange.mockImplementation(fn => {
    notify = fn
    return { data: { subscription: { unsubscribe } } }
  })
  client.getSupabase.mockReturnValue({ auth: api })
  api.getSession.mockResolvedValue({ data: { session } })
  api.getUser.mockResolvedValue(owner)
  client.logout.mockResolvedValue(true)
  controller = sessionController(render)
})
afterEach(() => {
  controller.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('keeps password whitespace, ignores duplicate submit', async () => {
  const value = ' ' + crypto.randomUUID() + ' '
  api.signInWithPassword.mockResolvedValue({ data: { session, user: owner.data.user } })
  await Promise.all([controller.login('abc', value), controller.login('abc', value)])
  expect(api.signInWithPassword).toHaveBeenCalledTimes(1)
  expect(api.signInWithPassword.mock.calls[0]?.[0].password === value).toBe(true)
  expect(render).toHaveBeenLastCalledWith({ status: 'owner', pin: 'unsupported' })
})
it('does not contact Auth on invalid input', async () => {
  await controller.login('ab', 'x')
  await controller.login('abc', '')
  expect(api.signInWithPassword).not.toHaveBeenCalled()
})
it('starts anonymous without persisted session', async () => {
  api.getSession.mockResolvedValue({ data: { session: null } })
  await controller.verify()
  expect(render).toHaveBeenLastCalledWith({ status: 'login', message: '' })
  expect(api.getUser).not.toHaveBeenCalled()
})
it('expires verified session', async () => {
  controller.start()
  await vi.runAllTimersAsync()
  notify('SIGNED_OUT')
  expect(render).toHaveBeenLastCalledWith({ status: 'login', message: expired })
})
it('keeps the gate closed when validation times out', async () => {
  api.getUser.mockRejectedValue(new Error())
  await controller.verify()
  expect(render).toHaveBeenLastCalledWith({ status: 'blocked', message: unavailable })
  expect(client.logout).not.toHaveBeenCalled()
})
it('refuses another user', async () => {
  api.getUser.mockResolvedValue({ data: { user: { app_metadata: {} } } })
  await controller.verify()
  expect(client.logout).toHaveBeenCalledOnce()
  expect(render).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'owner' }))
})
it('removes session on transport failure', async () => {
  client.logout.mockRejectedValue(new Error())
  await controller.leave()
  expect(localStorage.removeItem).toHaveBeenCalledWith(client.storageKey)
  expect(render).toHaveBeenLastCalledWith({ status: 'login', message: unconfirmed })
})
it('ignores late validation after logout', async () => {
  let resolve!: (value: typeof owner) => void
  api.getUser.mockReturnValue(new Promise<typeof owner>(done => { resolve = done }))
  const pending = controller.verify()
  await vi.advanceTimersByTimeAsync(0)
  await controller.leave()
  resolve(owner)
  await pending
  expect(render).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'owner' }))
})
it('coalesces repeated SDK events and disposes subscription on remount', async () => {
  controller.start()
  controller.stop()
  controller = sessionController(render)
  controller.start()
  await vi.runAllTimersAsync()
  expect(unsubscribe).toHaveBeenCalledOnce()
  api.getUser.mockClear()
  notify('SIGNED_IN')
  notify('TOKEN_REFRESHED')
  await vi.runAllTimersAsync()
  expect(api.getUser).toHaveBeenCalledOnce()
})
it('does not expose configuration exceptions', () => {
  client.getSupabase.mockImplementation(() => { throw new Error('details') })
  controller.start()
  expect(render).toHaveBeenCalledWith({ status: 'config', message: expect.not.stringContaining('details') })
})
