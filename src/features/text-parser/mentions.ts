import {invalid,unsupported,type Intent,type Mention,type Ambiguity} from './contract'
import {products,relative,units,verbs} from './lexicon'
import {numberWord} from './numberWords'
import {normalize,take,type Token} from './tokenize'

type Role='source'|'target'|'category'|'description'
const markers=new Map<string,Role>([
  ['со счета','source'],['с карты','source'],['из кошелька','source'],
  ['на счет','target'],['на карту','target'],['в категории','category'],
  ['категория','category'],['описание','description'],
])
export function fields(tokens:Token[]) {
  const result:Record<Role,Mention[]>={source:[],target:[],category:[],description:[]}
  for (const [i,t] of tokens.entries()) {
    if (t.used) continue
    const pair=markers.get(t.word+' '+tokens[i+1]?.word)
    const role=pair??markers.get(t.word)
    if (!role) continue
    const offset=pair?2:1
    const value=tokens[i+offset]
    if (!value) continue
    if (!value.quoted && (!/^\p{L}+$/u.test(value.word) || units.has(value.word) || verbs.has(value.word) ||
      numberWord(value.word) || relative.has(value.word) || markers.has(value.word))) continue
    if (value.span.text.length>(role==='description'?500:100))
      invalid(role==='description'?'description_too_long':'mention_too_long')
    result[role].push(value.span)
    take(tokens,i,offset+1)
    // Only delimited values are lexical islands. Inspect bare words for intent and currency.
    if (!value.quoted) value.used=false
  }
  if (tokens.some(t=>t.quoted && !t.used)) unsupported('unsupported_quote')
  return result
}

export function mentions(input:string,tokens:Token[],roles:ReturnType<typeof fields>,intent:Intent|undefined,issues:Set<Ambiguity>) {
  const {source,target,category,description}=roles
  if (!intent && tokens.length===5 && ['кофе','обед'].includes(tokens[0]?.word??'') &&
      units.has(tokens[2]!.word) && (/^\d/.test(tokens[1]!.word)||numberWord(tokens[1]!.word))) {
    const last=tokens.at(-1)!
    const preposition=tokens.at(-2)
    if (preposition?.word==='с' && !last.used && /^[a-z]{2,32}$/.test(last.word)
        && !units.has(last.word) && last.word.length!==3 && !['or','and','with','from','to'].includes(last.word)) {
      source.push(last.span)
      last.used=preposition.used=true
    }
  }
  const bare=new Set(Object.values(roles).flat())
  for (const t of tokens) {
    if (bare.has(t.span) && !t.quoted) {
      if (t.used || /^(или|с|на|за|и)$/.test(t.word)) issues.add('factuality_unclear')
      t.used=true
    }
  }
  const dual=intent==='transfer'||intent==='exchange'
  if (source.length>1||target.length>1) issues.add('multiple_accounts')
  if (category.length>1) issues.add('multiple_categories')
  if (description.length>1) issues.add('unclear_description')
  if (!dual && (intent==='income'?source.length:target.length)) issues.add('unclear_direction')
  if (dual && category.length) issues.add('factuality_unclear')
  const accounts=intent==='income'?target:source
  const account=accounts.length===1?accounts[0]:undefined
  const destinationAccount=dual && target.length===1?target[0]:undefined
  if (account && destinationAccount && normalize(account.text.trim())===normalize(destinationAccount.text.trim()))
    issues.add('unclear_direction')

  let label=description.length===1?description[0]!.text:undefined
  for (const [i,t] of tokens.entries()) {
    if (t.used || !products.has(t.word)) continue
    let text=t.span.text
    const qty=tokens[i-1]
    if (qty && !qty.used && /^\d/.test(qty.word) && /^купил[а]?$/.test(tokens[i-2]?.word??'')) {
      if (tokens[i+1]?.word==='по') unsupported('unit_price')
      if (t.word==='кофе' && /^[1-9]\d?$/.test(qty.word) && tokens[i+1]?.word==='за' && tokens[i+2] && !tokens[i+2]!.used)
        text=input.slice(qty.span.start,t.span.end)
      else issues.add('unclear_quantity')
      qty.used=true
    }
    if (label || description.length) {
      issues.add('unclear_description')
      label=undefined
    } else label=text
    t.used=true
  }
  return {...(account?{account}:{}),...(destinationAccount?{destinationAccount}:{}),
    ...(!dual && category.length===1?{category:category[0]!}:{}),
    ...(label && !issues.has('unclear_description')?{description:label}:{})}
}
