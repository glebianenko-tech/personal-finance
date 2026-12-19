import { expect, it } from 'vitest'
import { derivePin, sessionKey, validPin } from '@/features/auth/pin'

it.each(['', '123', '12345', '12 3', '１２３４', '123x', '1234\n'])('rejects invalid PIN format %#', value => {
  expect(validPin(value)).toBe(false)
})
it('uses all four digits and a per-enrollment salt', async () => {
  const value = '0' + crypto.getRandomValues(new Uint16Array(1))[0]!.toString().padStart(3, '0').slice(-3)
  expect(validPin(value)).toBe(true)
  const salt = crypto.randomUUID()
  const key = await derivePin(value, salt)
  expect(key.length).toBe(44)
  expect(await derivePin(value, salt)).toBe(key)
  expect(await derivePin(value, crypto.randomUUID())).not.toBe(key)
})
it('binds records to the verified user and the stable session claim', () => {
  const token = (id: string) => 'x.' + btoa(JSON.stringify({ sub: 'one', session_id: id })) + '.test'
  const first = token(crypto.randomUUID())
  expect(sessionKey(first, 'one')).not.toBe(sessionKey(token(crypto.randomUUID()), 'one'))
  expect(() => sessionKey(first, 'other')).toThrow()
  expect(() => sessionKey(token(''), 'one')).toThrow()
})
