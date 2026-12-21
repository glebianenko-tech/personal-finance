import { expect,it } from 'vitest'
import { decimal, money, templates } from '@/features/accounts/model'
import { displayDate, displayTimestamp, formatDateInput, parseDate, today } from '@/lib/dateTime'
import { validAccount } from '@/features/accounts/api'

it('offers eight distinct templates, all without balances',() => {
  expect(new Set(templates.map(t => t.name + t.currency_code)).size).toBe(8)
  for (const t of templates) expect(t).not.toHaveProperty('amount')
})

it.each(['','-','NaN','Infinity','1e2','1.00001','-0.001','10000000000000000','1,0,2','--2'])(
  'rejects invalid opening %s', value => expect(decimal(value)).toBeNull())

it('handles signed decimal strings without loss',() => {
  expect(decimal('-9999999999999999,99')).toBe('-9999999999999999.99')
  expect(decimal('9999999999999999.99')).toBe('9999999999999999.99')
  expect(decimal('0')).toBe('0')
  expect(decimal('0,01')).toBe('0.01')
  expect(money('-9999999999999999.99','EUR')).toBe('−9 999 999 999 999 999,99 €')
  expect(money('10000000000000000.00','RUB')).toBe('10 000 000 000 000 000,00 RUB')
})

it('rejects numeric JSON even in nested amounts',() => {
  const item = { id:'test',snapshot:{ ...templates[0],archived_at:null },balance:'0.00',
    history:false,future:false,opening:null }
  expect(validAccount(item)).toBe(true)
  expect(validAccount({ ...item,balance:0 })).toBe(false)
  expect(validAccount({ ...item,opening:{ date:'2026-01-01',amount:'1.00',eur:1 } })).toBe(false)
})

it('uses the Nicosia day in winter and summer',() => {
  expect(today(new Date('2026-01-01T21:59:59Z'))).toBe('2026-01-01')
  expect(today(new Date('2026-01-01T22:00:00Z'))).toBe('2026-01-02')
  expect(today(new Date('2026-07-01T21:00:00Z'))).toBe('2026-07-02')
})

it('round trips a leap day and uses a 24-hour Nicosia clock',() => {
  expect(parseDate(formatDateInput('29022024'))).toBe('2024-02-29')
  expect(displayDate('2024-02-29')).toBe('29.02.2024')
  expect(displayTimestamp('2026-01-01T22:05:00Z')).toBe('02.01.2026 00:05')
  expect(displayTimestamp('2026-07-01T20:59:00Z')).toBe('01.07.2026 23:59')
})

it.each(['29.02.2025','31.04.2026','01.13.2026','01.01.0000','2026-12-01','12/31/2026','1.2.2026'])(
  'rejects invalid date %s', value => expect(parseDate(value)).toBeNull())
