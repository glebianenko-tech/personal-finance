import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'

// Dedicated synthetic browser profile. No exported storage state or financial traces.
export async function checkRecovery(origin:string,login:string,password:string,pin:string,sql:(s:string)=>string) {
  const parent=realpathSync(tmpdir())
  const dir=mkdtempSync(join(parent,'recovery-020-'))
  let context:BrowserContext|undefined
  const launch=async()=>{
    context=await chromium.launchPersistentContext(dir,process.platform==='win32' && process.env.PW_BROWSER!=='chromium'
      ? {channel:'msedge'} : {})
    context.setDefaultTimeout(10000)
    const page=context.pages()[0] ?? await context.newPage()
    await page.goto(origin)
    return page
  }
  const click=(p:Page,name:string)=>p.getByRole('button',{name,exact:true}).click()
  const unlock=async(p:Page)=>{
    await p.locator('#pin').fill(pin)
    await click(p,'Продолжить')
    await p.getByText('Вы вошли в приложение').waitFor()
  }
  const marker=(p:Page)=>p.evaluate(()=>new Promise<unknown>((resolve,reject)=>{
    const db=indexedDB.open('personal-finance.recovery.v1')
    db.onerror=()=>reject()
    db.onsuccess=()=>{
      const rows=db.result.transaction('pending').objectStore('pending').getAll()
      rows.onsuccess=()=>{ db.result.close(); resolve(rows.result) }
      rows.onerror=()=>reject()
    }
  }))
  const counts=()=>sql('select (select count(*) from accounts),(select count(*) from transactions),(select count(*) from audit_log),(select count(*) from operation_requests)')
    .split('|').map(BigInt)
  const initial=counts()
  let phase='login'
  try {
    const first=await launch()
    await first.locator('#login').fill(login)
    await first.locator('#password').fill(password)
    await click(first,'Войти')
    await first.locator('#pin').fill(pin)
    await first.locator('#confirmation').fill(pin)
    await click(first,'Установить PIN')
    await first.getByText('Вы вошли в приложение').waitFor()
    const second=await first.context().newPage()
    await second.goto(origin)
    await unlock(second)
    let ready!:(key:string)=>void
    let release!:()=>void
    const barrier=new Promise<string>(resolve=>{ ready=resolve })
    const gate=new Promise<void>(resolve=>{ release=resolve })
    let sent=0
    let delivered=false
    await first.context().route('**/rpc/create_account*',async route=>{
      sent++
      ready(route.request().postDataJSON().request_key)
      await gate
      const response=await route.fetch()
      delivered=response.ok()
      await route.abort()
    })
    let unexpected=0
    second.on('request',r=>{ if (/rpc\/(initialize_categories|resolve_command|create_account)/.test(r.url())) unexpected++ })
    for (const p of [first,second]) {
      await click(p,'Добавить счёт')
      await p.locator('#name').fill('Restart fixture')
      await p.locator('#amount').fill('100')
    }
    phase='barrier'
    const request=first.waitForRequest('**/rpc/create_account*')
    await click(first,'Сохранить')
    await request
    const key=await barrier
    assert.match(key,/^[a-f0-9-]{36}$/)
    try {
      assert.deepEqual(await marker(second),[[{key,family:'account'}]])
      await click(second,'Сохранить')
      await second.getByText(/Запись заблокирована/).waitFor()
      await click(second,'Внести')
      await second.getByText('Проверить результат',{exact:true}).waitFor()
      await click(second,'Ещё')
      await click(second,'Категории')
      await second.getByText(/Запись заблокирована/).waitFor()
      assert.equal(unexpected,0)
      assert.deepEqual(counts(),initial)
    } finally { release() }
    phase='delivery'
    await first.getByText('Повторить сохранение',{exact:true}).waitFor()
    assert.ok(delivered && sent===1)
    await first.close()
    assert.deepEqual(await marker(second),[[{key,family:'account'}]])
    await second.context().close()
    context=undefined
    phase='restart'
    const restarted=await launch()
    const calls:string[]=[]
    restarted.on('request',r=>{ if (/rpc\/(initialize_categories|resolve_command|create_account)/.test(r.url())) calls.push(r.url().split('/rpc/')[1]!) })
    await restarted.locator('#pin').waitFor()
    assert.equal(calls.length,0)
    await unlock(restarted)
    assert.deepEqual(await marker(restarted),[[{key,family:'account'}]])
    await click(restarted,'Внести')
    await restarted.getByText(/Запрос подтверждён/).waitFor()
    assert.deepEqual(calls,['resolve_command'])
    assert.deepEqual(await marker(restarted),[])
    await click(restarted,'Счета')
    await restarted.getByText('Restart fixture',{exact:true}).locator('..').filter({hasText:'100,00 €'}).waitFor()
    phase='ledger'
    assert.deepEqual(counts().map((n,i)=>n-initial[i]!),[1n,1n,2n,1n])
    assert.equal(sql(`select count(*) from operation_requests r join accounts a on a.id::text=r.result->>'id'
      join transactions t on t.to_account_id=a.id join audit_log l on l.request_id=r.id and l.entity_id=t.id
      where r.idempotency_key='${key}' and r.request_family='account' and r.completed_at is not null
      and a.name='Restart fixture' and r.result->>'balance'='100.00' and t.version=1 and t.type='opening'
      and t.to_amount=100 and t.to_amount_eur=100 and t.deleted_at is null and l.action='create'
      and l.new_data=pf_internal.fx_snapshot(t) and exists(select from audit_log z where z.request_id=r.id
        and z.entity_id=a.id and z.action='create' and z.new_data=r.result->'snapshot')`),'1')
    console.log('DEV-020 real browser restart and PIN: two tabs blocked before delivery, no implicit writes, one resolution, one account, opening v1 100.00 EUR, two matching audits, one completed key.')
    // Lose the submitting page and all in-memory retries. Recover by durable key alone.
    for (const family of ['category','fx'] as const) {
      phase=family
      const category=family==='category'
      if (category) {
        await click(restarted,'Ещё')
        await click(restarted,'Категории')
        await click(restarted,'Добавить категорию')
        await restarted.locator('#category-name').fill('Recovery lookup')
      } else {
        await click(restarted,'Счета')
        await click(restarted,'Курсы валют')
        await restarted.getByLabel('Валюта курса').selectOption({label:'RUB'})
        await restarted.locator('#fx-value').fill('0,02')
        await click(restarted,'Проверить курс')
      }
      const before=counts()
      const writes:string[]=[]
      const lookups:string[]=[]
      await restarted.route('**/rpc/'+(category?'create_category':'add_manual_rate')+'*',async route=>{
        writes.push(route.request().postDataJSON().request_key)
        const response=await route.fetch()
        if (!response.ok()) return route.fulfill({response})
        await route.abort()
      })
      const resolve='**/rpc/resolve_command*'
      await restarted.route(resolve,route=>{
        const body=route.request().postDataJSON()
        lookups.push(body.payload.family+' '+body.request_key)
        return route.continue()
      })
      await click(restarted,category?'Сохранить':'Подтвердить курс')
      await restarted.getByText('Повторить сохранение',{exact:true}).waitFor()
      const original=writes[0]!
      assert.match(original,/^[a-f0-9-]{36}$/)
      await restarted.reload()
      await restarted.locator('#pin').waitFor()
      assert.deepEqual(lookups,[])
      assert.deepEqual(await marker(restarted),[[{family,key:original}]])
      await unlock(restarted)
      await click(restarted,'Внести')
      await restarted.getByText(/Запрос подтверждён/).waitFor()
      assert.deepEqual(lookups,[family+' '+original])
      assert.deepEqual(writes,[original])
      assert.deepEqual(await marker(restarted),[])
      assert.deepEqual(counts().map((n,i)=>n-before[i]!),[0n,0n,1n,1n])
      const target=category ? 'categories' : 'exchange_rates'
      const check=category ? "x.name='Recovery lookup' and x.version=1 and l.new_data=to_jsonb(x)" :
        "x.currency_code='RUB' and x.rate_to_eur=0.02 and l.new_data=pf_internal.fx_quote(x)||jsonb_build_object('currency','RUB')"
      assert.equal(sql(`select count(*) from operation_requests r join audit_log l on l.request_id=r.id
        join ${target} x on x.id=l.entity_id where x.id::text=r.result->>'id' and r.idempotency_key='${original}'
        and r.request_family='${family}' and r.completed_at is not null and l.action='create' and ${check}`),'1')
      await restarted.unroute(resolve)
      console.log('DEV-020 real durable lookup after reload and PIN:',family,'1 original key, 1 write, 1 lookup, 1 audit, 0 transactions.')
    }
    await click(restarted,'Выйти')
    await restarted.locator('#login').waitFor()
  } catch {
    throw new Error('PF_TEST_recovery_'+phase)
  } finally {
    await context?.close()
    assert.ok(realpathSync(dir)===dir && dir.startsWith(join(parent,'recovery-020-')),'PF_TEST_profile')
    rmSync(dir,{recursive:true,maxRetries:3})
  }
}

