export type Config = { secret: string; environment: string; url: string; key: string }
const endpoint = 'https://open.er-api.com/v6/latest/EUR'
const encoder = new TextEncoder()

async function authorize(req: Request, config: Config) {
  const id = req.headers.get('x-fx-id') ?? ''
  const time = req.headers.get('x-fx-time') ?? ''
  const signature = req.headers.get('x-fx-signature') ?? ''
  const url = new URL(req.url)
  // The gateway can strip the /functions/v1 prefix. pg_net encodes its empty object as {}.
  if (!config.environment || config.secret.length < 32 || !config.key || !config.url ||
    req.method !== 'POST' || !['/refresh-fx','/functions/v1/refresh-fx'].includes(url.pathname) ||
    url.search || !/^[0-9a-f-]{36}$/.test(id) || !/^\d{10}$/.test(time) ||
    Math.abs(Date.now()/1000 - Number(time)) > 300 || !/^[a-f0-9]{64}$/.test(signature)) return null
  const key = await crypto.subtle.importKey('raw',encoder.encode(config.secret),
    { name:'HMAC', hash:'SHA-256' },false,['verify'])
  const bytes = Uint8Array.from(signature.match(/../g)!, pair => parseInt(pair,16))
  const message = ['POST','/refresh-fx',config.environment,time,id,'{}'].join('\n')
  if (!await crypto.subtle.verify('HMAC',key,bytes,encoder.encode(message))) return null
  const length = req.headers.get('content-length')
  if (!req.body || (length !== null && length !== '2')) return null
  const reader = req.body.getReader()
  let offset = 0
  while (true) {
    const { done,value } = await reader.read()
    if (done) return offset === 2 ? id : null
    // Compare the signed literal byte by byte, including across chunk boundaries.
    if (offset+value.length > 2 || value.some((byte,i) => byte !== '{}'.charCodeAt(offset+i))) {
      await reader.cancel()
      return null
    }
    offset += value.length
  }
}

async function download(http: typeof fetch) {
  const response = await http(endpoint,{ redirect:'error', signal:AbortSignal.timeout(10000) })
  if (!response.ok) return { body:null, failure:response.status === 429 ? 'http_429' : 'http_error' }
  if (!response.body || !/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) {
    return { body:null, failure:'invalid_response' }
  }
  const bytes = new Uint8Array(65536)
  const reader = response.body.getReader()
  let used = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    if (used + value.length > bytes.length) {
      await reader.cancel()
      return { body:null,failure:'invalid_response' }
    }
    bytes.set(value,used)
    used += value.length
  }
  // SQL checks duplicate keys and parses raw decimal literals before any numeric coercion.
  const body = new TextDecoder('utf-8',{ fatal:true }).decode(bytes.subarray(0,used))
  return body.includes('\0') ? { body:null,failure:'invalid_response' } : { body,failure:null }
}

export async function refresh(req: Request, config: Config, http: typeof fetch = fetch) {
  const reply = (status: number, outcome: string) => Response.json({ outcome },
    { status, headers:{ 'Cache-Control':'no-store' } })
  try {
    const run_id = await authorize(req,config)
    if (!run_id) return reply(403,'denied')
    async function rpc(action: string, args: object) {
      const response = await http(config.url+'/rest/v1/rpc/'+action,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{ apikey:config.key, 'Content-Type':'application/json',
          ...(config.key.startsWith('eyJ') ? { Authorization:'Bearer '+config.key } : {}) },
        body:JSON.stringify(args),
      })
      if (!response.ok) throw new Error('rpc')
      return response.json()
    }
    if (await rpc('claim_fx_run',{ run_id }) !== true) return reply(409,'unavailable')
    const result = await download(http).catch(error => ({
      body:null, failure:error?.name === 'TimeoutError' ? 'timeout' : 'network',
    }))
    const finish = () => rpc('finish_fx_run',{ run_id,...result })
    const outcome = await finish().catch(finish)
    return reply(outcome === 'success' ? 200 : 502,outcome)
  } catch {
    return reply(503,'unconfirmed')
  }
}
