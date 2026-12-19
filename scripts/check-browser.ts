import { randomInt } from 'node:crypto'
import { chromium, type Page } from '@playwright/test'
import { createServer } from 'vite'
import { localOrigin } from '../src/lib/supabase/config.ts'

export async function browserCheck(key: string, login: string, password: string) {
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
    await unlock(page)
    console.log('Вход, PIN, автоматическое обновление и перезагрузка с реальным Auth проверены.')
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
    await context.setOffline(true)
    for (const tab of [first, second]) await tab.getByText('Нет подключения к интернету').waitFor()
    await context.setOffline(false)
    await unlock(first)
    await context.route('**/auth/v1/logout**', route => route.abort('failed'))
    await first.getByText('Выйти').click()
    await first.getByText(/не подтверждено/).waitFor()
    for (const tab of [first, second]) {
      await tab.locator('#login').waitFor()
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
  } finally {
    await browser.close()
    await server.close()
  }
}
