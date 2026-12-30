import { expect, it } from 'vitest'
import { validChange, netChange, positiveAmount, validAdjustment, validReceipt, type Entry } from '@/features/transactions/api'

const source = '10000000-0000-4000-8000-000000000001'
const destination = '10000000-0000-4000-8000-000000000002'
const transferId = '10000000-0000-4000-8000-000000000003'
const feeId = '10000000-0000-4000-8000-000000000004'

it('accepts only positive exact currency strings',() => {
  expect(positiveAmount(' 9999999999999999,99 ')).toBe('9999999999999999.99')
  expect(positiveAmount('0,01')).toBe('0.01')
  for (const value of ['','0','0.00','-1','1e2','1.001','10000000000000000','NaN','Infinity']) {
    expect(positiveAmount(value)).toBeNull()
  }
})

it('requires a saved result and exact strings even during recovery',() => {
  const saved = { manual_transaction:'saved',id:transferId,account:source,currency:'USD',date:'2026-01-02',
    amount:'1.00',type:'expense',eur:null }
  expect(validReceipt(saved)).toBe(true)
  expect(validReceipt({ ...saved,eur:'0.00' })).toBe(true)
  for (const patch of [{ amount:1 },{ eur:0 },{ type:'transfer' },{ manual_transaction:'not_saved' }]) {
    expect(validReceipt({ ...saved,...patch })).toBe(false)
  }
})

it('previews exact signed deltas including a fee greater than the credit',() => {
  expect(netChange('9999999999999999.99','0.01',true)).toBe('-10000000000000000.00')
  expect(netChange('1080','3',false)).toBe('1077.00')
  expect(netChange('1.1','1.11',false)).toBe('-0.01')
  expect(netChange('1','1',false)).toBe('0.00')
})

it('validates both sides and the optional fee during recovery',() => {
  const fee = { id:feeId,account:destination,currency:'USD',amount:'3.00',eur:null }
  const saved = { manual_transaction:'saved',type:'transfer',id:transferId,date:'2026-01-02',
    account:source,amount:'1000.00',currency:'EUR',eur:'1000.00',
    toAccount:destination,toAmount:'1080.00',toCurrency:'USD',toEur:null,fee }
  expect(validReceipt(saved)).toBe(true)
  expect(validReceipt({ ...saved,fee:null })).toBe(true)
  const expected = { name:'Source',type:'bank',currency_code:'EUR',institution:null,description:null,archived_at:null } as const
  const command:Entry = { owner:'owner',type:'transfer',account:source,expected,amount:'1000',date:saved.date,
    description:null,toAccount:destination,toAmount:'1080.0',toExpected:{ ...expected,currency_code:'USD' },
    fee:{ account:destination,amount:'3',category:'expense',version:1 } }
  expect(validReceipt(saved,command)).toBe(true)
  expect(validReceipt({ ...saved,fee:null },{ ...command,fee:null })).toBe(true)
  const valued = { ...saved,toEur:'540.00',fee:{ ...fee,eur:'1.50' } }
  expect(validReceipt(valued,command)).toBe(true)
  expect(validReceipt({ ...saved,toAmount:'0.01',toEur:'0.00',fee:null })).toBe(true)
  expect(validReceipt({ ...saved,toAmount:'0.01',toEur:'999999999999999999.99',fee:null })).toBe(false)
  expect(validReceipt({ ...saved,toAmount:'9007199254740993.01',toEur:'0.00',fee:null })).toBe(false)
  expect(validReceipt({ ...saved,toAmount:'9007199254740993.01',toEur:'9007199254740993.01',fee:null })).toBe(true)
  expect(validReceipt({ ...valued,fee:{ ...fee,eur:'1.51' } })).toBe(false)
  expect(validReceipt({ ...saved,date:'2024-02-29' })).toBe(true)
  for (const patch of [{ date:'2026-02-29' },{ date:'0000-01-01' },{ id:'t' },{ eur:null },{ eur:'999.99' },
    { toCurrency:'GBP' },{ type:'expense' },{ amount:'0.00' },{ toAmount:'1.234' },{ fee:{ ...fee,id:'' } },
    { toEur:'0.00' },{ fee:{ ...fee,eur:'0.00' } },{ toEur:'1000000000000000000.00',fee:null }]) {
    expect(validReceipt({ ...saved,...patch })).toBe(false)
  }
  for (const patch of [{ fee:null },{ date:'2026-01-03' },{ toAmount:'1081.00' },{ account:feeId },
    { amount:'1000.01',eur:'1000.01' },{ toCurrency:'RUB',fee:{ ...fee,currency:'RUB' } },
    { fee:{ ...fee,amount:'3.01' } },{ fee:{ ...fee,account:source,currency:'EUR',eur:'3.00' } }]) {
    expect(validReceipt({ ...saved,...patch },command)).toBe(false)
  }
  for (const patch of [{ toAmount:1080 },{ toEur:1 },{ toAccount:source },{ toCurrency:'EUR' },
    { fee:undefined },{ fee:{ ...fee,id:transferId } },{ fee:{ ...fee,account:feeId } },{ fee:{ ...fee,amount:3 } }]) {
    expect(validReceipt({ ...saved,...patch })).toBe(false)
  }
})

it('checks signed reconciliation receipts beyond safe integer precision and rejects false zero results',() => {
  const preview = { today:'2026-03-01',revision:'a'.repeat(64),balance:'9999999999999999.99',difference:'-0.01',eur:'0.01' }
  const r = { type:'adjustment',account:source,currency:'EUR',date:'2026-02-28',manual_transaction:'saved',
    id:transferId,actual:'9999999999999999.98',preview }
  expect(validAdjustment(r)).toBe(true)
  for (const patch of [{ id:null },{ date:'2026-03-02' },{ actual:1 },{ actual:'9999999999999999.97' },
    { preview:{ ...preview,difference:'0.01' } },{ preview:{ ...preview,eur:null } },{ preview:{ ...preview,revision:'' } },
    { manual_transaction:'unchanged' },{ extra:true }]) expect(validAdjustment({ ...r,...patch })).toBe(false)
  const zero = { ...r,actual:preview.balance,preview:{ ...preview,difference:'0.00',eur:'0.00' } }
  expect(validAdjustment(zero)).toBe(false)
  expect(validAdjustment({ ...zero,id:null,manual_transaction:'unchanged' })).toBe(true)
})

it('binds lifecycle confirmations to action, target and next version, including recovery',() => {
  const receipt = { manual_transaction:'changed',type:'lifecycle',action:'delete',id:transferId,version:4 }
  const command = { owner:source,type:'lifecycle',action:'delete',changes:null,
    guard:{ id:transferId,version:3,root:transferId,rootVersion:3,fee:feeId,feeVersion:1 } } as const
  expect(validChange(receipt,command)).toBe(true)
  expect(validChange(receipt)).toBe(true)
  for (const patch of [{ action:'create' },{ id:null },{ version:1 },{ version:3.5 },{ version:'4' },
    { extra:true },{ manual_transaction:'saved' },{ type:'income' }]) {
    expect(validChange({ ...receipt,...patch })).toBe(false)
  }
  for (const patch of [{ action:'restore' },{ id:feeId },{ version:5 }]) {
    expect(validChange({ ...receipt,...patch },command)).toBe(false)
  }
})
