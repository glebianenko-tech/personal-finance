import { getSupabase } from '@/lib/supabase/client'
import { isOwner } from '@/features/auth/login'
import { sessionKey } from '@/features/auth/pin'

const store = 'personal-finance.recovery.v1'
const initialized = new WeakSet<object>()
export const initKey = '7017fe07-f777-45af-82a4-4f281feaa871'
export const blocked = 'Запись заблокирована. Проверьте незавершённый запрос в разделе «Внести» и доступ к хранилищу браузера.'
export type Family = 'manual'|'account'|'category'|'fx'|'initialization'
type Marker = { key:string; family:Family }
type Ticket = Marker & { owner:string }
export const validKey = (key:unknown):key is string => typeof key==='string' &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(key)
const legacyName = (owner:string) => 'pf.pending.'+owner

export function validMarkers(value:unknown):value is Marker[] {
  return Array.isArray(value) && value.length>0 && Object.keys(value).length===value.length && Array.from(value).every((m,i) =>
    m && Object.keys(m).length===2 && validKey(m.key) &&
    (i===0 ? ['manual','account','category','fx','initialization'].includes(m.family) : m.family==='manual') &&
    (m.family==='initialization')===(m.key===initKey)) &&
    new Set(value.map(m=>m.key)).size===value.length
}

// A queue is needed only for distinct UUIDs imported from pre-020 tabs.
async function change(owner:string,edit:(rows:Marker[])=>void) {
  if (!owner || !navigator.locks || !window.BroadcastChannel) throw Error(blocked)
  const db = await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open(store,1)
    req.onupgradeneeded=()=>req.result.createObjectStore('pending')
    req.onerror=()=>reject(Error(blocked))
    req.onsuccess=()=>resolve(req.result)
  })
  try {
    return await new Promise<Marker[]>((resolve,reject)=>{
      const tx=db.transaction('pending','readwrite',{durability:'strict'})
      const table=tx.objectStore('pending')
      const request=table.getAll(IDBKeyRange.only(owner))
      let rows:Marker[]=[]
      let changed=false
      tx.onabort=()=>reject(Error(blocked))
      tx.oncomplete=()=>{
        // Commit is final. Advisory delivery must never change a reservation or financial outcome.
        resolve(rows)
        if (!changed) return
        try {
          const channel=new BroadcastChannel(store)
          try { channel.postMessage('changed') } finally { channel.close() }
        } catch { /* Other tabs recheck IndexedDB under the lock. */ }
        try { window.dispatchEvent(new Event(store)) } catch { /* Advisory only. */ }
      }
      request.onsuccess=()=>{
        try {
          const existing:unknown=request.result[0]
          if (request.result.length) {
            if (!validMarkers(existing)) throw Error(blocked)
            rows=existing
          }
          const before=JSON.stringify(rows)
          edit(rows)
          if (rows.length && !validMarkers(rows)) throw Error(blocked)
          changed=before!==JSON.stringify(rows)
          if (changed) {
            if (rows.length) table.put(rows,owner)
            else table.delete(owner)
          }
        } catch { tx.abort() }
      }
    })
  } finally { db.close() }
}

export function observe(owner:string,render:(pending:boolean)=>void) {
  let seq=0
  const refresh=()=>{
    const n=++seq
    void change(owner,()=>{}).then(rows=>{
      if (n===seq) render(!!rows.length)
    }).catch(()=>{ if (n===seq) render(true) })
  }
  let channel:BroadcastChannel
  try { channel=new BroadcastChannel(store) } catch { render(true); return }
  channel.onmessage=refresh
  window.addEventListener(store,refresh)
  window.addEventListener('pageshow',refresh)
  window.addEventListener('focus',refresh)
  refresh()
  return ()=>{ seq++; channel.close(); window.removeEventListener(store,refresh); window.removeEventListener('pageshow',refresh); window.removeEventListener('focus',refresh) }
}

// Never queue a second user's click behind a write. The lock spans delivery, not the IDB transaction.
export async function exclusive<T>(owner:string,run:(marker:Marker|undefined)=>Promise<T>) {
  const probe=new BroadcastChannel(store)
  probe.close()
  return navigator.locks.request(store+'.'+owner,{ifAvailable:true},async lock=>{
    if (!lock) throw Error(blocked)
    const legacy=sessionStorage.getItem(legacyName(owner))
    const rows=await change(owner,q=>{
      if (legacy===null) return
      if (!validKey(legacy) || legacy===initKey) throw Error(blocked)
      const found=q.find(x=>x.key===legacy)
      if (!found) q.push({key:legacy,family:'manual'})
      else if (found.family!=='manual') throw Error(blocked)
    })
    return run(rows[0])
  })
}

