import { expect, test } from './browser'

for (const [width, height] of [[320, 720], [390, 844], [768, 1024], [1280, 800]] as const) {
  test(`start page at ${width} × ${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height })
    const response = await page.goto('/')
    expect(response?.status()).toBe(200)
    await expect(page).toHaveTitle('Personal Finance')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru')

    const title = page.getByRole('heading', { name: 'Personal Finance', level: 1 })
    const dev = info.project.name === 'dev'
    const status = dev ? page.getByRole('button', { name: 'Войти' }) : page.getByRole('alert')
    await expect(title).toBeVisible()
    await expect(status).toBeVisible()
    await expect(page.locator('form')).toHaveCount(dev ? 1 : 0)
    if (!dev) await expect(status).toContainText('Приложение пока не настроено')
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(244, 246, 245)')
    const card = page.locator('[data-slot="card"]')
    await expect(card).toHaveCSS('border-radius', '16px')
    await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(title).toHaveCSS('color', 'rgb(23, 43, 41)')
    if (dev) await expect(status).toHaveCSS('background-color', 'rgb(23, 107, 87)')
    await expect(status).toHaveCSS('font-size', '16px')
    const fontSize = await title.evaluate(el => parseFloat(getComputedStyle(el).fontSize))
    expect(fontSize).toBeGreaterThanOrEqual(20)
    expect(fontSize).toBeLessThanOrEqual(28)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)

    await page.reload()
    await expect(title).toBeVisible()
    await expect(status).toBeVisible()
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
    await expect(status).toHaveCSS('font-size', '32px')
    await status.scrollIntoViewIfNeeded()
    await expect(status).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}

test('all nine UI/UX 1.0 palette tokens are available', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const palette = {
    primary: '#176B57', background: '#F4F6F5', surface: '#FFFFFF',
    foreground: '#172B29', muted: '#64746F', border: '#E1E7E4',
    capital_surface: '#183E35', capital_muted: '#C6DDD4', expense: '#A53D38',
  }
  const mismatches = await page.evaluate(colors => {
    const probe = document.createElement('span')
    document.body.append(probe)
    const result = Object.entries(colors).filter(([token, hex]) => {
      probe.style.color = hex
      const expected = getComputedStyle(probe).color
      probe.style.color = `var(--${token}, transparent)`
      return getComputedStyle(probe).color !== expected
    })
    probe.remove()
    return result
  }, palette)
  expect(mismatches).toEqual([])
})
