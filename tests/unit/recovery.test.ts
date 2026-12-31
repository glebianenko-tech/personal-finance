import { describe,expect,it } from 'vitest'
import { initKey,validMarkers } from '@/features/transactions/recovery'

const key='01234567-89ab-cdef-0123-456789abcdef'
const manual={key,family:'manual'}

describe('DEV-020 recovery metadata',()=>{
  it('only accepts exact versioned slot contents, including distinct imported keys',()=>{
    for (const family of ['account','fx','manual','category']) {
      expect(validMarkers([{family,key}])).toBe(true)
      expect(validMarkers([{family,key},{...manual,key:crypto.randomUUID()}])).toBe(true)
    }
    expect(validMarkers([{family:'initialization',key:initKey}])).toBe(true)
  })
  it('rejects corrupt records, reserved keys, command payloads and multiple active writers',()=>{
    for (const value of [null,{},[],Array(1),[null],[manual,manual],[{...manual,key:initKey}],
      [{family:'initialization',key}],[{family:'other',key}],[{...manual,key:'broken'}],
      [manual,{family:'fx',key:crypto.randomUUID()}]]) expect(validMarkers(value)).toBe(false)
    for (const field of ['account','transaction','receipt','payload','hash','token','owner','pin','amount','description']) {
      expect(validMarkers([{...manual,[field]:'forbidden'}])).toBe(false)
    }
  })
})
