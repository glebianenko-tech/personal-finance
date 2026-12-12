import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

// Exercise the project's real configuration in memory. No invalid files on disk.
const eslint = new ESLint()

it.each([
  ['ts', 'export interface Box<T> { value?: T }; export const get = <T>(b: Box<T>) => b.value ?? null'],
  ['ts', 'const pair = [1, 2] satisfies [number, number]; export const first = <number>pair[0]'],
  ['ts', "import type { ComponentProps } from 'react'; export type Props = Omit<ComponentProps<'input'>, 'id'> & { id: string }"],
  ['tsx', 'export const Item = <T,>({v}: {v:T}) => <span>{String(v)}</span>'],
  ['tsx', 'export function Field({msg}: {msg?:string}) {return <><input aria-invalid={!!msg}/>{msg && <span>{msg}</span>}</>}'],
])('accepts valid %s syntax (case %#)', async (extension, source) => {
  const [result] = await eslint.lintText(source, { filePath: `src/probe.${extension}` })
  expect(result?.messages).toEqual([])
})

it.each([
  ['ts', 'const a: = 1'],
  ['tsx', 'const a = <div></span>'],
])('rejects invalid %s syntax', async (extension, source) => {
  const [result] = await eslint.lintText(source, { filePath: `src/probe.${extension}` })
  expect(result?.messages[0]?.fatal).toBe(true)
})

it.each([
  ['ts', 'export const same = (v: string) => v == "1"', 'eqeqeq'],
  ['tsx', 'export const C = ({v}: {v:string}) => <div>{v == "5" ? "x" : "y"}</div>', 'eqeqeq'],
  ['tsx', 'export function C(){return <div/>; return null}', 'no-unreachable'],
])('reports %s rule violations (case %#)', async (extension, source, ruleId) => {
  const [result] = await eslint.lintText(source, { filePath: `src/probe.${extension}` })
  expect(result?.messages.map(message => message.ruleId)).toEqual([ruleId])
})
