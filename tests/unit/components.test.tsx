import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { FormField } from '@/components/form-field'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

it('renders children, attributes and a custom Card gap', () => {
  const html = renderToStaticMarkup(<Card id="panel" className="gap-2">Текст</Card>)
  expect(html).toContain('id="panel"')
  expect(html).toContain('Текст')
  expect(html).toContain('gap-2')
  expect(html).not.toContain('gap-4')
})

it('passes disabled, type and custom styles to a native input', () => {
  const html = renderToStaticMarkup(<Input type="search" disabled className="px-6" />)
  expect(html).toContain('type="search"')
  expect(html).toContain('disabled=""')
  expect(html).toContain('px-6')
  expect(html).not.toContain('px-4')
})

it('associates the label and required field without dangling descriptions', () => {
  const html = renderToStaticMarkup(<FormField id="name" label="Имя" required />)
  expect(html).toContain('for="name"')
  expect(html).toContain('id="name"')
  expect(html).toContain('required=""')
  expect(html).not.toContain('aria-invalid=')
  expect(html).not.toContain('aria-describedby=')
})

it('connects both the hint and error to the input', () => {
  const html = renderToStaticMarkup(
    <FormField id="name" label="Имя" description="Подсказка" error="Ошибка" />,
  )
  expect(html).toContain('aria-invalid="true"')
  expect(html).toContain('aria-describedby="name-hint name-error"')
  expect(html).toContain('id="name-hint"')
  expect(html).toContain('id="name-error"')
  expect(html).toContain('role="alert"')
  expect(html).toContain('Ошибка')
})