type Scenario='expense'|'transfer'|'category'|'fx'

// Transport goes to the real RPC. Only the response and advisory browser signal are faulted.
export async function notificationFault(page:Page) {
  await page.evaluate(()=>{
    const send=BroadcastChannel.prototype.postMessage
    const root=document.documentElement
    root.dataset.failures='0'
    BroadcastChannel.prototype.postMessage=function(data:unknown) {
      if (this.name==='personal-finance.recovery.v1' && data==='changed') {
        root.dataset.failures=String(Number(root.dataset.failures)+1)
        throw new DOMException('Injected notification failure','InvalidStateError')
      }
      send.call(this,data)
    }
    window.addEventListener('restore-notifications',()=>{ BroadcastChannel.prototype.postMessage=send },{once:true})
  })
}

export async function verifyFault(page:Page,count:number,key?:string) {
  const state=await page.evaluate(async ()=>{
    window.dispatchEvent(new Event('restore-notifications'))
    const rows=await new Promise<unknown>((resolve,reject)=>{
      const db=indexedDB.open('personal-finance.recovery.v1')
      db.onerror=()=>reject()
      db.onsuccess=()=>{
        const read=db.result.transaction('pending').objectStore('pending').getAll()
        read.onsuccess=()=>{ db.result.close(); resolve(read.result) }
        read.onerror=()=>reject()
      }
    })
    return {rows,failures:document.documentElement.dataset.failures}
  })
  assert.deepEqual(state,{failures:String(count),rows:key ? [[{family:'manual',key}]] : []})
  assert.equal(await page.getByText('Повторить сохранение',{exact:true}).count(),key ? 1 : 0)
}

