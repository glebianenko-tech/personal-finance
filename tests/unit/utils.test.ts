import { expect, it } from 'vitest'
import { cn } from '@/lib/utils'

it('merges conflicting utilities without losing unrelated styles', () => {
  expect(cn('p-4 text-base', false, 'p-6')).toBe('text-base p-6')
})
