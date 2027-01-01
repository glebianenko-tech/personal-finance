import {test,expect} from 'vitest'
import {today} from '@/lib/dateTime'
import {parseFinancialText} from '@/features/text-parser/parse'
import {complete,midnight,invalidDates} from '../../fixtures/text-parser/boundaries'
import {context} from '../../fixtures/text-parser/corpus'
test('a complete date is not a second amount next to a decimal',()=>{
  expect(parseFinancialText('2026-03-01 '+complete.replace('5 евро','€12.50'),context))
    .toMatchObject({status:'recognized',fields:{money:{amount:'12.50'},date:{value:'2026-03-01'}}})
})

test.each(midnight)('Nicosia %s',(instant,local)=>expect(today(new Date(instant))).toBe(local))
test.each(invalidDates)('invalid %s',day=>{
  expect(parseFinancialText(day+' '+complete,context)).toEqual({status:'invalid',errors:['invalid_date']})
})
test.each([
  ['2028-03-01','вчера','2028-02-29'],['2027-03-01','вчера','2027-02-28'],
  ['2027-03-29','вчера','2027-03-28'],['2027-11-01','вчера','2027-10-31'],
  ['2027-12-31','завтра','2028-01-01'],
])('calendar %s %s',(day,word,expected)=>{
  expect(parseFinancialText(word+' '+complete,{...context,today:day})).toMatchObject({
    fields:{date:{source:'relative',value:expected}},status:word==='завтра'?'ambiguous':'recognized',
  })
})