export function evidence(sql:(s:string)=>string,scenario:Scenario) {
  const counts=()=>sql(`select (select count(*) from operation_requests),(select count(*) from audit_log),
    (select count(*) from transactions),(select count(*) from categories),(select count(*) from exchange_rates)`).split('|').map(BigInt)
  const before=counts()
  const keys:string[]=[]
  return {
    attempt(key:string) { keys.push(key) },
    verify() {
      const key=keys[0]!
      assert.match(key,/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)
      const manual=scenario==='expense' || scenario==='transfer'
      assert.deepEqual(keys,manual?[key]:[key,key])
      const pair=scenario==='transfer'
      const events=pair?2n:1n
      assert.deepEqual(counts().map((n,i)=>n-before[i]!),[1n,events,manual?events:0n,
        scenario==='category'?1n:0n,scenario==='fx'?1n:0n])
      const base=`from operation_requests r join audit_log l on l.request_id=r.id and l.user_id=r.user_id`
      const where=`r.idempotency_key='${key}' and r.request_family='${manual?'manual':scenario}'
        and r.completed_at is not null and l.action='create' and l.old_data is null`
      const check=(join:string,condition:string)=>assert.equal(sql(`select count(*) ${base} ${join} where ${where} and ${condition}`),'1')
      if (manual) {
        const join='join transactions t on t.id=l.entity_id and t.user_id=r.user_id'
        const valid="t.version=1 and t.deleted_at is null and l.new_data=pf_internal.fx_snapshot(t)"
        check(join,valid+" and t.id::text=r.result->>'id' and t.from_account_id::text=r.result->>'account' and "+
          (pair?"t.type='transfer' and t.from_amount=10 and t.to_amount=12 and t.to_account_id::text=r.result->>'toAccount'":
            "t.type='expense' and t.from_amount=0.05 and t.description='Manual fixture'"))
        if (pair) check(join,valid+` and t.id::text=r.result#>>'{fee,id}' and t.parent_transaction_id::text=r.result->>'id'
          and t.type='expense' and t.from_amount=1 and t.from_account_id::text=r.result->>'toAccount'`)
      } else if (scenario==='category') {
        check('join categories c on c.id=l.entity_id and c.user_id=r.user_id',
          "c.id::text=r.result->>'id' and c.name='Browser fixture' and c.version=1 and l.new_data=to_jsonb(c)")
      } else {
        check('join exchange_rates q on q.id=l.entity_id',`q.id::text=r.result->>'id' and q.currency_code='USD'
          and q.source='manual' and q.rate_to_eur=0.5 and l.new_data=pf_internal.fx_quote(q)||jsonb_build_object('currency','USD')`)
      }
      const balance=sql(`select a.currency_code,round(sum(case when t.to_account_id=a.id then t.to_amount else -t.from_amount end),2)
        from accounts a join transactions t on a.id in (t.from_account_id,t.to_account_id)
        where a.name in ('Locked fixture','EUR fixture') and t.deleted_at is null group by a.currency_code order by 1`)
      const expected=pair?'EUR|-10.00\nUSD|-1223.61':scenario==='expense'?'USD|-1234.61':'USD|-1234.56'
      assert.equal(balance.replaceAll('\r',''),expected)
      console.log('DEV-020 real notification faults at reservation and settlement:',scenario,
        'original key, 1 completed request, matching snapshots',String(events),'new transactions',manual?String(events):'0',
        'balance',expected.replace('\n',' '))
    },
  }
}
