import {expect,test} from 'vitest'
import {parseFinancialText} from '@/features/text-parser/parse'
import {context} from '../../fixtures/text-parser/corpus'
import {complete} from '../../fixtures/text-parser/boundaries'
const accounts=' со счёта «А» на счёт «Б»'
const parse=(s:string)=>parseFinancialText(s,context)
const tail=' с карты «А», категория «Кафе»'
const expense='Потратил 5 евро'+tail
test.each([
  ['AR-021-06 comma','Потратил 5, евро'+tail,'invalid'],
  ['AR-021-06 period','Потратил 5. евро'+tail,'invalid'],
  ['AR-021-07 repeated amounts','Перевёл 5 евро 5 евро'+accounts,'ambiguous'],
  ['AR-021-08 никогда',expense+' никогда','ambiguous'],
  ['AR-021-08 отнюдь',expense+' отнюдь','ambiguous'],
  ['AR-021-08 я я',expense+' я я','ambiguous'],
  ['AR-021-09 redundant fraction','Потратил 12.00 евро 50 центов'+tail,'invalid'],
] as const)('review probe %s',(_,input,status)=>{
  expect(parse(input).status).toBe(status)
})
test.each(['5, €','5.€','5,₽','5. USD','1 005, евро','12,5. евро','12.. евро','5, 50 евро'])(
  'AR-021-06 malformed numeric tail %s',raw=>{
    expect(parse('Потратил '+raw+tail)).toStrictEqual({status:'invalid',errors:['invalid_amount']})
  })
test.each(['5 евро.','5 евро,','5 EUR!','5 €.','5,00 евро.','5.00 евро,'])(
  'AR-021-06 punctuation outside the number %s',raw=>{
    expect(parse('Потратил '+raw+tail)).toMatchObject({status:'recognized',fields:{money:{amount:'5.00'}}})
  })
test.each([
  'Перевёл 5 евро 5 евро'+accounts,
  'Перевёл 5 евро'+accounts+' 5 евро',
  'Перевёл 5 евро или 5 евро'+accounts,
  'Перевёл на 5 евро 5 евро'+accounts,
  'Перевёл 5 евро 5 евро на'+accounts,
  'Перевёл 5 евро на на 5 евро'+accounts,
  'Перевёл 5 евро на обед 5 евро'+accounts,
  'Перевёл 5 евро на описание «второй платёж» 5 евро'+accounts,
  'Перевёл 5 евро 5 евро'+accounts+' описание «на»',
])('AR-021-07 no monetary link %#',input=>{
  const result=parse(input)
  expect(result).toMatchObject({status:'ambiguous',reasons:expect.arrayContaining(['multiple_amounts'])})
  expect(result).not.toHaveProperty('fields.money')
})
test.each([
  ['5 евро','5.00','EUR'],['5 евро на 5,00 EUR','5.00','EUR'],['пять евро на 5 евро','5.00','EUR'],
  ['5 евро 50 центов на 5.50 EUR','5.50','EUR'],['$5 на $5','5.00','USD'],['5 ₽ на ₽5','5.00','RUB'],
] as const)(
  'AR-021-07 explicit or single amount %s',(raw,amount,currency)=>{
    expect(parse('Перевёл '+raw+accounts)).toMatchObject({status:'recognized',fields:{intent:'transfer',
      money:{amount,currency}}})
  })
test.each(['никогда','отнюдь','я','я я','наверное','возможно','если','не','никогда не','отнюдь не','вроде бы','предположим'])(
  'AR-021-08 unconsumed factuality signal %s',fragment=>{
    for (const input of [expense+' '+fragment,'Потратил '+fragment+' 5 евро'+tail,'Потратил 5 '+fragment+' евро'+tail])
      expect(parse(input).status).not.toBe('recognized')
  })
test.each(['Я я '+expense,'Я '+expense+' я','Я вчера я '+expense,'Отнюдь '+expense,'Никогда '+expense,
  'Потратил 5 евро за'+tail,'Потратил на 5 евро'+tail])('AR-021-08 malformed construction %#',input=>{
  expect(parse(input)).toMatchObject({status:'ambiguous',reasons:expect.arrayContaining(['factuality_unclear'])})
})
test.each(['Я потратил 5 евро','Я вчера потратил 5 евро','Вчера я потратила 5 евро','Купил кофе за 5 евро','Потратил 5 евро на кофе',
  'Потратил 5 евро описание «я я никогда отнюдь»'])('AR-021-08 supported construction %s',raw=>{
  expect(parse(raw+tail)).toMatchObject({status:'recognized',fields:{intent:'expense'}})
})
test.each(['31.12.2026,','2026-12-31.','31 декабря 2026,'])('AR-021-06 date punctuation %s',day=>{
  expect(parse(day+' '+expense)).toMatchObject({status:'recognized',fields:{date:{value:'2026-12-31'}}})
})
test.each(['12.00 евро 50 центов','12,00 евро пять центов','12,0 евро 0 центов','12.50 евро 50 центов',
  '12.00 USD 1 цент','12,00 рублей 50 копеек','1 012,00 рублей 1 копейка','0.00 евро 1 цент'])(
  'AR-021-09 no second fraction %s',raw=>{
    expect(parse('Потратил '+raw+tail)).toStrictEqual({status:'invalid',errors:['invalid_amount']})
  })
test.each([['12 евро 50 центов','12.50'],['12.00 евро','12.00'],['двенадцать евро пять центов','12.05'],
  ['12 рублей 7 копеек','12.07'],['12 долларов 0 центов','12.00']] as const)(
  'AR-021-09 one representation %s',(raw,amount)=>{
    expect(parse('Потратил '+raw+tail)).toMatchObject({status:'recognized',fields:{money:{amount}}})
  })
test.each(['Потратил 2,5 тысячи рублей','Купил 2 кофе за 8 евро'])('bounded conversational grammar %s',raw=>{
  expect(parse(raw+' с карты «А», категория «Кафе»')).toMatchObject({status:'recognized',
    fields:{money:{amount:raw.includes('кофе')?'8.00':'2500.00'}}})
})
test('paired amounts and roles',()=>{
  expect(parse('Перевёл 5 евро на 5 EUR'+accounts)).toMatchObject({status:'recognized'})
  expect(parse('Перевёл 5 евро на 6 EUR'+accounts)).toEqual({status:'invalid',errors:['inconsistent_transfer']})
  expect(parse('Обменял 10 евро на доллары'+accounts)).toMatchObject({status:'ambiguous',missing:['destinationAmount']})
  expect(parse('Перевёл 5 евро'+accounts.replace('Б','А'))).toMatchObject({status:'ambiguous',reasons:['unclear_direction']})
  expect(parse('Обменял 5 евро на 7 евро'+accounts)).toMatchObject({status:'ambiguous'})
})
test.each(['вчера сегодня','вчера 01.01.2026','или 12 евро','и получил 90 евро','послезавтра','завтра','никогда не','вроде бы'])('no forced choice %s',extra=>{
  expect(parse(complete+' '+extra).status).not.toBe('recognized')
})
