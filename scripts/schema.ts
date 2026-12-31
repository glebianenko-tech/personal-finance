import { readFileSync } from 'node:fs'

// Compare the catalog directly to the approved dictionary, including order and nullability.
export function checkColumns(sql: (input: string) => string) {
  const dictionary = readFileSync('docs/04_ERD_v1.0.md','utf8')
  const expected: string[] = []
  const references: string[] = []
  let table = ''
  for (const line of dictionary.split(/\r?\n/)) {
    const title = line.match(/^### 4\.\d+\. (\w+)/)
    if (title) table = title[1]!
    const field = line.match(/^\| (\w+)(\?)? \| (UUID|VARCHAR|TEXT|CHAR|SMALLINT|DATE|TIMESTAMPTZ|BOOLEAN|INTEGER|BIGINT|JSONB|NUMERIC)(\([0-9,]+\))? \|/)
    if (!field || !table) continue
    const name = table + '.' + field[1]
    expected.push(name + (field[2] ?? '') + ':' + field[3] + (field[4] ?? ''))
    const fk = line.match(/FK → ([\w.]+)/)
    if (fk) references.push(name + '>' + fk[1])
  }
  if (expected.length !== 157 || references.length !== 37) throw new Error('Проверьте словарь ERD')
  // Approved DEV-016 addendum to the versioned ERD.
  expected.push('operation_requests.request_family?:TEXT')
  expected.push('transactions.parent_transaction_id?:UUID','transactions.deleted_with_parent:BOOLEAN')
  references.push('transactions.parent_transaction_id>transactions.id')
  references.push('audit_log.request_id>operation_requests.id')
  const actual = sql(`
    select c.relname || '.' || a.attname || case when a.attnotnull then '' else '?' end || ':' ||
      upper(replace(replace(replace(format_type(a.atttypid,a.atttypmod),
        'character varying','varchar'),'character','char'),'timestamp with time zone','timestamptz'))
    from pg_class c join pg_attribute a on a.attrelid=c.oid
    where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and a.attnum>0 and not a.attisdropped
    order by c.relname collate "C", a.attnum;
  `).split(/\r?\n/)
  expected.sort((a,b) => {
    const x = a.split('.')[0]!, y = b.split('.')[0]!
    return x < y ? -1 : x > y ? 1 : 0
  })
  const diff = expected.findIndex((column,i) => actual[i] !== column)
  if (diff !== -1 || actual.length !== expected.length) throw new Error('Расхождение ERD ' + expected[diff])
  const links = sql(`
    select src.relname || '.' || s.attname || '>' ||
      case when dst.relnamespace='auth'::regnamespace then 'auth.' else '' end || dst.relname || '.' || d.attname
    from pg_constraint f join pg_class src on src.oid=f.conrelid join pg_class dst on dst.oid=f.confrelid
    join pg_attribute s on s.attrelid=src.oid and s.attnum=f.conkey[cardinality(f.conkey) -
      case when dst.relname='categories' then 1 else 0 end]
    join pg_attribute d on d.attrelid=dst.oid and d.attnum=f.confkey[cardinality(f.confkey) -
      case when dst.relname='categories' then 1 else 0 end]
    where f.contype='f' and src.relnamespace='public'::regnamespace;
  `).split(/\r?\n/)
  if (references.sort().join() !== links.sort().join()) throw new Error('Расхождение FK с ERD и Q-13')
  console.log('ERD: 18 tables, 160 fields, 39 foreign keys including Q-13 and DEV-016.')
}
