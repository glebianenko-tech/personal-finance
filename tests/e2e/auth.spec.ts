import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/private')
  await expect(page.locator('#login')).toBeVisible()
})

test('login is accessible and has no email, registration or social actions', async ({ page }) => {
  await expect(page.locator('body')).not.toContainText(/@|регистрац|email|Google|Apple/i)
  await expect(page.locator('#login')).toHaveAttribute('autocomplete','username')
  await expect(page.locator('#password')).toHaveAttribute('autocomplete','current-password')
  await page.getByText('Войти', { exact: true }).click()
  await expect(page.locator('#login')).toBeFocused()
  await expect(page.locator('#login')).toHaveAccessibleDescription('Введите логин')
  await page.keyboard.press('Tab')
  await expect(page.locator('#password')).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('#password')).toHaveAttribute('type','text')
  await page.keyboard.press('Enter')
  await expect(page.locator('#password')).toHaveAttribute('type','password')
})

for (const [status, text] of [[400,'Неверный логин или пароль'],[429,'Слишком много попыток'],[503,'Сервис входа временно недоступен']] as const) {
  test('one submission and safe error ' + status, async ({ page }) => {
    let requests = 0
    await page.route('**/auth/v1/**', async route => {
      requests++
      await new Promise(done => setTimeout(done, 200))
      await route.fulfill({ status, json: { msg: 'not-for-ui', error_code: 'fixture' } })
    })
    await page.locator('#login').fill('fixture009')
    await page.locator('#password').fill(crypto.randomUUID())
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alert')).toContainText(text)
    expect(requests).toBe(1)
    await expect(page.locator('#password')).toHaveValue('')
    await expect(page.locator('body')).not.toContainText(/not-for-ui|@|Вы вошли/)
  })
}

test('expired session never flashes private content during slow verification', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('personal-finance.auth.v1', JSON.stringify({
      access_token: 'fixture', refresh_token: 'fixture', expires_at: Math.floor(Date.now()/1000) + 3600,
      user: { app_metadata: { personal_finance_owner: true } },
    }))
  })
  await page.route('**/auth/v1/**', async route => {
    if (route.request().url().includes('logout')) return route.fulfill({ status: 204 })
    await new Promise(done => setTimeout(done, 500))
    await route.fulfill({ status: 401, json: { error_code: 'session_not_found' } })
  })
  await page.reload()
  await expect(page.getByRole('status')).toBeVisible()
  await expect(page.getByText('Вы вошли в приложение')).toHaveCount(0)
  await expect(page.locator('#login')).toBeVisible()
  await expect(page.getByText('Вы вошли в приложение')).toHaveCount(0)
})
