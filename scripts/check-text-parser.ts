import type {ConsoleMessage,Page,Request} from '@playwright/test'
import {randomUUID} from 'node:crypto'

// The caller supplies only the disposable stack's Node-side observer.
// Compare PostgreSQL text in memory. Never print rows or browser state.
function snapshot(sql:(s:string)=>string) {
  const sources=['transactions','audit_log','operation_requests','accounts','categories','exchange_rates']
    .map(name=>'select * from public.'+name)
  sources.push(`select a.id,sum(case when t.to_account_id=a.id then t.to_amount else -t.from_amount end) as balance
    from public.accounts a left join public.transactions t on t.user_id=a.user_id
      and a.id in (t.from_account_id,t.to_account_id) and t.deleted_at is null
      and t.operation_date <= (statement_timestamp() at time zone 'Europe/Nicosia')::date group by a.id`)
  return sql('begin isolation level repeatable read read only;\n'+sources.map(source=>
    'select count(*),jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from ('+source+') r;'
  ).join('\n')+'\ncommit;').split(/\r?\n/)
}

async function browserState(page:Page,marker:string) {
  return page.evaluate(async tag=>{
    const draft=Array.from(document.querySelectorAll<HTMLInputElement>('form input,form select,form textarea'),
      node=>[node.id,node.value,node.checked])
    const keys=await caches.keys()
    const cacheUrls=await Promise.all(keys.map(async key=>(await (await caches.open(key)).keys()).map(req=>req.url)))
    const rows=await new Promise<unknown>((resolve,reject)=>{
      const req=indexedDB.open('personal-finance.recovery.v1')
      req.onerror=()=>reject()
      req.onsuccess=()=>{
        const db=req.result
        const data=db.transaction('pending','readonly').objectStore('pending').getAll()
        data.onsuccess=()=>{db.close();resolve(data.result)}
        data.onerror=()=>{db.close();reject()}
      }
    })
    const state=JSON.stringify([draft,location.href,keys,cacheUrls,rows,await indexedDB.databases()])
    if (state.includes(tag) || JSON.stringify([localStorage,sessionStorage]).includes(tag)) throw Error('PF_TEST_preview_storage')
    return state
  },marker)
}

export async function checkTextParser(page:Page,sql:(s:string)=>string) {
  const tag=randomUUID()
  const toggle=page.getByRole('button',{name:'Разобрать текст',exact:true})
  const button=page.getByRole('button',{name:'Разобрать',exact:true})
  const input=page.locator('#entry-text')
  const result=page.locator('#text-preview [role=status]')
  const initial=snapshot(sql)
  if (initial.length!==7) throw Error('PF_TEST_preview_shape')
  const before=await browserState(page,tag)
  let leaks=0,requests=0
  const onRequest=(r:Request)=>{
    if ([r.url(),r.postData(),JSON.stringify(r.headers())].some(x=>x?.includes(tag))) leaks++
    if (!r.url().includes('/auth/v1/')) requests++
  }
  const onConsole=(msg:ConsoleMessage)=>{if(msg.text().includes(tag)) leaks++}
  page.on('request',onRequest)
  page.on('console',onConsole)
  const stop=await page.evaluateHandle(marker=>{
    let count=0
    const original=BroadcastChannel.prototype.postMessage
    BroadcastChannel.prototype.postMessage=function(data:unknown) {
      if (JSON.stringify(data)?.includes(marker)) count++
      original.call(this,data)
    }
    return ()=>{BroadcastChannel.prototype.postMessage=original;return count}
  },tag)
  let observations=0
  async function unchanged() {
    const current=snapshot(sql)
    if (current.length!==initial.length || initial.some((v,i)=>current[i]!==v)) throw Error('PF_TEST_preview_rows')
    if (before!==await browserState(page,tag)) throw Error('PF_TEST_preview_state')
    observations++
  }
  try {
    await toggle.click()
    for (const [raw,expected] of [
      ['Купил 4 евро с карты «А», категория «Кафе»','Категория · Кафе'],
      ['Получил 10 евро','Не указаны поля'],['Заплатил 1.234 евро','двух знаков'],['Взял кредит','Кредиты'],
    ] as const) {
      await input.fill(raw+' описание «'+tag+'»')
      await button.click()
      await button.click()
      await result.filter({hasText:expected}).waitFor()
      await unchanged()
    }
    await page.getByRole('button',{name:'Очистить',exact:true}).click()
    await toggle.click()
    await unchanged()
  } finally {
    leaks+=await stop.evaluate(fn=>fn())
    await stop.dispose()
    page.off('request',onRequest)
    page.off('console',onConsole)
  }
  if (leaks || requests) throw Error('PF_TEST_preview_network')
  console.log('DEV-021: '+observations+' equal read-only snapshots, six tables and balances; draft and recovery unchanged, no preview traffic or marker leaks.')
  // The existing lost-response expense and DEV-020 evidence verify the exact key and audit.
  return ()=>{
    const after=snapshot(sql)
    for (const index of [0,1,2]) {
      const count=(line:string)=>BigInt(line.split('|')[0]!)
      if (count(after[index]!)!==count(initial[index]!)+1n) throw Error('PF_TEST_preview_control')
    }
    if (initial[6]===after[6]) throw Error('PF_TEST_preview_balance')
    console.log('DEV-021 positive control: one manual transaction, one request, one audit event, balance changed.')
  }
}
