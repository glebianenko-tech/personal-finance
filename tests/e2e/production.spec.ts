import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

test('production output does not contain test pages, fixture data or test sources', () => {
  const files = readdirSync('dist', { recursive: true, encoding: 'utf8' })
    .filter(file => statSync(join('dist', file)).isFile())
  expect(files.filter(file => file.endsWith('.html'))).toEqual(['index.html'])
  expect(files.some(file => file.endsWith('.js'))).toBe(true)
  expect(files.some(file => file.endsWith('.css'))).toBe(true)
  for (const file of files) {
    expect(file).not.toMatch(/fixtures|tests|\.spec\.|\.test\./i)
    const content = readFileSync(join('dist', file), 'utf8')
    // Report only a boolean and file name, never the contents of a bundle.
    // Exclude the Local origin equality guard and SDK prefix checks, never key values.
    const executable = content.replace(/!==[`'"]http:\/\/127\.0\.0\.1:54321[`'"]/g, '')
    expect(/(?:localhost|127\.0\.0\.1|\[::1\]):5432\d|sb_(?:publishable|secret)_[\w-]+|postgres(?:ql)?:\/\/|eyJ[\w-]+\.eyJ[\w-]+\./i.test(executable), file).toBe(false)
    expect(/fixture009|auth:owner|PF_TEST_|test-login|fixture007/i.test(content), file).toBe(false)
    for (const marker of ['DEV006_UI_FIXTURE', 'PF_FIXTURE_ONLY_006', 'tests/fixtures', 'Только чтение', 'Предварительно']) {
      expect(content.includes(marker), file).toBe(false)
    }
  }
})
