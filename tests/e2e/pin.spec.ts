import { test, expect, type Page } from '@playwright/test'
import { randomInt, randomUUID } from 'node:crypto'
import { accountData } from './fx'
import { simultaneousAttempts } from './pin-lockout'

function code() {
  return '0' + String(randomInt(1000)).padStart(3, '0')
}
const wrong = () => '9' + code().slice(1)
const owner = 'Вы вошли в приложение'
const locked = 'Введите PIN'

async function login(page: Page) {
  await page.locator('#login').fill('fixture009')
  await page.locator('#password').fill(randomUUID())
  await page.getByText('Войти', { exact: true }).click()
}
async function enroll(page: Page, pin: string) {
  await page.locator('#pin').fill(pin)
  await page.locator('#confirmation').fill(pin)
  await page.getByText('Установить PIN', { exact: true }).click()
  await expect(page.getByText(owner)).toBeVisible()
}
async function submit(page: Page, pin: string) {
  await page.locator('#pin').fill(pin)
  await page.getByText('Продолжить', { exact: true }).click()
}
async function start(page: Page, pin: string) {
  await page.goto('/')
  await login(page)
  await enroll(page, pin)
}

test.beforeEach(async ({ context }) => {
  await context.route('**/rpc/read_account_overview*', route => route.fulfill({ json:accountData([]) }))
  await context.route('**/auth/v1/**', async route => {
    const url = new URL(route.request().url())
    const user = { id: 'alice', app_metadata: { personal_finance_owner: true } }
    if (url.pathname.endsWith('/logout')) return route.fulfill({ status: 204 })
    if (url.pathname.endsWith('/user')) return route.fulfill({ json: user })
    const claims = { sub: user.id, session_id: randomUUID(), exp: Math.floor(Date.now()/1000) + 3600 }
    const token = 'fixture.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.test'
    await route.fulfill({ json: { user, access_token: token, refresh_token: randomUUID(), expires_in: 3600 } })
  })
})

test('mobile entry, confirmation, leading zero, local-only check and lock on reload', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/')
  await login(page)
  const pin = code()
  await expect(page.locator('#pin')).toHaveAttribute('inputmode','numeric')
  await expect(page.locator('#pin')).toHaveAttribute('type','password')
  await page.locator('#pin').fill('abc')
  await page.getByText('Установить PIN').click()
  await expect(page.getByRole('alert')).toContainText('четыре цифры')
  await page.locator('#pin').fill(pin)
  await page.locator('#confirmation').fill(wrong())
  await page.getByText('Установить PIN').click()
  await expect(page.getByRole('alert')).toContainText('не совпали')
  let leaked = false
  page.on('request', request => {
    if (request.postData() || new URL(request.url()).searchParams.has('pin')) leaked = true
  })
  await enroll(page, pin)
  await page.reload()
  await expect(page.getByText(locked)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await submit(page, pin)
  await expect(page.getByText(owner)).toBeVisible()
  expect(leaked).toBe(false)
})

test('shared persistent counter, simultaneous fourth and fifth attempts close all tabs', async ({ page, context }) => {
  const marker = 'История тестовой операции'
  const row = { id:randomUUID(),type:'adjustment',date:'2026-01-01',time:'2026-01-01T10:00:00.123456Z',
    description:marker,deleted:false,parent:null,category:null,incoming:null,
    outgoing:{name:'Тест',currency:'EUR',amount:'1.0000',eur:'1.00'} }
  await context.route('**/rest/v1/accounts?*',r => r.fulfill({ json:[] }))
  await context.route('**/rest/v1/categories?*',r => r.fulfill({ json:[] }))
  await context.route('**/rpc/read_history*',r => r.fulfill({ json:{rows:[row],more:false} }))
  let logouts=0
  let lateReads=0
  context.on('request',req => {
    if (req.url().includes('/auth/v1/logout')) logouts++
    if (logouts && req.url().includes('/rpc/read_history')) lateReads++
  })
  const pin = code()
  await start(page, pin)
  const second = await context.newPage()
  const third = await context.newPage()
  await second.goto('/')
  await third.goto('/')
  await expect(third.getByText(locked)).toBeVisible()
  await submit(second, wrong())
  await expect(second.getByRole('alert')).toContainText('4')
  await second.reload()
  await expect(second.getByRole('alert')).toContainText('4')
  await submit(second, wrong())
  await expect(second.getByRole('alert')).toContainText('3')
  await submit(second, wrong())
  await expect(second.getByRole('alert')).toContainText('2')
  await expect(third.getByRole('alert')).toContainText('2')
  await page.getByRole('button',{name:'История'}).click()
  await expect(page.getByText(marker)).toBeVisible()
  const tabs = [page,second,third]
  for (const tab of tabs) await tab.evaluate(() => {
    document.addEventListener('submit',() => {
      if (document.querySelector<HTMLInputElement>('#pin')?.value.length!==4) return
      sessionStorage.setItem('test-submits',String(Number(sessionStorage.getItem('test-submits'))+1))
    },true)
  })
  try {
    await simultaneousAttempts(page,[second,third],wrong())
    await Promise.all(tabs.map(tab => expect(tab.locator('#login')).toBeVisible()))
  } finally {
    const states = await Promise.all(tabs.map(tab => tab.evaluate(() => ({
      submits:Number(sessionStorage.getItem('test-submits')),
      login:!!document.querySelector('#login'),private:!!document.querySelector('nav'),
      pin:!!document.querySelector('#pin'),remaining:document.querySelector('[role=alert]')?.textContent?.match(/[0-4]/)?.[0],
    }))))
    console.log('AR-018-07',JSON.stringify({states,logouts,lateReads}))
  }
  for (const tab of tabs) {
    await expect(tab.locator('#login')).toBeVisible()
    await expect(tab.getByText(marker)).toHaveCount(0)
    await expect(tab.getByRole('navigation')).toHaveCount(0)
    await tab.reload()
    await expect(tab.locator('#login')).toBeVisible()
    await expect(tab.getByText(owner)).toHaveCount(0)
  }
  expect(logouts).toBe(1)
  expect(lateReads).toBe(0)
})

