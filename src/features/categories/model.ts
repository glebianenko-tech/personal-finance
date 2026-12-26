import type { Database } from '@/lib/supabase/database.types'

export type Category = Pick<Database['public']['Tables']['categories']['Row'],
  'id'|'type'|'name'|'parent_id'|'archived_at'|'version'>
export type Kind = 'income'|'expense'

export function categoryTree(rows:Category[],kind:Kind,collapsed:Set<string>,editing?:string) {
  const children = new Map<string|null,Category[]>()
  for (const row of rows) {
    if (row.type!==kind) continue
    const list = children.get(row.parent_id) ?? []
    list.push(row)
    children.set(row.parent_id,list)
  }
  const names = new Map<string,string>()
  for (const list of children.values()) {
    list.sort((a,b) => a.name.localeCompare(b.name,'ru') || a.id.localeCompare(b.id))
    for (const [i,row] of list.entries()) {
      const duplicate = row.name===list[i-1]?.name || row.name===list[i+1]?.name
      names.set(row.id,duplicate ? row.name+' · '+row.id : row.name)
    }
  }
  type Branch = { row:Category; path:string; depth:number; hidden:boolean; excluded:boolean }
  const stack:Branch[] = []
  const result = []
  function push(parent:string|null,path:string,depth:number,hidden:boolean,excluded:boolean) {
    const list = children.get(parent) ?? []
    for (let i=list.length-1;i>=0;i--) {
      const row = list[i]!
      stack.push({ row,path:path+names.get(row.id),depth,hidden,excluded:excluded || row.id===editing })
    }
  }
  push(null,'',0,false,false)
  while (stack.length) {
    const branch = stack.pop()!
    const { row,path,depth,hidden,excluded } = branch
    const expandable = children.get(row.id)?.some(child => !child.archived_at) ?? false
    result.push({ ...branch,expandable,label:names.get(row.id)! })
    push(row.id,path+' / ',depth+1,hidden || collapsed.has(row.id),excluded)
  }
  if (result.length!==names.size) throw new Error('incomplete_tree')
  return result
}
