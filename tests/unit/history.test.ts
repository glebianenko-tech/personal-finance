import { expect,test } from 'vitest'
import { validDetail, validLookups } from '@/features/history/detail'
import { sideLabel, validatePage, type Row } from '@/features/history/api'

const side = { name:'Счёт',amount:'1.0000',currency:'USD',eur:'0.00' }
const row:Row = { id:'11111111-1111-1111-1111-111111111111',type:'expense',category:'Тест',
  date:'2024-02-29',time:'2024-02-29T23:59:59.000001Z',description:null,deleted:false,parent:null,
  incoming:null,outgoing:side }
const next:Row = { ...row,id:'22222222-2222-2222-2222-222222222222',time:'2024-02-29T23:59:59.000000Z' }

test('ordering retains six fractional digits and a valid empty page',() => {
  for (const rows of [[],[row,next],[{ ...row,type:'transfer',category:null,incoming:{ ...side,eur:null } }]]) {
    expect(validatePage({rows,more:false},[])).toEqual({rows,more:false})
  }
})

test.each([
  {id:'invalid'},{parent:'invalid'},{parent:row.id},{category:null},{category:1},{description:false},
  {time:'2024-02-29T23:59:59.000Z'},{time:'2024-02-29T24:00:00.000000Z'},
  {time:'2024-02-30T00:00:00.000000Z'},{date:'2023-02-29'},{date:'2024-2-29'},
  {type:'other'},{type:'income'},{type:'transfer',category:null},{deleted:0},{extra:true},
  {outgoing:null},{incoming:side},{outgoing:{...side,name:null}},{outgoing:{...side,currency:'usd'}},
  {outgoing:{...side,currency:'EUR',eur:null}},
  ...[1,'0.0000','1e3','1.00','-1.0000','01.0000','12345678901234567.0000'].map(amount => ({outgoing:{...side,amount}})),
  ...[0,'1.234','-0.01','NaN','1234567890123456789.00'].map(eur => ({outgoing:{...side,eur}})),
])('reject malformed history row %i',patch => {
  expect(() => validatePage({rows:[{...row,...patch}],more:false},[])).toThrow('invalid_history')
})

test('reject malformed envelopes, duplicates and non-descending page boundaries',() => {
  for (const data of [null,{}, {rows:[],more:0},{rows:[row],more:true},{rows:Array(51).fill(row),more:false},
    {rows:[null],more:false},{rows:[row,row],more:false},{rows:[next,row],more:false},
    {rows:[row,{...next,time:row.time}],more:false}]) {
    expect(() => validatePage(data,[])).toThrow('invalid_history')
  }
  for (const rows of [[row],[{...next,id:row.id}],[{...next,date:'2024-03-01'}]]) {
    expect(() => validatePage({rows,more:false},[row])).toThrow('invalid_history')
  }
})

test('historical amounts preserve precision and distinguish zero from missing',() => {
  const side = { name:'Счёт',amount:'9999999999999999.1234',currency:'USD',eur:'9007199254740993.01' }
  expect(sideLabel(side,'−')).toBe('Счёт · −9 999 999 999 999 999,1234 USD · −9 007 199 254 740 993,01 €')
  expect(sideLabel({ ...side,amount:'0.0100',eur:'0.00' },'+')).toBe('Счёт · +0,01 USD · 0,00 €')
  expect(sideLabel({ ...side,eur:null },'−')).toContain('нет курса')
  expect(sideLabel({ ...side,currency:'EUR',amount:'1.0000',eur:'1.00' },'+')).toBe('Счёт · +1,00 €')
})

test('detail rejects mismatched guards, malformed rates and imprecise amounts',() => {
  const item = { id:row.id,type:'expense',version:2,description:null,operation_date:row.date,
    created_at:row.time,updated_at:row.time,source:'manual',fx_status:'missing',
    from_fx_rate_id:null,to_fx_rate_id:null,category_id:row.id,
    from_account_id:next.id,from_amount:'1.0000',from_amount_eur:null,to_account_id:null,to_amount:null,
    to_amount_eur:null,parent_transaction_id:null,deleted_at:null,deleted_with_parent:false }
  const guard = { id:item.id,version:2,root:item.id,rootVersion:2,fee:null,feeVersion:null }
  const card = { item,guard,references:[{ id:next.id,name:'Test',type:'bank',currency:'USD' }],parent:null,fee:null,events:[],fromRate:null,toRate:null,linked:false }
  expect(validDetail(card,row.id)).toBe(true)
  expect(validDetail(card,next.id)).toBe(false)
  for (const patch of [{ guard:{...guard,version:1} },{ guard:{...guard,fee:next.id} },
    { fromRate:1 },{ events:[{ action:'update',at:'invalid',version:2 }] },{ item:{...item,from_amount:1} },
    { item:{...item,from_amount:'1.00001'} },{ item:{...item,operation_date:'2026-02-29'} }]) {
    expect(validDetail({ ...card,...patch },row.id)).toBe(false)
  }
})

const bank = { id:next.id,name:'Cash',currency:'EUR',type:'bank' }
const loan = { ...bank,id:'33333333-3333-3333-3333-333333333333',name:'Loan',type:'loan' }
const feeId = '44444444-4444-4444-4444-444444444444'
const transfer = { id:row.id,type:'transfer',version:2,description:null,operation_date:row.date,
  created_at:row.time,updated_at:'2024-03-01T10:11:12.123456+00:00',source:'manual',fx_status:'complete',
  from_fx_rate_id:null,to_fx_rate_id:null,category_id:null,from_account_id:bank.id,from_amount:'1.0000',
  from_amount_eur:'1.00',to_account_id:loan.id,to_amount:'1.0000',to_amount_eur:'1.00',
  parent_transaction_id:null,deleted_at:null,deleted_with_parent:false }