test('a remote attempt between fill and click clears the draft without consuming a fifth attempt',async ({page,context}) => {
  await start(page,code())
  const second=await context.newPage()
  const third=await context.newPage()
  for (const tab of [second,third]) {
    await tab.goto('/')
    await expect(tab.getByText(locked)).toBeVisible()
  }
  for (const left of [4,3,2]) {
    await submit(second,wrong())
    for (const tab of [second,third]) await expect(tab.getByRole('alert')).toContainText(String(left))
  }
  await third.locator('#pin').fill(wrong())
  await submit(second,wrong())
  await expect(third.getByRole('alert')).toContainText('1')
  await expect(third.locator('#pin')).toHaveValue('')
  await third.getByText('Продолжить',{exact:true}).click()
  await expect(third.getByText('Введите ровно четыре цифры')).toBeVisible()
  await expect(page.getByText(owner)).toBeVisible()
  await submit(third,wrong())
  for (const tab of [page,second,third]) await expect(tab.locator('#login')).toBeVisible()
})

test('correct PIN resets attempts only, other tab stays locked, forged unlock has no effect', async ({ page, context }) => {
  const pin = code()
  await start(page, pin)
  await page.reload()
  await submit(page, wrong())
  await expect(page.getByRole('alert')).toContainText('4')
  const tab = await context.newPage()
  await tab.goto('/')
  await expect(tab.getByText(locked)).toBeVisible()
  await submit(page, pin)
  await expect(page.getByText(owner)).toBeVisible()
  await page.evaluate(() => {
    const channel = new BroadcastChannel('personal-finance.pin.v1')
    channel.postMessage('unlocked')
    localStorage.setItem('unlocked','true')
    channel.close()
  })
  await expect(tab.getByText(locked)).toBeVisible()
  await tab.reload()
  await expect(tab.getByText(locked)).toBeVisible()
  await expect(tab.getByRole('alert')).toHaveCount(0)
})

for (const damage of ['lost', 'corrupt', 'no-locks', 'no-crypto', 'no-channel', 'no-indexedDB']) {
  test('requires password on ' + damage, async ({ page }) => {
    await start(page, code())
    if (damage === 'lost' || damage === 'corrupt') {
      await page.evaluate(kind => new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('personal-finance.pin.v1')
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('sessions','readwrite')
          const store = tx.objectStore('sessions')
          if (kind === 'lost') store.clear()
          else {
            const cursor = store.openCursor()
            cursor.onsuccess = () => cursor.result?.update({ value: { verifier: null } })
          }
          tx.oncomplete = () => { db.close(); resolve() }
          tx.onabort = () => reject()
        }
      }), damage)
    } else {
      await page.addInitScript(kind => {
        if (kind === 'no-locks') Object.defineProperty(navigator,'locks',{ value: undefined })
        if (kind === 'no-crypto') Object.defineProperty(crypto,'subtle',{ value: undefined })
        if (kind === 'no-channel') Reflect.deleteProperty(window,'BroadcastChannel')
        if (kind === 'no-indexedDB') Object.defineProperty(window,'indexedDB',{ value: undefined })
      }, damage)
    }
    await page.reload()
    await expect(page.getByText('Войти по паролю')).toBeVisible()
    await expect(page.getByText(owner)).toHaveCount(0)
  })
}

