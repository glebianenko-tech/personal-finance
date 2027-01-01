import {test,expect} from 'vitest'
import type {Command,Entry} from '@/features/transactions/api'
import type {ParseResult} from '@/features/text-parser/contract'
import {parseFinancialText} from '@/features/text-parser/parse'
import {context} from '../../fixtures/text-parser/corpus'
import {complete} from '../../fixtures/text-parser/boundaries'

function contract(r:ParseResult) {
  // @ts-expect-error no parser result is an Entry
  const entry:Entry=r
  // @ts-expect-error no parser result is a Command
  const command:Command=r
  if (r.status==='recognized') {
    // @ts-expect-error mentions cannot stand in for resolved accounts
    const resolved:Entry=r.fields
    // @ts-expect-error complete fields cannot authorize a command
    const submit:Command=r.fields
    return [entry,command,resolved,submit]
  }
  return []
}
test('isolated parser, deterministic result and type-level exclusions',()=>{
  const files=import.meta.glob('../../../src/features/text-parser/*.ts',{query:'?raw',import:'default',eager:true})
  expect(Object.keys(files)).toHaveLength(9)
  for(const body of Object.values(files)) {
    expect(body).not.toMatch(/supabase|transactions\/|fetch\(|console\.|Storage|indexedDB|BroadcastChannel|Date\.now|new Date\(\)|Math\.random|parseFloat|parseInt|toFixed|\bNumber\(/)
  }
  const first=parseFinancialText(complete,Object.freeze(context))
  expect(typeof contract).toBe('function')
  expect(first).toStrictEqual(parseFinancialText(complete,context))
  expect(first.status).toBe('recognized')
  expect(JSON.stringify(first)).not.toMatch(/"id"|"owner"|"version"|"key"|"input"/)
})
