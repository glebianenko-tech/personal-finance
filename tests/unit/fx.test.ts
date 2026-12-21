import { expect, it } from 'vitest'
import { createHmac, randomUUID } from 'node:crypto'
import { rateInput, validOverview } from '@/features/fx/api'
import { refresh } from '../../supabase/functions/refresh-fx/handler'
import { accountData } from '../e2e/fx'

it('accepts exact decimal strings only', () => {
  expect(rateInput('999999999999,999999999999')).toBe('999999999999.999999999999')
  expect(rateInput('0.000000000001')).toBe('0.000000000001')
  for (const q of ['','0','0.000','-1','1e2','Infinity','12,3,4','1.0000000000001','1000000000000']) {
    expect(rateInput(q)).toBeNull()
  }
  const empty = accountData([])
  expect(validOverview(empty)).toBe(true)
  expect(validOverview({ ...empty,total:0 })).toBe(false)
  const quote = { id:'test',date:'2026-01-01',value:1,source:'manual',received:'2026-01-01T00:00:00Z' }
  expect(validOverview({ ...empty,rates:{ ...empty.rates,USD:{ quote,stale:false } } })).toBe(false)
})

const config = { environment:'test',secret:randomUUID(),url:'https://test.invalid', key:randomUUID() }
const id = randomUUID()
function request(time = String(Math.floor(Date.now()/1000)), environment='test', body='{}') {
  const signature = createHmac('sha256',config.secret).update(['POST','/refresh-fx',environment,time,id,'{}'].join('\n')).digest('hex')
  return new Request(config.url+'/refresh-fx',{ method:'POST',body,headers:{
    'x-fx-id':id,'x-fx-time':time,'x-fx-signature':signature,'Content-Length':'2',
  } })
}

it('accepts a signed request without Content-Length and enforces the actual byte limit',async () => {
  const req = request()
  req.headers.delete('Content-Length')
  const calls:string[] = []
  const http:typeof fetch = async url => {
    calls.push(String(url))
    if (String(url).endsWith('claim_fx_run')) return Response.json(true)
    if (String(url).endsWith('finish_fx_run')) return Response.json('success')
    return Response.json({})
  }
  expect(req.headers.has('content-length')).toBe(false)
  expect((await refresh(req,config,http)).status).toBe(200)
  expect(calls).toHaveLength(3)
  for (const body of ['','{','[]','{} ','{}'.repeat(5000)]) {
    const bad = request(undefined,'test',body)
    bad.headers.delete('content-length')
    expect((await refresh(bad,config,http)).status).toBe(403)
  }
  expect(calls).toHaveLength(3)
})

it('rejects expired, modified and cross-environment requests before any RPC',async () => {
  let calls = 0
  for (const req of [request('1000000000'),request(undefined,'other'),request(undefined,'test','[]')]) {
    expect((await refresh(req,config,async () => { calls++; return Response.json(true) })).status).toBe(403)
  }
  expect(calls).toBe(0)
})

it('only the claim winner downloads, preserving all digits and retrying only the receipt',async () => {
  let claims=0
  let downloads=0
  const receipts:string[]=[]
  const raw='{"rates":{"USD":1.123456789012345678,"RUB":100}}'
  const http:typeof fetch = async (url,options) => {
    if (String(url).endsWith('claim_fx_run')) return Response.json(++claims===1)
    if (String(url).endsWith('finish_fx_run')) {
      receipts.push(String(options?.body))
      if (receipts.length===1) throw new Error('dropped')
      return Response.json('success')
    }
    downloads++
    expect(url).toBe('https://open.er-api.com/v6/latest/EUR')
    expect(options?.headers).toBeUndefined()
    expect(options?.redirect).toBe('error')
    return new Response(raw,{ headers:{'Content-Type':'application/json'} })
  }
  const replies=await Promise.all([refresh(request(),config,http),refresh(request(),config,http)])
  expect(replies.map(r=>r.status).sort()).toEqual([200,409])
  expect(downloads).toBe(1)
  expect(receipts).toHaveLength(2)
  expect(receipts[0]).toBe(receipts[1])
  expect(JSON.parse(receipts[0]!).body).toBe(raw)
})

it.each(['timeout','network','http_429','http_error','invalid_response'])('records %s without provider data',async failure => {
  let receipt
  const result=await refresh(request(),config,async (url,options) => {
    if (String(url).endsWith('claim_fx_run')) return Response.json(true)
    if (String(url).endsWith('finish_fx_run')) {
      receipt=JSON.parse(String(options?.body))
      return Response.json(failure)
    }
    if (failure==='timeout') throw new DOMException('timeout','TimeoutError')
    if (failure==='network') throw new Error('network')
    if (failure==='invalid_response') return Response.json('x'.repeat(65536))
    return new Response('',{ status:failure==='http_429' ? 429 : 503 })
  })
  expect(result.status).toBe(502)
  expect(receipt).toEqual({ run_id:id,body:null,failure })
})
