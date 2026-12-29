import type { Page } from '@playwright/test'

// Hold the real origin lock until both forms have queued their checks. Otherwise
// the fourth failure can remount the other tab's form between fill and click.
export async function simultaneousAttempts(observer:Page,tabs:Page[],wrong:string) {
  const name = 'personal-finance.pin.v1'
  await Promise.all(tabs.map(tab => tab.locator('#pin').fill(wrong)))
  await observer.evaluate(name => new Promise<void>(ready => {
    void navigator.locks.request(name,() => new Promise<void>(release => {
      window.addEventListener('release-test-lock',() => release(),{once:true})
      ready()
    }))
  }),name)
  try {
    await Promise.all(tabs.map(tab => tab.getByText('Продолжить',{exact:true}).click()))
    await observer.waitForFunction(async name =>
      (await navigator.locks.query()).pending?.filter(lock => lock.name===name).length===2,
    name,{timeout:3000,polling:25})
  } finally {
    await observer.evaluate(() => window.dispatchEvent(new Event('release-test-lock')))
  }
}
