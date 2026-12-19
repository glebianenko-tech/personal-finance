import { expect, test as base } from '@playwright/test'

export { expect }

export const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', () => errors.push('pageerror'))
    page.on('console', message => {
      if (message.type() === 'error') errors.push('console.error')
    })
    page.on('response', response => {
      if (response.status() >= 400) errors.push(`HTTP ${response.status()}`)
    })
    await use(page)
    expect(errors).toEqual([])
  },
})
