import { getSupabase } from '@/lib/supabase/client'
import { categoryTree, type Category, type Kind } from './model'

type Target = Pick<Category,'id'|'version'>
type Fields = Pick<Category,'name'|'parent_id'>
export type Command =
  | { action:'create_category'; payload:Fields & { type:Kind } }
  | { action:'update_category'; payload:Fields & Target }
  | { action:'archive_category'|'restore_category'; payload:Target }
export type Pending = Command & { key:string }
export const pending = new WeakMap<object,Pending>()

export async function readCategories(initialize=true) {
  const client = getSupabase()
  if (initialize) {
    const init = await client.rpc('initialize_categories',{})
    if (init.status===401 || init.status===403) return 'expired'
    if (init.error || !init.data) throw new Error('initialization')
  }
  const rows:Category[] = []
  for (;;) {
    let query = client.from('categories').select('id,type,name,parent_id,archived_at,version')
      .order('id').limit(500)
    const last = rows.at(-1)
    if (last) query = query.gt('id',last.id)
    const { data,error,status } = await query
    if (status===401 || status===403) return 'expired'
    if (error) throw error
    rows.push(...data)
    if (data.length<500) break
  }
  // Reject incomplete branches if a concurrent edit crossed page boundaries.
  for (const kind of ['income','expense'] as const) categoryTree(rows,kind,new Set())
  return rows
}

export async function writeCategory(request:Pending) {
  const { data,error,status } = await getSupabase().rpc(request.action,{
    request_key:request.key,payload:request.payload,
  })
  if (status===401 || status===403) return 'expired'
  if (error) return error.code==='P0001' ? error.message : 'unknown'
  return data && typeof data==='object' && 'id' in data && typeof data.id==='string' &&
    'version' in data && typeof data.version==='number' ? 'saved' : 'unknown'
}