const guard = { id:row.id,version:2,root:row.id,rootVersion:2,fee:null,feeVersion:null }
const event = { action:'update',at:transfer.updated_at,version:2 }
const detail = { item:transfer,guard,linked:true,parent:null,fee:null,events:[event],
  references:[bank,loan],fromRate:null,toRate:null }

test('a linked debt transfer retains both stored sides and excludes the loan from editable accounts',() => {
  const snapshot = { name:bank.name,currency_code:'EUR',type:'bank',description:null,institution:null,archived_at:null } as const
  const account = { id:bank.id,balance:'0.00',history:true,opening:null,future:false,snapshot }
  if (!validDetail(detail,row.id)) throw new Error('expected linked detail')
  expect(validLookups(detail,[account],[])).toBe(true)
  expect(validLookups(detail,[],[])).toBe(false)
  expect(validLookups(detail,[account,account],[])).toBe(false)
  expect(validLookups(detail,[{ ...account,snapshot:{ ...snapshot,currency_code:'USD' } }],[])).toBe(false)
  const expense = { ...transfer,type:'expense',category_id:feeId,to_account_id:null,to_amount:null,to_amount_eur:null }
  const card = { ...detail,item:expense,references:[bank] }
  const cat = { id:feeId,name:'Fee',type:'expense',version:1,parent_id:null,archived_at:null }
  if (!validDetail(card,row.id)) throw new Error('expected expense')
  expect(validLookups(card,[account],[cat])).toBe(true)
  expect(validLookups(card,[account],[])).toBe(false)
  expect(validLookups(card,[account],[{ ...cat,type:'income' }])).toBe(false)
})

test('detail requires complete projections, canonical identifiers, calendar timestamps and audit actions',() => {
  for (const part of [detail,guard,transfer,event,bank]) {
    for (const key of Object.keys(part)) {
      const copy = structuredClone(detail)
      const target = part===detail ? copy : part===guard ? copy.guard : part===transfer ? copy.item :
        part===event ? copy.events[0]! : copy.references[0]!
      Reflect.deleteProperty(target,key)
      expect(validDetail(copy,row.id),key).toBe(false)
    }
  }
  const wrong = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA'
  for (const id of ['bad',wrong,'']) {
    expect(validDetail({ ...detail,item:{ ...transfer,id },guard:{ ...guard,id,root:id } },id)).toBe(false)
  }
  for (const patch of [{ extra:1 },{ references:[bank] },{ references:[bank,bank] },
    { references:[bank,{ ...loan,name:' ' }] },{ references:[bank,{ ...loan,currency:'ZZZ' }] },
    { references:[bank,{ ...loan,type:'unknown' }] },{ guard:{ ...guard,feeVersion:1 } },
    ...[{ action:'archive' },{ at:'2026-02-29T00:00:00Z' },{ at:row.date },{ version:0 },{ version:3 }]
      .map(e => ({events:[{ ...event,...e }]})),
    ...[{ source:'web' },{ category_id:feeId },{ deleted_at:'yesterday' },{ created_at:'2024-01-01' },
      { updated_at:'2026-02-30T00:00:00Z' },{ from_account_id:'bad' },{ to_account_id:bank.id },
      { to_amount:'2.0000',to_amount_eur:'2.00' },{ from_amount_eur:'0.00' },{ fx_status:'missing' },
      { from_fx_rate_id:feeId },{ deleted_with_parent:true },{ type:'expense',category_id:'bad' }]
      .map(t => ({ item:{ ...transfer,...t } })),
  ]) expect(validDetail({ ...detail,...patch },row.id)).toBe(false)
})

test('foreign sides require a consistent historical quote or explicit missing valuation',() => {
  const card = { ...detail,references:[bank,{ ...loan,currency:'USD' }],toRate:'0.905000000000',
    item:{ ...transfer,to_amount_eur:'0.91',to_fx_rate_id:feeId } }
  expect(validDetail(card,row.id)).toBe(true)
  for (const toRate of [null,1,'0.000000000000','0.904999999999']) expect(validDetail({ ...card,toRate },row.id)).toBe(false)
  expect(validDetail({ ...card,toRate:null,item:{ ...transfer,fx_status:'partial',to_amount_eur:null } },row.id)).toBe(true)
})

test('fee and parent must agree on membership, date, side and deletion cause',() => {
  const fee = { ...transfer,id:feeId,type:'expense',parent_transaction_id:row.id,category_id:bank.id,
    to_account_id:null,to_amount:null,to_amount_eur:null }
  const pair = { ...detail,linked:false,fee,guard:{ ...guard,fee:feeId,feeVersion:2 } }
  expect(validDetail(pair,row.id)).toBe(true)
  const child = { ...pair,item:fee,parent:transfer,guard:{ ...pair.guard,id:feeId } }
  expect(validDetail(child,feeId)).toBe(true)
  for (const patch of [{ parent_transaction_id:feeId },{ operation_date:'2024-01-01' },
    { deleted_at:row.time },{ category_id:null },{ category_id:'bad' },{ version:3 }])
    expect(validDetail({ ...pair,fee:{ ...fee,...patch } },row.id)).toBe(false)
  expect(validDetail({ ...child,fee:null },feeId)).toBe(false)
  expect(validDetail({ ...child,parent:{ ...transfer,deleted_at:row.time } },feeId)).toBe(false)
  expect(validDetail({ ...child,fee:{ ...fee,description:'other' } },feeId)).toBe(false)
  expect(validDetail({ ...child,item:{ ...fee,deleted_at:row.time,operation_date:'2024-01-01' },
    fee:null,guard:{ ...guard,id:feeId } },feeId)).toBe(true)
})
