import {test,expect} from 'vitest'
import {parseFinancialText} from '@/features/text-parser/parse'
import {context} from '../../fixtures/text-parser/corpus'
import {complete,adjacent} from '../../fixtures/text-parser/boundaries'
const parse=(s:string)=>parseFinancialText(s,context)
for (const [limit,error,make] of [
  [1000,'input_too_long',(n:number)=>complete.padEnd(n)],
  [128,'too_many_tokens',(n:number)=>'слово '.repeat(n)],
  [24,'number_too_long',(n:number)=>'один '.repeat(n)],
  [100,'mention_too_long',(n:number)=>complete.replace('«А»','«'+'а'.repeat(n)+'»')],
  [500,'description_too_long',(n:number)=>complete+' описание «'+'я'.repeat(n)+'»'],
  [8,'too_many_amounts',(n:number)=>'Потратил '+'1 € '.repeat(n)],
  [4,'too_many_dates',(n:number)=>complete+' вчера'.repeat(n)],
] as const) test.each(adjacent(limit))(error+' %i',n=>{
  const r=parse(make(n))
  if (n>limit) expect(r).toEqual({status:'invalid',errors:[error]})
  else expect(r.status==='invalid' && r.errors.includes(error)).toBe(false)
})
test.each(['',' ','\u0000','\u200B','\u202e','\uD800','9'.repeat(100000),'«','а'.repeat(999),
  '9,'.repeat(490),'1.'.repeat(499),'1'.repeat(999),'2 + 3','1..','1,0,9','1e+9','- 1','3/5',
  '3 00','9_999','<script>alert(1)</script>','«не потратил»','eвро','8'.repeat(900)+'€',
])('reject malformed %#',raw=>{
  expect(parse(raw).status).not.toBe('recognized')
})
test('bounded adversarial scans',()=>{
  for (let i=0;i<1000;i++) {
    expect(parse(' '.repeat(960)+'9,'.repeat(20)).status).toBe('invalid')
  }
},5000)
