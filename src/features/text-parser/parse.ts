import {invalid,Rejection,type Ambiguity,type Complete,type Missing,type Money,
  type ParseContext,type ParseResult,type PartialFields} from './contract'
import {tokenize} from './tokenize'
import {fields,mentions} from './mentions'
import {intentOf} from './intents'
import {dates} from './dates'
import {amounts,checkCurrency} from './amounts'
import {products,units} from './lexicon'
import {numberWord} from './numberWords'

function full(value?:Partial<Money>):value is Money {
  return !!value?.amount && !!value.currency
}
function complete(f:PartialFields):f is Complete {
  if (!f.account || !f.date || !full(f.money)) return false
  switch (f.intent) {
    case 'expense': case 'income': return !!f.category
    case 'transfer': return !!f.destinationAccount
    case 'exchange': return !!f.destinationAccount && full(f.destinationMoney) && f.money.currency!==f.destinationMoney.currency
    default: return false
  }
}
function result(f:PartialFields,issues:Set<Ambiguity>):ParseResult {
  if (!issues.size && complete(f)) return {status:'recognized',resolution:'unresolved',fields:f}
  const missing:Missing[]=[]
  if (!f.intent) missing.push('intent')
  if (!f.money?.amount) missing.push('amount')
  if (!f.money?.currency) missing.push('currency')
  if (!f.account) missing.push('account')
  if ((f.intent==='income'||f.intent==='expense') && !f.category) missing.push('category')
  if ((f.intent==='exchange'||f.intent==='transfer') && !f.destinationAccount) missing.push('destinationAccount')
  if (f.intent==='exchange') {
    if (!f.destinationMoney?.amount) missing.push('destinationAmount')
    if (!f.destinationMoney?.currency) missing.push('destinationCurrency')
  }
  if (missing.length) issues.add('missing_fields')
  const [first,...rest]=issues
  return {status:'ambiguous',fields:f,missing,reasons:[first??'factuality_unclear',...rest]}
}

export function parseFinancialText(input:string,context:ParseContext):ParseResult {
  try {
    const tokens=tokenize(input)
    const issues=new Set<Ambiguity>()
    const roles=fields(tokens)
    const intent=intentOf(tokens,issues)
    checkCurrency(tokens)
    const found=dates(tokens,context.today)
    const date=found.length===1?found[0]:undefined
    if (!date) issues.add('multiple_dates')
    else if (date.value>context.today) issues.add('future_date_conflict')
    const names=mentions(input,tokens,roles,intent,issues)
    const values=amounts(input,tokens,intent,issues)
    if (!intent && !values.money && !names.description && issues.size===1 && issues.has('factuality_unclear'))
      invalid('unrecognized_input')
    const extra=tokens.filter(t=>!t.used)
    const alternatives=issues.has('multiple_intents') || issues.has('multiple_amounts')
    const link=extra[0]
    if (link && !alternatives) {
      const position=tokens.indexOf(link)
      const next=tokens[position+1]?.word??''
      const product=products.has(next) && names.description!==undefined
      const price=numberWord(next) || units.has(next) || /^\d/.test(next)
      const supported=intent==='expense' && position>0 && extra.length===1 &&
        ((link.word==='за' && (price || product)) || (link.word==='на' && product))
      if (!supported) issues.add('factuality_unclear')
    }
    return result({...(intent?{intent}:{}),...(date?{date}:{}),...names,...values},issues)
  } catch (error) {
    if (error instanceof Rejection) return error.result
    throw error
  }
}