test('return after 59 seconds stays unlocked, 60 seconds requires PIN', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-13T10:00:00Z'))
  await start(page, code())
  const visibility = (value: string) => page.evaluate(state => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
    document.dispatchEvent(new Event('visibilitychange'))
  }, value)
  await visibility('hidden')
  await page.clock.setFixedTime(new Date('2026-12-13T10:00:59Z'))
  await Promise.all([page.waitForResponse('**/auth/v1/user'), visibility('visible')])
  await expect(page.getByText(owner)).toBeVisible()
  await visibility('hidden')
  await page.clock.setFixedTime(new Date('2026-12-13T10:01:59Z'))
  await visibility('visible')
  await expect(page.getByText(locked)).toBeVisible()
})

test('change, reset and disable each require password', async ({ page }) => {
  await start(page, code())
  await page.getByText('Изменить PIN').click()
  await page.getByText('Перейти ко входу').click()
  await login(page)
  await enroll(page, code())
  await page.reload()
  await page.getByText('Забыли PIN?').click()
  await login(page)
  await enroll(page, code())
  await page.getByText('Отключить PIN').click()
  await page.getByText('Перейти ко входу').click()
  await login(page)
  await page.getByText('Пропустить').click()
  await expect(page.getByText(owner)).toBeVisible()
  await page.reload()
  await expect(page.getByText(owner)).toBeVisible()
})

test('valid PIN cannot override revoked session', async ({ page }) => {
  const pin = code()
  await start(page, pin)
  await page.reload()
  await expect(page.getByText(locked)).toBeVisible()
  await page.route('**/auth/v1/user', route => route.fulfill({ status: 401, json: { error_code: 'session_not_found' } }))
  await submit(page, pin)
  await expect(page.locator('#login')).toBeVisible()
  await expect(page.getByText(owner)).toHaveCount(0)
})

test('network loss during unlock requires a new PIN after reconnect', async ({ page }) => {
  const pin = code()
  await start(page, pin)
  await page.reload()
  await expect(page.getByText(locked)).toBeVisible()
  await page.route('**/auth/v1/user', route => route.abort('failed'))
  await submit(page, pin)
  await expect(page.getByText('Повторить')).toBeVisible()
  await page.unrouteAll()
  await page.getByText('Повторить').click()
  await expect(page.getByText(locked)).toBeVisible()
  await expect(page.getByText(owner)).toHaveCount(0)
})

test('a late successful check cannot reopen a tab after logout elsewhere', async ({ page, context }) => {
  const pin = code()
  await start(page, pin)
  const second = await context.newPage()
  await second.goto('/')
  await expect(second.getByText(locked)).toBeVisible()
  let release!: () => void
  const delay = new Promise<void>(finish => { release = finish })
  await second.route('**/auth/v1/user', async route => {
    await delay
    await route.fallback()
  })
  await Promise.all([second.waitForRequest('**/auth/v1/user'), submit(second, pin)])
  await page.getByText('Выйти').click()
  await expect(second.locator('#login')).toBeVisible()
  const response = second.waitForResponse('**/auth/v1/user')
  release()
  await response
  await expect(second.locator('#login')).toBeVisible()
  await expect(second.getByText(owner)).toHaveCount(0)
})

test('a replacement session cannot reuse the previous session PIN decision', async ({ page }) => {
  await start(page, code())
  await page.evaluate(() => {
    const key = 'personal-finance.auth.v1'
    const record = JSON.parse(localStorage.getItem(key)!)
    const claims = { sub: 'alice', session_id: crypto.randomUUID() }
    record.access_token = 'fixture.' + btoa(JSON.stringify(claims)) + '.test'
    localStorage.setItem(key, JSON.stringify(record))
  })
  await page.reload()
  await expect(page.getByText('Войти по паролю')).toBeVisible()
  await expect(page.getByText(owner)).toHaveCount(0)
})

test('loss of IndexedDB during derivation cannot recreate the verifier', async ({ page }) => {
  const pin = code()
  await start(page, pin)
  await page.reload()
  await expect(page.getByText(locked)).toBeVisible()
  await page.evaluate(() => {
    const derive = crypto.subtle.deriveBits.bind(crypto.subtle)
    crypto.subtle.deriveBits = async (...args) => {
      const bits = await derive(...args)
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase('personal-finance.pin.v1')
        request.onsuccess = () => resolve()
        request.onerror = () => reject()
      })
      return bits
    }
  })
  await submit(page, pin)
  await expect(page.getByText('Войти по паролю')).toBeVisible()
  await expect(page.getByText(owner)).toHaveCount(0)
})
