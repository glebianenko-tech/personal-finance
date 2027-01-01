import { test,expect,type Page } from '@playwright/test'
import { randomInt,randomUUID } from 'node:crypto'
import { accountData } from './fx'
import { previewRegression } from './text-parser'

test('stale and incomplete totals, attribution, manual rate validation and retry',async ({page}) => {
  await page.setViewportSize({ width:320,height:800 })
  const data = accountData([item])
  const calls:string[] = []
  const quote = { id:randomUUID(),date:'2026-01-02',received:'2026-01-02T22:05:00Z',
    value:'0.010000000000',source:'exchangerate-api' }
  await page.route('**/rpc/read_account_overview*',route => route.fulfill({ json:{
    ...data,known:'17.50',state:'http_429',rates:{ ...data.rates,RUB:{ quote,stale:true } },
  } }))
  await page.route('**/rpc/read_pending_fx*',route => route.fulfill({ json:[] }))
  await page.route('**/rpc/add_manual_rate',async route => {
    calls.push(route.request().postData()!)
    if (calls.length===1) return route.abort()
    await route.fulfill({ json:{ id:randomUUID() } })
  })
  await login(page)
  await expect(page.getByText('Оценка в EUR неполная')).toBeVisible()
  await expect(page.getByText(/Исключены из итога/)).toContainText(item.snapshot.name)
  await expect(page.getByText(/По известным счетам/)).toContainText('17,50 €')
  await expect(page.getByRole('link',{ name:'Rates By Exchange Rate API' })).toHaveAttribute('href','https://www.exchangerate-api.com')
  await page.getByRole('button',{ name:'Курсы валют' }).click()
  await expect(page.getByText(/Курс устарел/)).toContainText('02.01.2026')
  await expect(page.getByText(/Получен 03.01.2026 00:05/)).toBeVisible()
  await page.locator('#fx-date').fill('02012026')
  await page.locator('#fx-value').fill('0,0000000000001')
  await page.getByText('Проверить курс').click()
  await expect(page.getByRole('alert')).toContainText('12 дробных')
  await page.locator('#fx-value').fill('0,123456789012')
  await page.getByText('Проверить курс').click()
  await page.getByText('Подтвердить курс').click()
  await page.getByText('Повторить сохранение').click()
  await expect(page.getByText('Курс сохранён')).toBeVisible()
  expect(calls).toHaveLength(2)
  expect(calls[0]).toBe(calls[1])
  expect(JSON.parse(calls[0]!).payload).toEqual({ value:'0.123456789012',date:'2026-01-02',currency:'USD' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

const item = {
  id:randomUUID(),history:true,future:false,balance:'9999999999999999.99',opening:null,
  snapshot:{ name:'Тестовый кошелёк',institution:'Организация',currency_code:'USD',type:'wallet',
    description:'Описание',archived_at:null },
}

test.beforeEach(async ({ context }) => {
  await context.route('**/rpc/resolve_command*',route=>route.fulfill({
    json:{family:route.request().postDataJSON().payload.family,state:'not_saved'},
  }))
  await context.route('**/auth/v1/**',async route => {
    const url = new URL(route.request().url())
    const user = { id:'alice',app_metadata:{ personal_finance_owner:true } }
    if (url.pathname.endsWith('/logout')) return route.fulfill({ status:204 })
    if (url.pathname.endsWith('/user')) return route.fulfill({ json:user })
    const claims = { sub:user.id,session_id:randomUUID(),exp:Math.floor(Date.now()/1000)+3600 }
    const token = 'fixture.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.test'
    await route.fulfill({ json:{ user,access_token:token,refresh_token:randomUUID(),expires_in:3600 } })
  })
  await context.route('**/rpc/read_account_overview*',route => route.fulfill({ json:accountData([item]) }))
})

test('parser: empty lists, navigation, offline lock and logout clear the preview',async ({page,context})=>{
  await page.route('**/rpc/read_account_overview*',route=>route.fulfill({json:accountData([])}))
  await page.route('**/rpc/initialize_categories*',route=>route.fulfill({json:{initialized:true}}))
  await page.route('**/rest/v1/categories?*',route=>route.fulfill({json:[]}))
  await login(page)
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  const open=async()=>{
    await click('Внести')
    await expect(page.getByText('Сначала добавьте счёт в разделе «Счета».')).toBeVisible()
    await click('Разобрать текст')
    await expect(page.locator('#entry-text')).toHaveValue('')
    await page.locator('#entry-text').fill('Кофе 4 евро')
    await click('Разобрать')
  }
  await open()
  await click('Счета')
  await open()
  await context.setOffline(true)
  await expect(page.getByText('Нет подключения к интернету')).toBeVisible()
  await expect(page.locator('#text-preview')).toHaveCount(0)
  await context.setOffline(false)
  await open()
  await click('Выйти')
  await expect(page.locator('#login')).toBeVisible()
  await expect(page.locator('#text-preview')).toHaveCount(0)
  // A fresh session gets neither the previous input nor the preview.
  await page.route('**/auth/v1/**',route=>{
    const user={id:'second-fixture',app_metadata:{personal_finance_owner:true}}
    if (new URL(route.request().url()).pathname.endsWith('/user')) return route.fulfill({json:user})
    const claims={sub:user.id,session_id:randomUUID(),exp:Math.floor(Date.now()/1000)+3600}
    const token='fixture.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.test'
    return route.fulfill({json:{user,access_token:token,refresh_token:randomUUID(),expires_in:3600}})
  })
  await login(page)
  await click('Внести')
  await click('Разобрать текст')
  await expect(page.locator('#entry-text')).toHaveValue('')
  await expect(page.locator('#text-preview [role=status]')).toBeEmpty()
})

test('parser: PIN and page restoration discard input before unlocking',async ({page})=>{
  const pin=String(randomInt(10000)).padStart(4,'0')
  await page.route('**/rpc/initialize_categories*',route=>route.fulfill({json:{initialized:true}}))
  await page.route('**/rest/v1/categories?*',route=>route.fulfill({json:[]}))
  await login(page,pin)
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  await click('Внести')
  await click('Разобрать текст')
  await page.locator('#entry-text').fill('Кофе 4 евро')
  await click('Разобрать')
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('pagehide'))
    window.dispatchEvent(new Event('pageshow'))
  })
  await expect(page.locator('#pin')).toBeVisible()
  await expect(page.locator('#text-preview')).toHaveCount(0)
  await page.locator('#pin').fill(pin)
  await click('Продолжить')
  await click('Внести')
  await click('Разобрать текст')
  await expect(page.locator('#entry-text')).toHaveValue('')
  await expect(page.locator('#text-preview [role=status]')).toBeEmpty()
})

test('manual entry: fields, dates, category paths, exact retry and remembered selection',async ({page}) => {
  await page.setViewportSize({ width:320,height:800 })
  const root = { id:randomUUID(),type:'expense',parent_id:null,name:'Питание',archived_at:null,version:1 }
  const income = { ...root,id:randomUUID(),type:'income',name:'Работа' }
  const rows = [root,income,{ ...root,id:randomUUID(),parent_id:root.id,name:'Кафе' },
    { ...root,id:randomUUID(),name:'Другое',archived_at:'2026-01-01' }]
  await page.route('**/rpc/initialize_categories*',route => route.fulfill({ json:{ initialized:true } }))
  await page.route('**/rest/v1/categories?*',route => route.fulfill({ json:rows }))
  const calls:string[] = []
  await page.route('**/rpc/create_transaction*',route => {
    calls.push(route.request().postData()!)
    if (calls.length===1) return route.abort()
    const { type,account,currency,amount,date } = route.request().postDataJSON().payload
    return route.fulfill({ json:{ type,account,currency,amount,date,id:randomUUID(),manual_transaction:'saved',eur:null } })
  })
  await login(page)
  const click = (name:string) => page.getByRole('button',{ name,exact:true }).click()
  await click('Внести')
  await click('Сохранить')
  await expect(page.getByRole('alert')).toHaveCount(3)
  const account = page.locator('#entry-account')
  const category = page.locator('#entry-category')
  await account.selectOption(item.id)
  await expect(category.locator('option')).toHaveText(['Выберите категорию','Питание','Питание / Кафе'])
  await category.selectOption(root.id)
  await click('Доход')
  await expect(category).toHaveValue('')
  await category.selectOption(income.id)
  await page.locator('#entry-date').fill('31022026')
  await page.locator('#entry-amount').fill('0,001')
  await page.locator('#entry-description').fill('я'.repeat(501))
  await click('Сохранить')
  await expect(page.getByRole('alert')).toHaveCount(3)
  expect(calls).toHaveLength(0)
  await page.locator('#entry-description').fill('Тест')
  await page.locator('#entry-date').fill('01012100')
  await page.locator('#entry-amount').fill('15,09')
  await previewRegression(page)
  await expect(account).toHaveValue(item.id)
  await expect(category).toHaveValue(income.id)
  await expect(page.locator('#entry-amount')).toHaveValue('15,09')
  await expect(page.locator('#entry-description')).toHaveValue('Тест')
  expect(calls).toHaveLength(0)
  await expect(page.getByText('До этой даты операция не повлияет на остаток.')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await click('Сохранить')
  await expect(page.getByText('Повторить сохранение')).toBeVisible()
  await expect(page.locator('#text-preview')).toHaveCount(0)
  await click('Повторить сохранение')
  await expect(page.getByText('Операция сохранена')).toBeVisible()
  await expect(page.getByText(/Нет курса на дату операции/)).toBeVisible()
  expect(calls).toHaveLength(2)
  expect(calls[0]).toBe(calls[1])
  expect(JSON.parse(calls[0]!).payload).toMatchObject({ account:item.id,type:'income',currency:'USD',
    date:'2100-01-01',amount:'15.09',description:'Тест',category:income.id,version:1 })
  await expect(category).toHaveValue('')
  await expect(page.locator('#entry-amount')).toHaveValue('')
  await click('Ещё')
  await click('Внести')
  await expect(account).toHaveValue(item.id)
  await expect(page.getByRole('button',{ name:'Доход',exact:true })).toHaveAttribute('aria-pressed','true')
})

for (const outcome of ['saved','not_saved','unknown'] as const) {
  test('AR-015-01: rejected retry and late original — '+outcome,async ({page}) => {
    const category = { id:randomUUID(),type:'expense',parent_id:null,name:'Питание',archived_at:null,version:1 }
    await page.route('**/rpc/initialize_categories*',route => route.fulfill({ json:{ initialized:true } }))
    await page.route('**/rest/v1/categories?*',route => route.fulfill({ json:[category] }))
    const writes:string[] = []
    const checks:string[] = []
    const click = (name:string) => page.getByRole('button',{ name,exact:true }).click()
    const keyInTab = () => page.evaluate(() => sessionStorage.getItem('pf.pending.alice'))
    // Model the unique request row. A late original can only win before resolution.
    const ledger = new Map<string,'saved'|'not_saved'>()
    function deliver(key:string) {
      if (!ledger.has(key)) ledger.set(key,'saved')
      return ledger.get(key)
    }
    const receipt = { manual_transaction:'saved',id:randomUUID(),account:item.id,currency:'USD',
      type:'expense',date:'2026-01-02',amount:'7.25',eur:null }
    await page.route('**/rpc/create_transaction*',route => {
      writes.push(route.request().postData()!)
      if (writes.length===1) return route.abort()
      if (writes.length===2) return route.fulfill({ status:400,json:{ code:'P0001',message:'before_opening' } })
      deliver(route.request().postDataJSON().request_key)
      return route.fulfill({ json:{ ...receipt,date:route.request().postDataJSON().payload.date } })
    })
    await page.route('**/rpc/resolve_transaction*',async route => {
      const { request_key:key,payload } = route.request().postDataJSON()
      checks.push(key)
      expect(payload).toEqual({ owner:'alice' })
      expect(await keyInTab()).toBe(key)
      if (outcome==='unknown' && checks.length===1) {
        return route.fulfill({ status:400,json:{ code:'P0001',message:'not_saved' } })
      }
      if (outcome==='saved') deliver(JSON.parse(writes[0]!).request_key)
      if (!ledger.has(key)) ledger.set(key,'not_saved')
      return route.fulfill({ json:ledger.get(key)==='saved' ? receipt : { manual_transaction:'not_saved' } })
    })
    await login(page)
    await click('Внести')
    await page.locator('#entry-account').selectOption(item.id)
    await page.locator('#entry-category').selectOption(category.id)
    await page.locator('#entry-date').fill('02012026')
    await page.locator('#entry-amount').fill('7,25')
    await click('Сохранить')
    await click('Повторить сохранение')
    const key = JSON.parse(writes[0]!).request_key
    if (outcome==='unknown') {
      await expect(page.getByText('Проверить результат')).toBeVisible()
      expect(await keyInTab()).toBe(key)
      await expect(page.locator('#entry-amount')).toHaveCount(0)
      await click('Проверить результат')
    }
    await expect(page.getByRole('button',{ name:'Сохранить',exact:true })).toBeVisible()
    expect(writes).toEqual([writes[0],writes[0]])
    expect(checks).toEqual(outcome==='unknown' ? [key,key] : [key])
    expect(await keyInTab()).toBeNull()
    if (outcome==='saved') {
      await expect(page.getByText('Расход · 7,25 USD · 02.01.2026')).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
    } else {
      await expect(page.getByRole('alert')).toContainText('раньше начального')
      expect(deliver(key)).toBe('not_saved')
      await page.locator('#entry-date').fill('03012026')
      await click('Сохранить')
      await expect(page.getByText('Операция сохранена')).toBeVisible()
      expect(JSON.parse(writes[2]!).request_key).not.toBe(key)
    }
    expect([...ledger.values()].filter(state => state==='saved')).toHaveLength(1)
  })
}

test('categories: keyboard, parent filters, form validation, stale edit and reload',async ({page}) => {
  await page.setViewportSize({ width:320,height:800 })
  const root = { id:randomUUID(),type:'expense',parent_id:null,name:'Питание',archived_at:null,version:1 }
  const child = { ...root,id:randomUUID(),parent_id:root.id,name:'Кафе' }
  const rows = [root,child,{ ...root,id:randomUUID(),type:'income',name:'Работа' },
    { ...root,id:randomUUID(),name:'Другое',archived_at:'2026-01-01' }]
  await page.route('**/rpc/initialize_categories*',route => route.fulfill({ json:{ initialized:true } }))
  await page.route('**/rest/v1/categories?*',route => route.fulfill({ json:rows }))
  await page.route('**/rpc/update_category*',route => {
    expect(route.request().postDataJSON().payload).toEqual({ id:root.id,version:1,parent_id:null,name:'Еда' })
    root.name='Новая версия'
    root.version++
    return route.fulfill({ status:400,json:{ code:'P0001',message:'stale_category' } })
  })
  await login(page)
  const button = (name:string) => page.getByRole('button',{ name,exact:true })
  await button('Ещё').click()
  await button('Категории').click()
  await button('Доходы').click()
  await expect(button('Работа')).toBeVisible()
  await button('Расходы').click()
  await button('Подкатегории Питание').press('Enter')
  await expect(button('Питание / Кафе')).toHaveCount(0)
  await button('Питание').click()
  await expect(page.locator('#category-name')).toBeFocused()
  await expect(page.locator('option')).toHaveCount(1)
  await expect(page.getByText(/Чтобы архивировать/)).toBeVisible()
  await page.locator('#category-name').fill(' ')
  await button('Сохранить').click()
  await expect(page.getByRole('alert')).toContainText('100 символов')
  await page.locator('#category-name').fill('Еда')
  await button('Сохранить').click()
  await expect(page.getByRole('alert')).toContainText('уже изменилась')
  await button('Обновить список').click()
  await expect(button('Новая версия / Кафе')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

async function login(page:Page, pin?:string) {
  await page.goto('/')
  await page.locator('#login').fill('fixture009')
  await page.locator('#password').fill(randomUUID())
  await page.getByText('Войти',{ exact:true }).click()
  if (pin) {
    await page.locator('#pin').fill(pin)
    await page.locator('#confirmation').fill(pin)
    await page.getByText('Установить PIN').click()
  } else await page.getByText('Пропустить').click()
}

for (const [width,locale,timezoneId] of [
  [390,'en-US','America/Los_Angeles'],[360,'ru-RU','Asia/Tokyo'],[1280,'en-GB','Europe/London'],
] as const) test.describe('calendar ' + locale,() => {
  test.use({ locale,timezoneId,viewport:{ width,height:844 },hasTouch:width < 500,isMobile:width < 500 })
  test('local date input, ISO payload, Nicosia archive timestamp',async ({page}) => {
    await page.clock.setFixedTime(new Date('2026-03-01T22:05:00Z'))
    let submitted = ''
    const saved = { ...item,opening:{ date:'2024-02-29',amount:'1.00',eur:null },balance:'0.00',
      snapshot:{ ...item.snapshot,archived_at:'2026-07-01T20:59:00Z' } }
    await page.route('**/rpc/read_account_overview*',route => route.fulfill({ json:accountData(submitted ? [saved] : []) }))
    await page.route('**/rpc/create_account*',route => {
      submitted = route.request().postDataJSON().payload.date
      return route.fulfill({ json:saved })
    })
    await login(page)
    await page.getByText('Добавить счёт',{ exact:true }).click()
    await page.locator('#name').fill('Дата')
    await page.locator('#amount').fill('1')
    const date = page.locator('#date')
    await expect(date).toHaveValue('02.03.2026')
    await date.fill('31.02.2026')
    await page.getByText('Сохранить').click()
    await expect(date).toHaveAttribute('aria-invalid','true')
    await date.fill('03.03.2026')
    await page.getByText('Сохранить').click()
    await expect(page.getByRole('alert')).toContainText('прошедшую дату')
    expect(submitted).toBe('')
    await date.clear()
    await date.pressSequentially(width < 500 ? '29022024' : '29.02.2024')
    await expect(date).toHaveValue('29.02.2024')
    await page.getByText('Сохранить').click()
    await expect(page.getByText('29.02.2024 · Зачисление')).toBeVisible()
    expect(submitted).toBe('2024-02-29')
    await expect(page.getByText('Дата архивации — 01.07.2026 23:59')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
})

test('financial data removed on PIN lock and logout, no read before unlock',async ({page}) => {
  let reads = 0
  page.on('request',req => { if (req.url().includes('read_account_overview')) reads++ })
  const pin = String(randomInt(10000)).padStart(4,'0')
  await page.setViewportSize({ width:320,height:720 })
  await login(page,pin)
  const name = page.getByText(item.snapshot.name,{ exact:true })
  await expect(name).toBeVisible()
  await expect(page.getByText('9 999 999 999 999 999,99 USD')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  const count = reads
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'))
    window.dispatchEvent(new Event('pageshow'))
  })
  await expect(page.locator('#pin')).toBeVisible()
  expect(reads).toBe(count)
  await expect(page.locator('body')).not.toContainText(/Тестовый кошелёк|999,99|Организация/)
  await page.locator('#pin').fill(pin)
  await page.getByText('Продолжить').click()
  await expect(name).toBeVisible()
  await page.getByText('Выйти').click()
  await expect(page.locator('#login')).toBeVisible()
  await expect(page.locator('body')).not.toContainText(/Тестовый кошелёк|999,99|Организация/)
})

test('empty list, templates, validation and duplicate clicks, same retry after network loss',async ({page,context}) => {
  const calls:string[] = []
  await page.route('**/rpc/read_account_overview*',route => route.fulfill({ json:accountData(calls.length > 1 ? [item] : []) }))
  await page.route('**/rpc/create_account*',async route => {
    calls.push(route.request().postData()!)
    if (calls.length > 1) return route.fulfill({ json:item })
    await new Promise(done => setTimeout(done,150))
    await route.abort()
  })
  await page.setViewportSize({ width:320,height:720 })
  await login(page)
  await page.getByText('Добавить счёт',{ exact:true }).click()
  await page.getByLabel('Шаблон').selectOption({ label:'Revolut USD' })
  await expect(page.locator('#amount')).toHaveValue('')
  await expect(page.locator('#name')).toHaveValue('Revolut')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.locator('#amount').fill('0.009')
  await page.getByText('Сохранить').click()
  await expect(page.getByRole('alert')).toContainText('двух дробных')
  expect(calls).toHaveLength(0)
  await page.locator('#amount').fill('1234,56')
  await page.getByText('Поставить минус').click()
  await page.getByText('Сохранить').dblclick()
  await expect(page.getByText('Повторить сохранение')).toBeVisible()
  expect(calls).toHaveLength(1)
  await context.setOffline(true)
  await expect(page.getByText('Нет подключения к интернету')).toBeVisible()
  await context.setOffline(false)
  await page.getByText('Повторить сохранение').click()
  await expect(page.getByRole('heading',{ name:item.snapshot.name })).toBeVisible()
  expect(calls).toHaveLength(2)
  expect(calls[0]).toBe(calls[1])
  expect(JSON.parse(calls[0]!).payload.amount).toBe('-1234.56')
})

test('stale form offers refresh and preserves a concurrent edit',async ({page}) => {
  let changed = false
  await page.route('**/rpc/read_account_overview*',route => route.fulfill({
    json:accountData([changed ? { ...item,snapshot:{ ...item.snapshot,name:'Другой вариант' } } : item]),
  }))
  await page.route('**/rpc/update_account',route => {
    expect(route.request().postDataJSON().payload.expected).toEqual(item.snapshot)
    changed = true
    return route.fulfill({ status:400,json:{ code:'P0001',message:'stale_account' } })
  })
  await login(page)
  await page.getByText(item.snapshot.name,{ exact:true }).click()
  await page.getByText('Редактировать').click()
  await page.locator('#name').fill('Вариант')
  await page.getByText('Сохранить').click()
  await expect(page.getByRole('alert')).toContainText('другой вкладке')
  await page.getByText('Обновить данные').click()
  await expect(page.getByRole('heading',{ name:'Другой вариант' })).toBeVisible()
})

test('a failed read shows a retry, an empty archive has no demo rows',async ({page}) => {
  await page.route('**/rpc/read_account_overview*',route => route.fulfill({
    status:400,json:{ code:'P0001',message:'fixture error' },
  }))
  await login(page)
  await expect(page.getByRole('alert')).toContainText('Не удалось загрузить счета')
  await expect(page.locator('body')).not.toContainText('0,00')
  await page.unroute('**/rpc/read_account_overview*')
  await page.getByText('Повторить загрузку').click()
  await expect(page.getByText(item.snapshot.name,{ exact:true })).toBeVisible()
  await page.getByText('Архив',{ exact:true }).click()
  await expect(page.getByText('Архив пуст')).toBeVisible()
  await expect(page.getByText(item.snapshot.name,{ exact:true })).toHaveCount(0)
})

test('logout during an in-flight save clears the retry for the next session',async ({page}) => {
  let release!: () => void
  const delay = new Promise<void>(resolve => { release = resolve })
  await page.route('**/rpc/create_account*',async route => {
    await delay
    await route.fulfill({ json:item })
  })
  await login(page)
  await page.getByText('Добавить счёт').click()
  await page.locator('#name').fill('Неподтверждённый счёт')
  await page.locator('#amount').fill('81,12')
  await page.getByText('Сохранить').click()
  await expect(page.getByText('Сохраняем…')).toBeDisabled()
  await page.getByText('Выйти').click()
  await expect(page.locator('#login')).toBeVisible()
  const response = page.waitForResponse('**/rpc/create_account*')
  release()
  await response
  await expect(page.locator('#amount')).toHaveCount(0)
  await page.locator('#login').fill('fixture009')
  await page.locator('#password').fill(randomUUID())
  await page.getByText('Войти',{ exact:true }).click()
  await page.getByText('Пропустить').click()
  await expect(page.getByText(item.snapshot.name,{ exact:true })).toBeVisible()
  await expect(page.getByText('Повторить сохранение')).toHaveCount(0)
})

test('late read after logout never reaches the page', async ({page}) => {
  let release!: () => void
  const delay = new Promise<void>(resolve => { release = resolve })
  await page.route('**/rpc/read_account_overview*',async route => {
    await delay
    await route.fulfill({ json:accountData([item]) })
  })
  await login(page)
  await expect(page.getByText('Загружаем счета…')).toBeVisible()
  await page.getByText('Выйти').click()
  await expect(page.locator('#login')).toBeVisible()
  const response = page.waitForResponse('**/rpc/read_account_overview*')
  release()
  await response
  await expect(page.getByText(item.snapshot.name,{ exact:true })).toHaveCount(0)
})

for (const width of [320,1280]) test('transfer preview, fee and lost response at '+width,async ({page}) => {
  await page.setViewportSize({ width,height:800 })
  const dest = { ...item,id:randomUUID(),snapshot:{ ...item.snapshot,name:'Карта',currency_code:'EUR' } }
  const cat = { id:randomUUID(),type:'expense',parent_id:null,name:'Сборы',archived_at:null,version:2 }
  await page.route('**/rpc/read_account_overview*',route => route.fulfill({ json:accountData([item,dest]) }))
  await page.route('**/rpc/initialize_categories*',route => route.fulfill({ json:{ initialized:true } }))
  await page.route('**/rest/v1/categories?*',route => route.fulfill({ json:[cat] }))
  const writes:string[] = []
  const saved = { manual_transaction:'saved',id:randomUUID(),account:item.id,currency:'USD',eur:null,
    type:'transfer',date:'2026-01-02',amount:'1000.00',toAccount:dest.id,toCurrency:'EUR',toAmount:'900.00',
    toEur:'900.00',fee:{ id:randomUUID(),account:dest.id,currency:'EUR',amount:'3.00',eur:'3.00' } }
  await page.route('**/rpc/create_transaction*',route => {
    writes.push(route.request().postData()!)
    if (writes.length===1) return route.abort()
    return route.fulfill({ status:400,json:{ code:'P0001',message:'stale_category' } })
  })
  let checks = 0
  await page.route('**/rpc/resolve_transaction*',route => {
    expect(route.request().postDataJSON()).toEqual({ request_key:JSON.parse(writes[0]!).request_key,payload:{ owner:'alice' } })
    return route.fulfill({ json:++checks===1 ? { ...saved,fee:{} } : saved })
  })
  await login(page)
  const click = (name:string) => page.getByRole('button',{ name,exact:true }).click()
  await click('Внести')
  await click('Перевод')
  await page.locator('#entry-account').selectOption(item.id)
  await page.locator('#entry-to').selectOption(dest.id)
  await page.locator('#entry-date').fill('02012026')
  await page.locator('#entry-amount').fill('1000')
  await page.locator('#entry-credit').fill('900')
  await page.getByLabel('Учесть комиссию').check()
  await page.locator('#entry-payer').selectOption(dest.id)
  await page.locator('#entry-fee').fill('3')
  await page.locator('#entry-category').selectOption(cat.id)
  await expect(page.getByText('Карта · 897,00 €',{ exact:true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  await click('Сохранить')
  await click('Повторить сохранение')
  await expect(page.locator('#entry-amount')).toHaveCount(0)
  await click('Проверить результат')
  await expect(page.getByText('Комиссия · 3,00 € · Карта')).toBeVisible()
  expect(writes).toEqual([writes[0],writes[0]])
  expect(JSON.parse(writes[0]!).payload).toMatchObject({ type:'transfer',expected:item.snapshot,toExpected:dest.snapshot,
    fee:{ account:dest.id,amount:'3',version:2,category:cat.id } })
  expect(await page.evaluate(() => sessionStorage.getItem('pf.pending.alice'))).toBeNull()
  await expect(page.getByLabel('Учесть комиссию')).not.toBeChecked()
})

test('same currency transfer needs no category and blocks unsafe submission',async ({page}) => {
  const dest = { ...item,id:randomUUID(),snapshot:{ ...item.snapshot,name:'Резерв' },
    opening:{ date:'2026-01-02',amount:'1.00',eur:null } }
  await page.route('**/rpc/read_account_overview*',route => route.fulfill({ json:accountData([item,dest]) }))
  await page.route('**/rpc/initialize_categories*',route => route.fulfill({ json:{ initialized:true } }))
  await page.route('**/rest/v1/categories?*',route => route.fulfill({ json:[] }))
  let calls = 0
  await page.route('**/rpc/create_transaction*',async route => {
    calls++
    const { payload } = route.request().postDataJSON()
    expect(payload).toMatchObject({ amount:'500',toAmount:'500',fee:null,date:'2026-01-02' })
    await route.fulfill({ json:{ type:'transfer',account:item.id,toAccount:dest.id,date:payload.date,
      fee:null,amount:'500.00',toAmount:'500.00',currency:'USD',toCurrency:'USD',
      manual_transaction:'saved',id:randomUUID(),eur:null,toEur:null } })
  })
  await login(page)
  const click = (name:string) => page.getByRole('button',{ name,exact:true }).click()
  await click('Внести')
  await click('Перевод')
  await page.locator('#entry-account').selectOption(item.id)
  await page.locator('#entry-to').selectOption(dest.id)
  await expect(page.locator('#entry-credit')).toHaveCount(0)
  await page.locator('#entry-date').fill('01012026')
  await page.locator('#entry-amount').fill('500')
  await click('Сохранить')
  await expect(page.getByText('Дата раньше начального остатка.')).toBeVisible()
  await page.locator('#entry-date').fill('02012026')
  await page.getByLabel('Учесть комиссию').check()
  await expect(page.getByRole('button',{ name:'Сохранить',exact:true })).toBeDisabled()
  await page.getByLabel('Учесть комиссию').uncheck()
  await page.evaluate(() => {
    Object.assign(window,{ originalSetItem:Storage.prototype.setItem })
    Storage.prototype.setItem = () => { throw new Error() }
  })
  await click('Сохранить')
  await expect(page.getByText('Проверить результат')).toBeVisible()
  expect(calls).toBe(0)
  await page.evaluate(() => Reflect.set(Storage.prototype,'setItem',Reflect.get(window,'originalSetItem')))
  await click('Проверить результат')
  await page.getByRole('button',{ name:'Сохранить',exact:true }).evaluate(button => {
    const save = button as HTMLButtonElement
    save.click()
    save.click()
  })
  await expect(page.getByText('Операция сохранена')).toBeVisible()
  expect(calls).toBe(1)
})

for (const outcome of ['stale_account','stale_category','invalid_receipt','invalid_json','invalid_error'] as const) {
  test('DEV-016 lookup-only recovery after '+outcome,async ({page}) => {
    const malformed = outcome.startsWith('invalid_')
    const dest = { ...item,id:randomUUID(),history:false,balance:'0.00',
      snapshot:{ ...item.snapshot,name:'Карта',currency_code:'EUR' } }
    const cat = { id:randomUUID(),type:'expense',parent_id:null,name:'Сборы',archived_at:null,version:1 }
    const saved = { manual_transaction:'saved',id:randomUUID(),type:'transfer',date:'2026-01-02',
      account:item.id,currency:'USD',amount:'100.00',eur:null,toAccount:dest.id,toCurrency:'EUR',toAmount:'90.00',
      toEur:'90.00',fee:{ id:randomUUID(),account:dest.id,currency:'EUR',amount:'3.00',eur:'3.00' } }
    const writes:string[] = []
    let checks = 0
    await page.route('**/rpc/read_account_overview*',route => route.fulfill({ json:accountData([item,dest]) }))
    await page.route('**/rpc/initialize_categories*',route => route.fulfill({ json:{ initialized:true } }))
    await page.route('**/rest/v1/categories?*',route => route.fulfill({ json:[cat] }))
    await page.route('**/rpc/create_transaction*',route => {
      const { payload,request_key } = route.request().postDataJSON()
      writes.push(request_key)
      if (writes.length===1) {
        if (outcome==='invalid_json') return route.fulfill({ contentType:'application/json',body:'{' })
        if (outcome==='invalid_error') return route.fulfill({ status:400,json:{ code:'P0001',message:null } })
        if (outcome==='invalid_receipt') return route.fulfill({ json:{ ...saved,fee:null } })
        if (outcome==='stale_account') dest.snapshot.currency_code='USD'
        else cat.version++
        return route.fulfill({ status:400,json:{ code:'P0001',message:outcome } })
      }
      expect(payload.fee.version).toBe(cat.version)
      expect(payload.toExpected.currency_code).toBe(dest.snapshot.currency_code)
      const same = outcome==='stale_account'
      return route.fulfill({ json:{ ...saved,id:randomUUID(),toCurrency:dest.snapshot.currency_code,
        toAmount:same ? '100.00' : '90.00',toEur:same ? null : '90.00',
        fee:{ ...saved.fee,currency:dest.snapshot.currency_code,eur:same ? null : '3.00' } } })
    })
    await page.route('**/rpc/resolve_transaction*',route => {
      checks++
      expect(route.request().postDataJSON()).toEqual({ request_key:writes[0],payload:{ owner:'alice' } })
      if (malformed) return route.fulfill({ json:checks===1 ?
        { ...saved,toAmount:'91.00',toEur:'91.00' } : saved })
      if (checks===1) return route.fulfill({ status:400,json:{ code:'P0001',message:'not_saved' } })
      return route.fulfill({ json:{ manual_transaction:'not_saved' } })
    })
    const key = () => page.evaluate(() => sessionStorage.getItem('pf.pending.alice'))
    const click = (name:string) => page.getByRole('button',{ name,exact:true }).click()
    const save = page.getByRole('button',{ name:'Сохранить',exact:true })
    async function fill() {
      await page.locator('#entry-account').selectOption(item.id)
      await page.locator('#entry-to').selectOption(dest.id)
      await page.locator('#entry-date').fill('02012026')
      await page.locator('#entry-amount').fill('100')
      if (dest.snapshot.currency_code==='EUR') await page.locator('#entry-credit').fill('90')
      await page.getByLabel('Учесть комиссию').check()
      await page.locator('#entry-payer').selectOption(dest.id)
      await page.locator('#entry-fee').fill('3')
      await page.locator('#entry-category').selectOption(cat.id)
    }
    await login(page)
    await click('Внести')
    await click('Перевод')
    await fill()
    await save.click()
    await expect(page.getByText('Проверить результат')).toBeVisible()
    expect(await key()).toBe(writes[0])
    if (malformed) {
      expect(checks).toBe(0)
      await click('Проверить результат')
      await expect(page.getByText('Проверить результат')).toBeVisible()
      expect(await key()).toBe(writes[0])
    }
    await click('Проверить результат')
    if (!malformed) {
      await expect(page.getByRole('alert')).toContainText(outcome==='stale_account' ? 'Счёт недоступен' : 'Категория изменилась')
      expect(await key()).toBeNull()
      await expect(page.locator('#entry-account')).toHaveValue('')
      await expect(page.locator('#entry-to')).toHaveValue('')
      await expect(page.locator('#entry-amount')).toHaveValue('')
      await expect(page.getByLabel('Учесть комиссию')).not.toBeChecked()
      await fill()
      await expect(save).toBeDisabled()
      const confirm = page.getByLabel(/Подтверждаю новую операцию/)
      await expect(page.locator('#text-preview')).toHaveCount(0)
      await confirm.check()
      await page.locator('#entry-description').fill('Исправлено')
      await expect(save).toBeDisabled()
      await confirm.check()
      await save.click()
    }
    await expect(page.getByText('Операция сохранена')).toBeVisible()
    expect(checks).toBe(2)
    expect(await key()).toBeNull()
    expect(writes.length).toBe(malformed ? 1 : 2)
    expect(new Set(writes).size).toBe(writes.length)
  })
}

test('historical reconciliation requires a fresh confirmation and recovers in Transactions',async ({page}) => {
  await page.setViewportSize({ width:320,height:780 })
  let reads = 0
  const keys:string[] = []
  const click = (name:string) => page.getByRole('button',{ name,exact:true }).click()
  const preview = { today:'2026-12-01',revision:'b'.repeat(64),difference:'-40.00',balance:'1240.00',eur:null }
  const refreshed = { ...preview,revision:'a'.repeat(64),balance:'1250.00',difference:'-50.00' }
  await page.route('**/rpc/preview_reconciliation*',route => {
    const { payload } = route.request().postDataJSON()
    expect(payload.date).toBe('2026-01-02')
    return route.fulfill({ json:payload.actual==='1240' ? { ...preview,difference:'0.00',eur:'0.00' } :
      ++reads===1 ? preview : refreshed })
  })
  await page.route('**/rpc/create_transaction*',route => {
    const { request_key:key,payload } = route.request().postDataJSON()
    keys.push(key)
    expect(payload.preview).toEqual(keys.length===1 ? preview : refreshed)
    return keys.length===1 ? route.fulfill({ status:400,json:{ code:'P0001',message:'stale_preview' } }) : route.abort()
  })
  await page.route('**/rpc/resolve_transaction*',route => {
    const { request_key:key,payload } = route.request().postDataJSON()
    expect(payload).toEqual({ owner:'alice' })
    expect(key).toBe(keys.at(-1))
    return route.fulfill({ json:keys.length===1 ? { manual_transaction:'not_saved' } :
      { manual_transaction:'saved',type:'adjustment',account:item.id,currency:'USD',date:'2026-01-02',
        actual:'1200',id:randomUUID(),preview:refreshed } })
  })
  await page.route('**/rpc/initialize_categories*',route => route.fulfill({ json:{ initialized:true } }))
  await page.route('**/rest/v1/categories?*',route => route.fulfill({ json:[] }))
  await login(page)
  await page.getByText(item.snapshot.name,{ exact:true }).click()
  await click('Сверить остаток')
  await page.locator('#reconcile-date').fill('02012026')
  await expect(page.getByText(/все последующие остатки/)).toBeVisible()
  await page.locator('#reconcile-actual').fill('1240')
  await click('Рассчитать разницу')
  await expect(page.getByText(/Остатки совпадают/)).toBeVisible()
  await expect(page.getByText('Подтвердить корректировку')).toHaveCount(0)
  await page.locator('#reconcile-actual').fill('1200')
  await click('Рассчитать разницу')
  await expect(page.getByText('Разница · −40,00 USD')).toBeVisible()
  expect(keys).toHaveLength(0)
  await click('Подтвердить корректировку')
  await expect(page.getByText('Разница · −50,00 USD')).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('подтвердите ещё раз')
  expect(keys).toHaveLength(1)
  await click('Подтвердить корректировку')
  await expect(page.getByText('Повторить сохранение')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('pf.pending.alice'))).toBe(keys[1])
  await click('Внести')
  await expect(page.getByText('Корректировка сохранена')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('pf.pending.alice'))).toBeNull()
  expect(keys).toHaveLength(2)
  expect(keys[0]).not.toBe(keys[1])
})

test('history aborts late requests on navigation and logout',async ({page}) => {
  await page.route('**/rest/v1/accounts?*',route => route.fulfill({ json:[] }))
  await page.route('**/rest/v1/categories?*',route => route.fulfill({ json:[] }))
  await page.addInitScript(() => {
    const fetch = window.fetch
    window.fetch = (input,init) => {
      if (String(input).includes('/rpc/read_history')) {
        sessionStorage.setItem('test-aborted','waiting')
        return new Promise((_,reject) => init?.signal?.addEventListener('abort',() => {
          sessionStorage.setItem('test-aborted','yes')
          reject(new DOMException('Aborted','AbortError'))
        }))
      }
      return fetch(input,init)
    }
  })
  await login(page)
  for (const target of ['Счета','Выйти']) {
    await page.evaluate(() => sessionStorage.removeItem('test-aborted'))
    await page.getByRole('button',{name:'История'}).click()
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('test-aborted'))).toBe('waiting')
    await page.getByRole('button',{name:target,exact:true}).click()
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('test-aborted'))).toBe('yes')
  }
  await expect(page.locator('#login')).toBeVisible()
})

test('history rejects an invalid initial page and renders signed sides after retry',async ({page}) => {
  const outgoing = {name:'Источник',currency:'USD',amount:'2.0000',eur:null}
  const incoming = {name:'Получатель',currency:'RUB',amount:'3.0000',eur:'0.00'}
  const rows = [
    {type:'opening',incoming},{type:'opening',outgoing},
    {type:'adjustment',incoming},{type:'adjustment',outgoing},
    {type:'asset_sale',incoming},{type:'transfer',incoming,outgoing},
    {type:'transfer',incoming:{...incoming,eur:null},outgoing},
  ].map((item,i) => ({id:randomUUID(),date:'2026-01-01',time:'2026-01-01T10:00:00.00000'+(9-i)+'Z',
    category:null,description:null,parent:null,deleted:i===6,incoming:null,outgoing:null,...item}))
  let valid=false
  await page.route('**/rest/v1/accounts?*',r => r.fulfill({ json:[] }))
  await page.route('**/rest/v1/categories?*',r => r.fulfill({ json:[] }))
  await page.route('**/rpc/read_history*',r => r.fulfill({ json:{more:false,
    rows:valid ? rows.filter(row => !row.deleted || r.request().postDataJSON().deletion==='all') : [rows[0],null]} }))
  await login(page)
  await page.getByRole('button',{name:'История'}).click()
  await expect(page.getByRole('alert')).toContainText('проверить данные истории')
  const items = page.getByRole('listitem')
  await expect(items).toHaveCount(0)
  valid=true
  await page.getByRole('button',{name:'Повторить',exact:true}).click()
  await expect(items).toHaveCount(6)
  for (const [index,label] of ['Начальный остаток','Корректировка'].entries()) {
    await expect(items.nth(index*2)).toContainText(label)
    await expect(items.nth(index*2)).toContainText('+3,00 RUB · 0,00 €')
    await expect(items.nth(index*2+1)).toContainText(label)
    await expect(items.nth(index*2+1)).toContainText('−2,00 USD · нет курса')
  }
  await expect(items.nth(4)).toContainText('Продажа имущества')
  await expect(items.nth(5)).toContainText('−2,00 USD · нет курса')
  await expect(items.nth(5)).toContainText('+3,00 RUB · 0,00 €')
  await page.getByLabel('Статус').selectOption('all')
  await page.getByRole('button',{name:'Применить'}).click()
  await expect(items).toHaveCount(7)
  await expect(items.last()).toContainText('Удалена')
  await expect(items.last().getByText(/нет курса/)).toHaveCount(2)
})

test('history keeps exact cursors, archived filters and pending writes isolated',async ({page}) => {
  await page.setViewportSize({ width:320,height:800 })
  const click = (name:string) => page.getByRole('button',{ name,exact:true }).click()
  const archived = { id:randomUUID(),name:'Тест',archived_at:'2026-01-01' }
  const category = { ...archived,id:randomUUID(),type:'expense' }
  await page.route('**/rest/v1/accounts?*',route => route.fulfill({ json:[{ ...archived,currency_code:'USD' }] }))
  const first = Array.from({length:500},(_,i) => ({...category,name:'Категория '+i,id:String(i).padStart(3,'0')}))
  const pages = new Set<string>()
  await page.route('**/rest/v1/categories?*',route => {
    const params = new URL(route.request().url()).searchParams
    pages.add([params.get('limit'),params.get('id'),params.get('user_id')].join('/'))
    return route.fulfill({ json:params.has('id') ? [category] : [...first,category] })
  })
  const calls:unknown[] = []
  const row = { date:'2026-01-01',time:'2026-01-01T10:00:00.123456Z',type:'expense',deleted:false,
    category:'Тест',description:null,incoming:null,parent:null,
    outgoing:{ name:'Тест',currency:'USD',amount:'9999999999999999.9900',eur:null } }
  const rows = Array.from({length:50},() => ({ ...row,id:randomUUID() })).sort((a,b) => a.id>b.id ? -1 : 1)
  const last = { ...row,id:randomUUID(),time:'2026-01-01T10:00:00.123455Z',description:'Последняя' }
  let corrupt=true
  await page.route('**/rpc/read_history*',route => {
    const body = route.request().postDataJSON()
    calls.push(body)
    if (body.cursor_id && corrupt) {
      corrupt=false
      return route.fulfill({ json:{ rows:[last,{ ...last,id:randomUUID(),outgoing:null }],more:false } })
    }
    return route.fulfill({ json:body.search_text ? { rows:[],more:false } : body.cursor_id ?
      { rows:[last],more:false } : { rows,more:true } })
  })
  await login(page)
  await page.evaluate(() => sessionStorage.setItem('pf.pending.alice','pending'))
  const other:string[] = []
  page.on('request',req => {
    if (req.url().includes('/rpc/') && !req.url().includes('/rpc/read_history')) other.push(req.url())
  })
  await click('История')
  await expect(page.getByRole('listitem')).toHaveCount(50)
  await expect(page.getByRole('listitem').first()).toContainText('−9 999 999 999 999 999,99 USD · нет курса')
  await expect(page.getByText(/Есть операция без подтверждения/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await click('Показать ещё')
  await expect(page.getByRole('alert')).toContainText('проверить данные истории')
  await expect(page.getByRole('listitem')).toHaveCount(50)
  await expect(page.getByText('Последняя')).toHaveCount(0)
  const retryCursor = calls.at(-1)
  await click('Повторить')
  await expect(page.getByText('Последняя')).toBeVisible()
  await expect(page.getByRole('listitem')).toHaveCount(51)
  expect(calls.at(-1)).toEqual(retryCursor)
  expect(calls.at(-1)).toEqual({ deletion:'active',cursor_time:row.time,cursor_date:row.date,cursor_id:rows[49]!.id })
  await page.getByLabel('Поиск по описанию').fill('%_')
  await page.getByLabel('Дата с').fill('01012026')
  await page.getByLabel('Дата по').fill('31122025')
  await expect(page.getByRole('button',{name:'Применить'})).toBeDisabled()
  await page.getByLabel('Дата по').fill('01.01.2026')
  await page.getByRole('combobox',{ name:'Счёт' }).selectOption({ label:'Тест · USD (архив)' })
  await click('Загрузить ещё · категории')
  await page.getByRole('combobox',{ name:'Категория' }).selectOption({ label:'Тест · Расход (архив)' })
  expect([...pages]).toEqual(['501//eq.alice','501/gt.499/eq.alice'])
  await page.getByLabel('Тип операции').selectOption('expense')
  await page.getByLabel('Статус').selectOption('deleted')
  await click('Применить')
  await expect(page.getByText('Нет подходящих операций')).toBeVisible()
  expect(calls.at(-1)).toEqual({ search_text:'%_',account_filter:archived.id,category_filter:category.id,
    start_date:row.date,end_date:row.date,kind:'expense',deletion:'deleted' })
  await click('Сбросить фильтры')
  await expect(page.getByRole('listitem')).toHaveCount(50)
  expect(calls.at(-1)).toEqual({ deletion:'active' })
  expect(other).toEqual([])
  expect(await page.evaluate(() => sessionStorage.getItem('pf.pending.alice'))).toBe('pending')
})

test('Accounts blocks a second write until an unanswered expense resolves',async ({page}) => {
  const click = (name:string) => page.getByRole('button',{ name,exact:true }).click()
  const cat = { id:randomUUID(),type:'expense',parent_id:null,name:'Тест',archived_at:null,version:1 }
  await page.route('**/rpc/initialize_categories*',route => route.fulfill({ json:{ initialized:true } }))
  await page.route('**/rest/v1/categories?*',route => route.fulfill({ json:[cat] }))
  await page.route('**/rpc/create_transaction*',route => route.abort())
  let lookups=0
  await page.route('**/rpc/resolve_transaction*',route => ++lookups===1 ?
    route.fulfill({ status:400,json:{ code:'P0001',message:'not_saved' } }) :
    route.fulfill({ json:{ manual_transaction:'not_saved' } }))
  await login(page)
  await click('Внести')
  await page.locator('#entry-account').selectOption(item.id)
  await page.locator('#entry-category').selectOption(cat.id)
  await page.locator('#entry-amount').fill('10')
  await click('Сохранить')
  await expect(page.getByText('Повторить сохранение')).toBeVisible()
  await click('Счета')
  await expect(page.getByText('Проверить результат')).toBeVisible()
  await expect(page.getByText(item.snapshot.name)).toHaveCount(0)
  const resolved=page.waitForResponse('**/rpc/resolve_transaction*')
  await click('Проверить результат')
  await resolved
  expect(lookups).toBe(2)
  await click('К списку')
  await expect(page.getByText(item.snapshot.name,{ exact:true })).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('pf.pending.alice'))).toBeNull()
})

test('UI-08 opening edit rejects a stale version, reloads and confirms zero separately',async ({page}) => {
  await page.setViewportSize({ width:320,height:800 })
  const id = randomUUID()
  const date = '2026-01-01'
  const row = { id,type:'opening',parent:null,date,time:date+'T12:00:00.000000Z',
    deleted:false,description:null,category:null,incoming:null,
    outgoing:{ name:item.snapshot.name,currency:'USD',amount:'2.0000',eur:null } }
  let version = 1
  const calls:string[] = []
  await page.route('**/rest/v1/accounts?*',r => r.fulfill({ json:[] }))
  await page.route('**/rest/v1/categories?*',r => r.fulfill({ json:[] }))
  await page.route('**/rpc/read_history*',r => r.fulfill({ json:{ rows:[row],more:false } }))
  await page.route('**/rpc/read_transaction*',r => r.fulfill({ json:{
    guard:{id,version,root:id,rootVersion:version,fee:null,feeVersion:null},events:[],
    parent:null,fee:null,linked:false,fromRate:null,toRate:null,
    references:[{id:item.id,type:'wallet',currency:'USD',name:item.snapshot.name}],
    item:{ id,version,type:'opening',description:null,operation_date:date,from_amount:'2.0000',
      created_at:row.time,updated_at:row.time,fx_status:'missing',from_fx_rate_id:null,to_fx_rate_id:null,
      from_account_id:item.id,to_account_id:null,to_amount:null,from_amount_eur:null,to_amount_eur:null,
      parent_transaction_id:null,deleted_at:null,source:'manual',category_id:null,deleted_with_parent:false },
  } }))
  await page.route('**/rpc/create_transaction*',r => {
    calls.push(r.request().postData()!)
    version++
    return r.fulfill({ status:400,json:{code:'P0001',message:'stale_transaction'} })
  })
  await page.route('**/rpc/resolve_transaction*',r => r.fulfill({json:{manual_transaction:'not_saved'}}))
  await login(page)
  const click = (name:string) => page.getByRole('button',{name,exact:true}).click()
  await click('История')
  await click('Открыть операцию')
  await click('Редактировать')
  const amount = page.getByLabel('Начальный остаток со знаком')
  await expect(amount).toHaveValue('-2,00')
  await amount.fill('-2,05')
  await click('Сохранить изменения')
  await expect(page.getByRole('alert')).toContainText('уже изменилась')
  expect(JSON.parse(calls[0]!).payload.changes.amount).toBe('-2.05')
  await click('Загрузить актуальную запись')
  await expect(page.getByText(/Версия 2/)).toBeVisible()
  await click('Редактировать')
  await amount.fill('0')
  await click('Перейти к удалению')
  await expect(page.getByText(/будут пересчитаны/)).toBeVisible()
  await click('Отмена')
  expect(calls).toHaveLength(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

test('UI-08 refuses incomplete detail and renders both loan payment sides read-only',async ({page}) => {
  await page.setViewportSize({ width:320,height:800 })
  const id = randomUUID()
  const date = '2026-01-01'
  const time = date+'T12:00:00.123456Z'
  const wallet = { id:item.id,name:item.snapshot.name,currency:'USD',type:'wallet' }
  const loan = { id:randomUUID(),name:'Тестовый кредит',currency:'USD',type:'loan' }
  const side = { currency:'USD',amount:'7.2500',eur:null }
  const row = { id,type:'transfer',date,time,description:null,category:null,parent:null,deleted:false,
    outgoing:{ ...side,name:wallet.name },incoming:{ ...side,name:loan.name } }
  const tx = { id,type:'transfer',version:1,source:'manual',operation_date:date,created_at:time,updated_at:time,
    from_account_id:wallet.id,to_account_id:loan.id,from_amount:side.amount,to_amount:side.amount,
    from_amount_eur:null,to_amount_eur:null,from_fx_rate_id:null,to_fx_rate_id:null,fx_status:'missing',
    parent_transaction_id:null,category_id:null,description:null,deleted_at:null,deleted_with_parent:false }
  const detail = { item:tx,linked:true,parent:null,fee:null,fromRate:null,toRate:null,references:[wallet,loan],
    guard:{ id,version:1,root:id,rootVersion:1,fee:null,feeVersion:null },events:[{ action:'create',version:1,at:time }] }
  const replies = [{ ...detail,references:[wallet] },{ ...detail,item:{ ...tx,source:'invalid' } },
    { ...detail,events:[{action:'bad',at:time,version:1}] },{ ...detail,item:{ ...tx,to_account_id:'bad' } },detail]
  let writes = 0
  await page.route('**/rest/v1/accounts?*',r => r.fulfill({ json:[item] }))
  await page.route('**/rest/v1/categories?*',r => r.fulfill({ json:[] }))
  await page.route('**/rpc/read_history*',r => r.fulfill({ json:{ rows:[row],more:false } }))
  await page.route('**/rpc/read_transaction*',r => r.fulfill({ json:replies.shift() }))
  await page.route('**/rpc/create_transaction*',r => { writes++; return r.abort() })
  const click = (name:string) => page.getByRole('button',{name,exact:true}).click()
  await login(page)
  await click('История')
  await click('Открыть операцию')
  for (let i=0;i<4;i++) {
    await expect(page.getByRole('alert')).toContainText('проверить данные операции')
    await expect(page.getByRole('article')).toHaveCount(0)
    await click('Загрузить актуальную запись')
  }
  await expect(page.getByText('Тестовый кошелёк · −7,25 USD · нет курса',{exact:true})).toBeVisible()
  await expect(page.getByText('Тестовый кредит · +7,25 USD · нет курса',{exact:true})).toBeVisible()
  await expect(page.getByText(/только в составе платежа/)).toBeVisible()
  await expect(page.getByRole('button',{ name:/Редактировать|Удалить|Восстановить/ })).toHaveCount(0)
  expect(writes).toBe(0)
  expect(replies).toHaveLength(0)
})

async function recoveryRows(page:Page,replace?:unknown,owner='alice') {
  return page.evaluate(({replace,owner})=>new Promise<unknown>((resolve,reject)=>{
    const db=indexedDB.open('personal-finance.recovery.v1',1)
    db.onupgradeneeded=()=>db.result.createObjectStore('pending')
    db.onerror=()=>reject()
    db.onsuccess=()=>{
      const tx=db.result.transaction('pending','readwrite')
      const table=tx.objectStore('pending')
      if (replace!==undefined) table.put(replace,owner)
      const request=table.get(owner)
      tx.oncomplete=()=>{ db.result.close(); resolve(request.result) }
      tx.onabort=()=>reject()
    }
  }),{replace,owner})
}

test('DEV-020 recovery after logout keeps only the technical key and rejects mismatched status',async ({page})=>{
  const writes:string[]=[]
  await page.route('**/rpc/create_account*',route=>{
    writes.push(route.request().postDataJSON().request_key)
    return route.abort()
  })
  let attempts=0
  await page.route('**/rpc/resolve_command*',route=>{
    expect(route.request().postDataJSON()).toEqual({request_key:writes[0],payload:{owner:'alice',family:'account'}})
    return route.fulfill({json:{family:++attempts===1?'category':'account',state:'saved'}})
  })
  await page.route('**/rest/v1/categories?*',route=>route.fulfill({json:[]}))
  await login(page)
  await page.getByText('Добавить счёт').click()
  await page.locator('#name').fill('Sensitive fixture')
  await page.locator('#amount').fill('43,56')
  await page.getByText('Сохранить').click()
  await page.getByText('Повторить сохранение').waitFor()
  await page.getByText('Выйти').click()
  await page.locator('#login').waitFor()
  const marker=[{family:'account',key:writes[0]}]
  expect(await recoveryRows(page)).toEqual(marker)
  expect(attempts).toBe(0)
  await login(page)
  await expect(page.getByText(/Перед новой записью/)).toBeVisible()
  expect(attempts).toBe(0)
  await page.getByRole('button',{name:'Внести'}).click()
  await page.getByText('Проверить результат',{exact:true}).waitFor()
  expect(await recoveryRows(page)).toEqual(marker)
  await page.getByText('Проверить результат',{exact:true}).click()
  await expect(page.getByText(/Запрос подтверждён/)).toBeVisible()
  expect(await recoveryRows(page)).toBeUndefined()
  expect(writes).toHaveLength(1)
  expect(attempts).toBe(2)
})

test('DEV-020 corrupted storage and missing coordination block writes before delivery',async ({page})=>{
  await login(page)
  await page.getByText('Добавить счёт').click()
  await page.locator('#name').fill('Fixture')
  await page.locator('#amount').fill('10')
  const corrupt=[{family:'fx',key:'bad'}]
  await recoveryRows(page,corrupt)
  const calls:string[]=[]
  page.on('request',r=>{ if (/rpc\/(create_account|initialize_categories|resolve_command|create_transaction)/.test(r.url())) calls.push(r.url()) })
  await page.getByText('Сохранить').click()
  await expect(page.getByText(/Запись заблокирована/)).toBeVisible()
  expect(await recoveryRows(page)).toEqual(corrupt)
  await page.evaluate(()=>Object.defineProperty(navigator,'locks',{value:undefined}))
  await page.getByRole('button',{name:'Внести'}).click()
  await page.getByText('Проверить результат',{exact:true}).waitFor()
  expect(calls).toEqual([])
})

test('DEV-020 imports a legacy UUID and never consumes another owner or a newer generation',async ({page})=>{
  const old=randomUUID(),next=randomUUID()
  const foreign=[{family:'category',key:randomUUID()}]
  await login(page)
  await page.getByText('Добавить счёт').waitFor()
  await recoveryRows(page,foreign,'bob')
  await page.evaluate(key=>sessionStorage.setItem('pf.pending.alice',key),old)
  const newer=[{family:'account',key:next}]
  let resolved=0
  await page.route('**/rpc/resolve_transaction*',async route=>{
    expect(route.request().postDataJSON().request_key).toBe(old)
    expect(await recoveryRows(page)).toEqual([{family:'manual',key:old}])
    await recoveryRows(page,newer)
    resolved++
    await route.fulfill({json:{manual_transaction:'not_saved'}})
  })
  await page.getByRole('button',{name:'Внести'}).click()
  await page.getByText('Проверить результат',{exact:true}).waitFor()
  expect(resolved).toBe(1)
  expect(await recoveryRows(page)).toEqual(newer)
  expect(await recoveryRows(page,undefined,'bob')).toEqual(foreign)
})

test('DEV-020 recovery routes each family and replays only the fixed initialization command',async ({page})=>{
  const calls:string[]=[]
  await page.route('**/rest/v1/categories?*',route=>route.fulfill({json:[]}))
  await page.route('**/rpc/initialize_categories*',route=>{
    expect(route.request().postDataJSON()).toEqual({})
    calls.push('initialization')
    return route.fulfill({json:{initialized:true}})
  })
  let key=randomUUID()
  await page.route('**/rpc/resolve_command*',route=>{
    const body=route.request().postDataJSON()
    const family=body.payload.family
    expect(body).toEqual({request_key:key,payload:{owner:'alice',family}})
    calls.push(family)
    return route.fulfill({json:{family,state:family==='fx'?'unchanged':'not_saved'}})
  })
  await login(page)
  for (const [family,message] of [
    ['category',/Запрос не был сохранён/],['fx',/Запрос выполнен без изменений/],['initialization',/Запрос подтверждён/],
  ] as const) {
    await page.getByText('Добавить счёт').waitFor()
    key=randomUUID()
    await recoveryRows(page,[{family,key:family==='initialization'?'7017fe07-f777-45af-82a4-4f281feaa871':key}])
    await page.getByRole('button',{name:'Внести'}).click()
    await page.getByText(message).waitFor()
    expect(await recoveryRows(page)).toBeUndefined()
    await page.getByRole('button',{name:'Счета',exact:true}).click()
  }
  expect(calls).toEqual(['category','fx','initialization'])
})

test('DEV-020 unavailable durable store prevents creating a new request',async ({page})=>{
  await login(page)
  await page.getByText('Добавить счёт').click()
  await page.locator('#name').fill('Unavailable')
  await page.locator('#amount').fill('10')
  const writes:string[]=[]
  page.on('request',r=>{ if (r.url().includes('/rpc/create_account')) writes.push(r.url()) })
  await page.evaluate(()=>Object.defineProperty(window,'indexedDB',{value:undefined}))
  await page.getByText('Сохранить').click()
  await expect(page.getByText(/Запись заблокирована/)).toBeVisible()
  expect(writes).toEqual([])
})

for (const failAt of [1,2]) test('DEV-020 committed account survives notification failure '+failAt,async ({page})=>{
  const keys:string[]=[]
  await page.route('**/rpc/read_account_overview*',route=>route.fulfill({json:accountData(keys.length?[item]:[])}))
  await page.route('**/rpc/create_account*',route=>{
    keys.push(route.request().postDataJSON().request_key)
    return route.fulfill({json:item})
  })
  await login(page)
  await page.getByText('Добавить счёт',{exact:true}).click()
  await page.locator('#name').fill(item.snapshot.name)
  await page.locator('#amount').fill('10')
  await page.evaluate(failAt=>{
    let n=0
    const post=BroadcastChannel.prototype.postMessage
    BroadcastChannel.prototype.postMessage=function(data:unknown) {
      if (this.name==='personal-finance.recovery.v1' && ++n===failAt) {
        document.documentElement.dataset.failure=String(n)
        throw new DOMException('Injected')
      }
      post.call(this,data)
    }
  },failAt)
  await page.getByText('Сохранить').click()
  await expect(page.getByRole('heading',{name:item.snapshot.name})).toBeVisible()
  expect(await page.locator('html').getAttribute('data-failure')).toBe(String(failAt))
  expect(await recoveryRows(page)).toBeUndefined()
  await expect(page.getByText(/Запись заблокирована|Повторить сохранение/)).toHaveCount(0)
  expect(keys).toHaveLength(1)
})
