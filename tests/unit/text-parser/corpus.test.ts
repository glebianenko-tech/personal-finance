import {expect,test} from 'vitest'
import {parseFinancialText} from '@/features/text-parser/parse'
import {corpus} from '../../fixtures/text-parser/corpus'

test('275 distinct messages, frozen reference sizes, all cases attributed',()=>{
  const sizes={EXP:30,INC:24,TRF:20,EXC:16,WRD:30,AMT:24,DAT:24,AMB:30,UNS:22,ADV:20,F:13,G:8,V:7,Q:7}
  expect(corpus).toHaveLength(275)
  for(const [group,count] of Object.entries(sizes)) expect(corpus.filter(c=>c.id.startsWith(group))).toHaveLength(count)
  expect(new Set(corpus.map(c=>c.id)).size).toBe(275)
  expect(new Set(corpus.map(c=>c.input.toLowerCase().replaceAll('ё','е').trim().replace(/\s+/g,' '))).size).toBe(275)
  expect(corpus.every(c=>c.ac && c.expected)).toBe(true)
})
test.each(corpus)('$id',({input,context,expected})=>{
  expect(parseFinancialText(input,context)).toStrictEqual(expected)
})