export async function reserve(ticket:Ticket) {
  // A failed legacy mirror must never leave a new, unsent draft looking submitted.
  const name=legacyName(ticket.owner)
  if (ticket.family==='manual') sessionStorage.setItem(name,ticket.key)
  try {
    await change(ticket.owner,q=>{
      if (q.length) throw Error(blocked)
      q.push({key:ticket.key,family:ticket.family})
    })
  } catch (error) {
    if (ticket.family==='manual' && sessionStorage.getItem(name)===ticket.key) sessionStorage.removeItem(name)
    throw error
  }
}

export async function settle(ticket:Ticket,live:()=>boolean) {
  const {owner,key,family}=ticket
  const name=legacyName(owner)
  await change(owner,q=>{
    if (!live() || q[0]?.key!==key || q[0].family!==family) throw Error(blocked)
    q.shift()
  })
  if (family==='manual' && sessionStorage.getItem(name)===key) sessionStorage.removeItem(name)
}

// AuthGate owns the in-memory scope. A marker alone never grants access.
export async function authorized(scope:object,owner:string,live:()=>boolean) {
  if (!live()) return false
  const auth=getSupabase().auth
  const session=(await auth.getSession()).data.session
  if (!session || !('identity' in scope) || sessionKey(session.access_token,owner)!==scope.identity) return false
  const result=await auth.getUser(session.access_token)
  if (result.error && ![401,403].includes(result.error.status ?? 0)) throw Error(blocked)
  return live() && result.data.user?.id===owner && isOwner(result.data.user)
}

async function initialize() {
  const r=await getSupabase().rpc('initialize_categories',{})
  if (r.status===401 || r.status===403) return 'expired'
  if (r.error || !r.data || typeof r.data!=='object' || !('initialized' in r.data) ||
    r.data.initialized!==true || Object.keys(r.data).length!==1) throw Error(blocked)
  return 'saved'
}

export async function ensureCategories(scope:object,owner:string,live:()=>boolean) {
  if (initialized.has(scope)) return
  return exclusive(owner,async marker=>{
    if (marker || initialized.has(scope) || !live()) return
    const ticket:Ticket={owner,key:initKey,family:'initialization'}
    await reserve(ticket)
    if (!live()) return
    if (await initialize()==='expired' || !await authorized(scope,owner,live)) return 'expired'
    await settle(ticket,live)
    initialized.add(scope)
    return
  })
}

export async function resolveOther(ticket:Ticket) {
  const {owner,key,family}=ticket
  if (family==='initialization') return initialize()
  const {data,status,error}=await getSupabase().rpc('resolve_command',{request_key:key,payload:{owner,family}})
  if (status===401 || status===403) return 'expired'
  if (error || !data || typeof data!=='object' || Object.keys(data).length!==2 ||
    !('family' in data) || data.family!==family || !('state' in data) ||
    !(data.state==='saved' || data.state==='not_saved' || (family==='fx' && data.state==='unchanged'))) throw Error(blocked)
  return data.state
}

type Other = Exclude<Family,'initialization'|'manual'>
export async function guarded<T>(scope:object,owner:string,live:()=>boolean,family:Other,key:string,
  retry:boolean,send:()=>Promise<T>) {
  return exclusive(owner,async marker=>{
    if (!live() || (retry ? marker?.key!==key || marker.family!==family : !!marker)) return 'blocked' as const
    const ticket={owner,key,family}
    if (!retry) await reserve(ticket)
    if (!live()) return 'blocked' as const
    const result=await send()
    if (result==='expired' || result==='unknown' || !live()) return result
    if (typeof result==='string' && result!=='ok' && result!=='saved') {
      const status=await resolveOther(ticket)
      if (status==='expired') return 'expired' as const
      if (status!=='not_saved') return 'unknown' as const
    }
    if (!await authorized(scope,owner,live)) return 'expired' as const
    await settle(ticket,live)
    return result
  })
}
