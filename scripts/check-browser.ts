import { randomInt } from 'node:crypto'
import { checkTextParser } from './check-text-parser.ts'
import { checkRecovery,evidence,notificationFault,verifyFault } from './check-recovery.ts'
import { chromium, type Page } from '@playwright/test'
import { createServer } from 'vite'
import { localOrigin } from '../src/lib/supabase/config.ts'
import { simultaneousAttempts } from '../tests/e2e/pin-lockout.ts'

export async function browserCheck(key: string, login: string, password: string,sql:(s:string)=>string) {
  const server = await createServer({
    mode: 'development',
    server: { host: '127.0.0.1', port: 5177, strictPort: true },
    define: {
      'import.meta.env.VITE_APP_ENV': JSON.stringify('local'),
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(localOrigin),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(key),
    },
  })
  const launch = () => chromium.launch(process.platform === 'win32' && process.env.PW_BROWSER !== 'chromium'
    ? { channel: 'msedge' } : {})
  const origin = 'http://127.0.0.1:5177'
  const pin = '0' + String(randomInt(1000)).padStart(3, '0')
  const unlock = async (tab: Page) => {
    await tab.locator('#pin').fill(pin)
    await tab.getByText('Продолжить', { exact: true }).click()
    await tab.getByText('Вы вошли в приложение').waitFor()
  }
  let browser = await launch()
  try {
    await server.listen()
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(origin)
    await page.locator('#login').fill(login)
    await page.locator('#password').fill(password)
    await page.getByText('Войти', { exact: true }).click()
    await page.locator('#pin').fill(pin)
    await page.locator('#confirmation').fill(pin)
    await page.getByText('Установить PIN').click()
    await page.getByText('Вы вошли в приложение').waitFor()
    const click = (name:string) => page.getByRole('button',{ name,exact:true }).click()
    await click('Добавить счёт')
    await page.getByLabel('Шаблон').selectOption({ label:'Revolut USD' })
    await page.locator('#name').fill('Browser fixture')
    await page.locator('#amount').fill('-1234,56')
    // Drop the reply only after the actual database transaction succeeded.
    let firstKey = ''
    let replayed = false
    await page.route('**/rpc/create_account*',async route => {
      const key = route.request().postDataJSON().request_key
      if (firstKey) {
        replayed = key === firstKey
        return route.continue()
      }
      firstKey = key
      const res = await route.fetch()
      if (!res.ok()) return route.fulfill({ response:res })
      await route.abort()
    })
    await click('Сохранить')
    await click('Повторить сохранение')
    await page.getByText(/Списание/).waitFor()
    if (!replayed || !await page.getByText('Архивировать',{ exact:true }).isDisabled()) throw new Error()
    await click('Редактировать')
    if (!await page.getByLabel('Тип счёта').isDisabled() || !await page.getByLabel('Валюта').isDisabled()) throw new Error()
    await page.locator('#name').fill('Locked fixture')
    await click('Сохранить')
    await page.getByRole('heading',{ name:'Locked fixture' }).waitFor()
    await click('К списку')
    await page.getByText('Locked fixture',{ exact:true }).waitFor()
    if (await page.getByText('−1 234,56 USD').count() !== 1) throw new Error()
    await page.getByText('Оценка в EUR неполная').waitFor()
    await click('Курсы валют')
    await page.getByText(/Нет подходящего курса/).waitFor()
    await page.locator('#fx-value').fill('0,5')
    await click('Проверить курс')
    const quote=evidence(sql,'fx')
    let dropped=false
    await page.route('**/rpc/add_manual_rate*',async route=>{
      quote.attempt(route.request().postDataJSON().request_key)
      if (dropped) return route.continue()
      const response=await route.fetch()
      if (!response.ok()) return route.fulfill({response})
      dropped=true
      return route.abort()
    })
    await notificationFault(page)
    await click('Подтвердить курс')
    await click('Повторить сохранение')
    await page.getByText('Курс сохранён').waitFor()
    await verifyFault(page,2)
    quote.verify()
    await page.getByRole('checkbox').check()
    await click('Подтвердить пересчёт (1)')
    await page.getByText('Нет пропусков').waitFor()
    await click('К списку счетов')
    await page.getByText('−617,28 €',{ exact:true }).waitFor()
    await page.getByText('Locked fixture',{ exact:true }).click()
    await page.getByText(/Зафиксировано · −617,28/).waitFor()
    await click('К списку')
    console.log('Ручной курс, подтверждение, первая историческая оценка и текущий итог проверены.')
    await click('Добавить счёт')
    await page.locator('#name').fill('Archive fixture')
    await page.locator('#amount').fill('0')
    await click('Сохранить')
    await click('Архивировать')
    await click('Подтвердить архивирование')
    await page.getByRole('button',{ name:/Archive fixture/ }).click()
    await page.getByText('В архиве · Только просмотр').waitFor()
    console.log('Реальный RPC — потеря ответа после записи, повтор, изменение и архив проверены.')
    await click('Ещё')
    await click('Категории')
    await click('Добавить категорию')
    await page.locator('#category-name').fill('Browser fixture')
    await page.getByLabel('Родительская категория').selectOption({ label:'Питание' })
    const category=evidence(sql,'category')
    await notificationFault(page)
    let original = ''
    await page.route('**/rpc/create_category*',async route => {
      category.attempt(route.request().postDataJSON().request_key)
      const body = route.request().postData()!
      if (original) {
        if (body!==original) return route.abort()
        return route.continue()
      }
      original = body
      const result = await route.fetch()
      if (!result.ok()) return route.fulfill({ response:result })
      return route.abort()
    })
    await click('Сохранить')
    await click('Повторить сохранение')
    await click('Питание / Browser fixture')
    await verifyFault(page,2)
    category.verify()
    await page.getByLabel('Родительская категория').selectOption('')
    await page.locator('#category-name').fill('Renamed')
    await click('Сохранить')
    await click('Renamed')
    await click('Архивировать')
    await click('Подтвердить архивирование')
    await click('Открыть архив')
    await click('Renamed')
    await click('Восстановить')
    await click('К активным')
    await page.getByRole('button',{ name:'Renamed',exact:true }).waitFor()
    await click('Счета')
    console.log('Категории — повтор после потери ответа, перенос, правка, архив и возврат проверены.')
    const times = await page.evaluate(async () => {
      const { derivePin } = await import('/src/features/auth/pin.ts' as string)
      const results: number[] = []
      for (let i = 0; i < 7; i++) {
        const salt = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
        const digits = String(crypto.getRandomValues(new Uint16Array(1))[0]! % 10000).padStart(4,'0')
        const before = performance.now()
        await derivePin(digits, salt)
        results.push(Math.round(performance.now() - before))
      }
      return results.sort((a,b) => a-b)
    })
    console.log('PBKDF2, 7 замеров в мс (мин / медиана / макс.)', times[0], times[3], times[6])
    // Simulate the end of the access token lifetime without changing Auth config.
    await page.evaluate(() => {
      const key = 'personal-finance.auth.v1'
      const session = JSON.parse(localStorage.getItem(key)!)
      session.expires_at = Math.floor(Date.now() / 1000) - 1
      localStorage.setItem(key, JSON.stringify(session))
    })
    await Promise.all([
      page.waitForResponse(response => response.url().includes('grant_type=refresh_token') && response.ok()),
      page.reload(),
    ])
    const checkHidden = async (tab:Page) => {
      if (await tab.getByText(/Locked fixture|Archive fixture|1 234,56|First edit|Updated category|Stale category/).count()) throw new Error()
    }
    await page.locator('#pin').waitFor()
    await checkHidden(page)
    await unlock(page)
    await page.getByText('Locked fixture',{ exact:true }).waitFor()
    console.log('Вход, PIN, автоматическое обновление и перезагрузка с реальным Auth проверены.')
    await click('Внести')
    await page.locator('#entry-account').selectOption({ index:1 })
    await page.locator('#entry-category').selectOption({ label:'Питание' })
    await page.locator('#entry-amount').fill('0,05')
    await page.locator('#entry-description').fill('Manual fixture')
    const verifyManualControl=await checkTextParser(page,sql)
    let proof=evidence(sql,'expense')
    await notificationFault(page)
    let manualKey = ''
    let recovered = false
    let adjustmentWrites = 0
    await page.route('**/rpc/create_transaction*',async route => {
      proof.attempt(route.request().postDataJSON().request_key)
      // Count attempts before the lost-response fixture can suppress a duplicate.
      if (route.request().postDataJSON().payload.type==='adjustment') adjustmentWrites++
      if (manualKey) return route.abort()
      manualKey = route.request().postDataJSON().request_key
      const result = await route.fetch()
      if (!result.ok()) return route.fulfill({ response:result })
      return route.abort()
    })
    await page.route('**/rpc/resolve_transaction*',route => {
      const body = route.request().postDataJSON()
      recovered = !!manualKey && body.request_key===manualKey && Object.keys(body.payload).join()==='owner'
      return route.continue()
    })
    await click('Сохранить')
    await page.getByText('Повторить сохранение').waitFor()
    await verifyFault(page,1,manualKey)
    if (!await page.evaluate(key => Object.values(sessionStorage).includes(key) &&
      !JSON.stringify([localStorage,sessionStorage]).includes('Manual fixture'),manualKey)) throw new Error()
    await page.reload()
    await page.locator('#pin').waitFor()
    if (recovered) throw new Error()
    await notificationFault(page)
    await unlock(page)
    await page.getByText('Операция сохранена').waitFor()
    await verifyFault(page,1)
    proof.verify()
    await page.getByText('Остаток · Locked fixture · −1 234,61 USD').waitFor()
    verifyManualControl()
    if (!recovered) throw new Error()
    await click('Счета')
    console.log('Расход, потеря ответа, перезагрузка, PIN и восстановление по ключу проверены.')
    await click('Добавить счёт')
    await page.locator('#name').fill('EUR fixture')
    await page.locator('#amount').fill('0')
    await click('Сохранить')
    await page.getByRole('heading',{ name:'EUR fixture' }).waitFor()
    await click('Внести')
    await click('Перевод')
    await page.locator('#entry-account').selectOption({ label:'EUR fixture · 0,00 €' })
    await page.locator('#entry-to').selectOption({ index:1 })
    await page.locator('#entry-amount').fill('10')
    await page.locator('#entry-credit').fill('12')
    await page.getByLabel('Учесть комиссию').check()
    await page.locator('#entry-payer').selectOption({ index:2 })
    await page.locator('#entry-fee').fill('1')
    await page.locator('#entry-category').selectOption({ label:'Питание' })
    manualKey=''
    recovered=false
    proof=evidence(sql,'transfer')
    await notificationFault(page)
    await click('Сохранить')
    await page.getByText('Повторить сохранение').waitFor()
    await verifyFault(page,1,manualKey)
    await page.reload()
    await page.locator('#pin').waitFor()
    if (recovered) throw new Error()
    await notificationFault(page)
    await unlock(page)
    await page.getByText('Комиссия · 1,00 USD · Locked fixture').waitFor()
    await verifyFault(page,1)
    proof.verify()
    await page.getByText('Остаток · EUR fixture · −10,00 €').waitFor()
    if (!recovered) throw new Error()
    await click('История')
    const transfer = page.getByRole('listitem').filter({ hasText:'Перевод' }).filter({ hasText:'EUR fixture' })
    await transfer.getByText('EUR fixture · −10,00 €',{ exact:true }).waitFor()
    await transfer.getByText(/Locked fixture · \+12,00 USD/).waitFor()
    await page.getByRole('listitem').filter({ hasText:'Комиссия за перевод' })
      .getByText(/Locked fixture · −1,00 USD/).waitFor()
    console.log('History shows both transfer sides and a separate linked fee.')
    await click('Счета')
    await page.getByText('−1 223,61 USD',{ exact:true }).waitFor()
    console.log('Recovered exchange and fee exactly once after PIN.')
    await page.getByText('EUR fixture',{ exact:true }).click()
    await click('Сверить остаток')
    await page.locator('#reconcile-actual').fill('-12,25')
    await click('Рассчитать разницу')
    await page.getByText('Разница · −2,25 €').waitFor()
    manualKey=''
    recovered=false
    await page.getByRole('button',{ name:'Подтвердить корректировку',exact:true }).dblclick()
    await page.getByText('Повторить сохранение').waitFor()
    await page.reload()
    await page.locator('#pin').waitFor()
    if (recovered) throw new Error()
    await unlock(page)
    await page.getByText('Корректировка сохранена').waitFor()
    if (!recovered) throw new Error()
    await click('Счета')
    await page.getByText('−12,25 €',{ exact:true }).waitFor()
    if (adjustmentWrites!==1 || !manualKey) throw new Error()
    console.log('Reconciliation recovered once after reload and PIN.')
    const adjustmentKey = manualKey
    await click('История')
    await transfer.getByText('Открыть операцию').click()
    await click('Редактировать')
    await page.getByLabel('Описание',{exact:true}).fill('Lifecycle fixture')
    manualKey=''
    recovered=false
    await click('Сохранить изменения')
    await page.getByText(/Нет подтверждения/).waitFor()
    if (!await page.evaluate(() => !JSON.stringify([localStorage,sessionStorage]).includes('Lifecycle fixture'))) throw new Error()
    await page.reload()
    await page.locator('#pin').waitFor()
    if (recovered) throw new Error()
    await unlock(page)
    await page.getByText('Изменения сохранены.',{exact:true}).waitFor()
    if (!recovered) throw new Error()
    await page.unroute('**/rpc/create_transaction*')
    await click('История')
    await transfer.getByText('Lifecycle fixture').waitFor()
    await transfer.getByText('Открыть операцию').click()
    await click('Удалить')
    await page.getByText(/вместе с комиссией/).waitFor()
    await click('Подтвердить удаление')
    await page.getByText('Операция удалена.',{exact:true}).waitFor()
    await page.getByText('Текущий остаток · −2,25 €',{exact:true}).waitFor()
    await click('← К истории')
    await page.getByLabel('Статус').selectOption('deleted')
    await click('Применить')
    await page.getByRole('listitem').filter({ hasText:'Удалена' }).filter({ hasText:'Комиссия за перевод' })
      .getByText(/Locked fixture · −1,00 USD/).waitFor()
    await transfer.getByText('Открыть операцию').click()
    await click('Восстановить')
    await click('Подтвердить восстановление')
    await page.getByText('Операция восстановлена.',{exact:true}).waitFor()
    await page.getByText('Текущий остаток · −12,25 €',{exact:true}).waitFor()
    await click('← К истории')
    await page.getByText('Нет подходящих операций').waitFor()
    await click('Сбросить фильтры')
    await page.getByRole('listitem').filter({hasText:'Корректировка'}).getByText('Открыть операцию').click()
    await click('Редактировать')
    await page.getByLabel('Фактический остаток').fill('-10')
    await click('Рассчитать разницу')
    await click('Перейти к удалению')
    await click('Отмена')
    console.log('DEV-019 browser edit, PIN recovery, paired delete/restore, balances, filters and zero confirmation passed.')
    // Transfer the browser storage in memory only. Never write session files or traces.
    const storageState = await page.context().storageState({ indexedDB: true })
    await browser.close()
    browser = await launch()
    const context = await browser.newContext({ storageState })
    context.setDefaultTimeout(10000)
    const first = await context.newPage()
    const second = await context.newPage()
    for (const tab of [first, second]) {
      await tab.goto(origin)
      await unlock(tab)
    }
    console.log('Новый процесс с сохранённым хранилищем и две вкладки проверены.')
    for (const tab of [first,second]) {
      await tab.getByText('Locked fixture',{ exact:true }).click()
      await tab.getByText('Редактировать',{ exact:true }).click()
      await tab.locator('#description').fill(tab === first ? 'First edit' : 'Stale edit')
    }
    await first.getByText('Сохранить',{ exact:true }).click()
    await first.getByText('First edit').waitFor()
    await second.getByText('Сохранить',{ exact:true }).click()
    await second.getByText(/Счёт изменён в другой вкладке/).waitFor()
    await second.getByText('Обновить данные').click()
    await second.getByText('First edit').waitFor()
    console.log('Две вкладки — устаревшие реквизиты отклонены, подтверждённое изменение сохранено.')
    for (const tab of [first,second]) {
      await tab.getByRole('button',{ name:'Ещё',exact:true }).click()
      await tab.getByRole('button',{ name:'Категории',exact:true }).click()
      await tab.getByRole('button',{ name:'Renamed',exact:true }).click()
      await tab.locator('#category-name').fill(tab===first ? 'Updated category' : 'Stale category')
    }
    await first.getByText('Сохранить',{ exact:true }).click()
    await first.getByRole('button',{ name:'Updated category' }).waitFor()
    await second.getByText('Сохранить',{ exact:true }).click()
    await second.getByText(/Категория уже изменилась/).waitFor()
    await second.getByText('Обновить список').click()
    await second.getByRole('button',{ name:'Updated category' }).waitFor()
    console.log('Две вкладки — конфликт версии категории подтверждён на Local.')
    await context.setOffline(true)
    for (const tab of [first, second]) {
      await tab.getByText('Нет подключения к интернету').waitFor()
      await checkHidden(tab)
    }
    await context.setOffline(false)
    await unlock(first)
    await first.getByText('Locked fixture',{ exact:true }).waitFor()
    await context.route('**/auth/v1/logout**', route => route.abort('failed'))
    await first.getByText('Выйти').click()
    await first.getByText(/не подтверждено/).waitFor()
    for (const tab of [first, second]) {
      await tab.locator('#login').waitFor()
      await checkHidden(tab)
      await tab.reload()
      await tab.locator('#login').waitFor()
      if (await tab.evaluate(() => Boolean(localStorage.getItem('personal-finance.auth.v1')))) throw new Error()
      const records = await tab.evaluate(() => new Promise<number>((resolve,reject) => {
        const db = indexedDB.open('personal-finance.pin.v1')
        db.onerror = () => reject()
        db.onsuccess = () => {
          const count = db.result.transaction('sessions').objectStore('sessions').count()
          count.onsuccess = () => { db.result.close(); resolve(count.result) }
          count.onerror = () => reject()
        }
      }))
      if (records) throw new Error()
    }
    console.log('При потере связи доступ закрыт. После ошибки выхода обе вкладки очищены и требуют входа.')
    await context.unrouteAll()
    await first.locator('#login').fill(login)
    await first.locator('#password').fill(password)
    await first.getByText('Войти', { exact: true }).click()
    await first.getByText('Пропустить').click()
    await first.getByText('Выйти').click()
    await first.locator('#login').waitFor()
    if (await first.getByRole('alert').count()) throw new Error()
    await first.goto(origin + '/private')
    await first.goBack()
    await first.locator('#login').waitFor()
    console.log('Штатный выход и возврат назад проверены.')

    // Exercise real session revocation with the same in-memory credential before and after lockout.
    const isolated = await browser.newContext()
    isolated.setDefaultTimeout(10000)
    const history = await isolated.newPage()
    await history.goto(origin)
    await history.locator('#login').fill(login)
    await history.locator('#password').fill(password)
    await history.getByText('Войти',{exact:true}).click()
    await history.locator('#pin').fill(pin)
    await history.locator('#confirmation').fill(pin)
    await history.getByText('Установить PIN').click()
    await history.getByText('Вы вошли в приложение').waitFor()
    const locked = [await isolated.newPage(),await isolated.newPage()]
    for (const tab of locked) {
      await tab.goto(origin)
      await tab.locator('#pin').waitFor()
    }
    const wrong = '9'+pin.slice(1)
    for (const left of [4,3,2]) {
      await locked[0]!.locator('#pin').fill(wrong)
      await locked[0]!.getByText('Продолжить',{exact:true}).click()
      await Promise.all(locked.map(tab => tab.getByRole('alert').filter({ hasText:String(left) }).waitFor()))
    }
    await history.getByRole('button',{name:'История'}).click()
    await history.getByText('Комиссия за перевод',{exact:true}).first().waitFor()
    const token = await history.evaluate(() => JSON.parse(localStorage.getItem('personal-finance.auth.v1')!).access_token)
    const probe = () => fetch(localOrigin+'/rest/v1/rpc/read_history',{
      method:'POST',redirect:'error',headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:'{}',signal:AbortSignal.timeout(8000),
    })
    const allowed = await probe()
    if (!allowed.ok || !(await allowed.json()).rows?.length) throw new Error()
    await simultaneousAttempts(history,locked,wrong)
    for (const tab of [history,...locked]) {
      await tab.locator('#login').waitFor()
      await checkHidden(tab)
      if (await tab.locator('nav,li').count()) throw new Error()
      await tab.reload()
      await tab.locator('#login').waitFor()
      await checkHidden(tab)
    }
    const denied = await probe()
    const rejection = await denied.json()
    if (denied.status!==403 || rejection.code!=='42501' || 'rows' in rejection) throw new Error()
    console.log('AR-018-07: three tabs hidden after lockout and reload, history 200 with rows then 403/42501.')
    await checkRecovery(origin,login,password,pin,sql)
    return adjustmentKey
  } catch (error) {
    if (error instanceof Error && /^PF_TEST_recovery_[a-z]+$/.test(error.message)) throw error
    const line = error instanceof Error && error.stack?.match(/check-browser\.ts:(\d+)/)?.[1]
    throw new Error('PF_TEST_browser_line_' + (line || 'unknown'))
  } finally {
    await browser.close()
    await server.close()
  }
}
