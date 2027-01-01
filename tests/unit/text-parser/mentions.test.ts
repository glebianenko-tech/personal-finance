import {test,expect} from 'vitest'
import {parseFinancialText} from '@/features/text-parser/parse'
import {context} from '../../fixtures/text-parser/corpus'
import {complete} from '../../fixtures/text-parser/boundaries'
test.each(['«»','«вложено «имя»»','"открыто','« »','«имя"','»'])('invalid quoted value %#',value=>{
  expect(parseFinancialText(complete+' описание '+value,context)).toEqual({status:'invalid',errors:['invalid_quoted_field']})
})
test.each(['«','"'])('UTF-16 offsets after emoji and ё %s',q=>{
  const input='описание «ёж 🙂» '+complete.replace('«А»',q+'Долг? 5 евро'+(q==='«'?'»':q))
  const r=parseFinancialText(input,context)
  if (r.status!=='recognized') throw Error('unrecognized')
  const {start,end,text}=r.fields.account
  expect(input.slice(start,end)).toBe('Долг? 5 евро')
  expect(text).toBe(input.slice(start,end))
})
test.each([' описание «А» описание «Б»',' категория «В»',' с карты «Г»',' «завтра»',' описание «А» не'])('extra field %s',suffix=>{
  expect(parseFinancialText(complete+suffix,context).status).not.toBe('recognized')
})
