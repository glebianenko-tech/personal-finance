import { expect,test } from 'vitest'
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
