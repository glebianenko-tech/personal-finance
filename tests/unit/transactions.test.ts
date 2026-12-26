import { expect, it } from 'vitest'
import { positiveAmount, validReceipt } from '@/features/transactions/api'

it('accepts only positive exact currency strings',() => {
  expect(positiveAmount(' 9999999999999999,99 ')).toBe('9999999999999999.99')
  expect(positiveAmount('0,01')).toBe('0.01')
  for (const value of ['','0','0.00','-1','1e2','1.001','10000000000000000','NaN','Infinity']) {
    expect(positiveAmount(value)).toBeNull()
  }
})

it('requires a saved result and exact strings even during recovery',() => {
  const saved = { manual_transaction:'saved',id:'a',account:'b',currency:'USD',date:'2026-01-02',
    amount:'1.00',type:'expense',eur:null }
  expect(validReceipt(saved)).toBe(true)
  expect(validReceipt({ ...saved,eur:'0.00' })).toBe(true)
  for (const patch of [{ amount:1 },{ eur:0 },{ type:'transfer' },{ manual_transaction:'not_saved' }]) {
    expect(validReceipt({ ...saved,...patch })).toBe(false)
  }
})
