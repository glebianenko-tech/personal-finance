import { expect,it } from 'vitest'
import { categoryTree,type Category } from '@/features/categories/model'

function item(id:string,parent_id:string|null=null):Category {
  return { id,parent_id,name:'Тест',archived_at:null,type:'expense',version:1 }
}

it('keeps duplicates distinct, hides collapsed branches and excludes the full edited subtree',() => {
  const tree = categoryTree([item('a'),item('b'),item('c','a'),item('d','c'),
    { ...item('e'),type:'income' }],'expense',new Set(['a']),'a')
  expect(tree.map(x => x.row.id)).toEqual(['a','c','d','b'])
  expect(tree.filter(x => !x.hidden).map(x => x.label)).toEqual(['Тест · a','Тест · b'])
  expect(tree.filter(x => !x.excluded).map(x => x.row.id)).toEqual(['b'])
  expect(tree[2]?.path).toBe('Тест · a / Тест / Тест')
})

it('handles deep trees iteratively and refuses incomplete or cyclic lists',() => {
  const chain = Array.from({ length:10000 },(_,i) => item(String(i),i ? String(i-1) : null))
  expect(categoryTree(chain,'expense',new Set()).at(-1)?.depth).toBe(9999)
  expect(() => categoryTree([item('a','b')],'expense',new Set())).toThrow()
  expect(() => categoryTree([item('a','b'),item('b','a')],'expense',new Set())).toThrow()
})
