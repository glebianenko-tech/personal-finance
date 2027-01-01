import {decimal} from '@/features/accounts/model'
import {invalid,unsupported,type Money,type Amount,type Ambiguity,type Intent} from './contract'
import {units} from './lexicon'
import {checkScale,isThousand,numberWord,numberWords} from './numberWords'
import {take,type Token} from './tokenize'

function canonical(cents:bigint):Amount {
  if (!cents) invalid('zero_amount')
  const digits=String(cents).padStart(3,'0')
  if (digits.length>18) invalid('amount_overflow')
  return (digits.slice(0,-2)+'.'+digits.slice(-2)) as Amount
}
function numeric(raw:string) {
  if (/^[-−]/.test(raw)) invalid('negative_amount')
  if (/^[0-9 ]+[.,]\d{3,}$/.test(raw)) invalid('excess_precision')
  if (!/^(?:\d+|[1-9]\d{0,2}(?: \d{3})+)(?:[.,]\d{1,2})?$/.test(raw)) invalid('invalid_amount')
  const compact=raw.replaceAll(' ','')
  if (/^\d{17}/.test(compact)) invalid('amount_overflow')
  const valid=decimal(compact)
  if (!valid) invalid('invalid_amount')
  const [whole,fraction='']=valid.split('.')
  return {cents:BigInt(whole!+fraction.padEnd(2,'0')),fraction}
}
export function positive(raw:string) {
  return canonical(numeric(raw).cents)
}

export function checkCurrency(tokens:Token[]) {
  for (const [i,t] of tokens.entries()) {
    if (t.used || units.has(t.word)) continue
    const code=t.word!=='nan' && /^[a-z]{3}$/.test(t.word)
    if (/^(cad|aud|nzd|gbp|chf|jpy|cny|uah|kzt|£|¥|канадск[а-я]*|австралийск[а-я]*|юан[а-я]*|фунт[а-я]*)$/.test(t.word)
        || (tokens[i+1]?.word==='$' && /^(ca|c|a|nz)$/.test(t.word))
        || (code && [tokens[i-1],tokens[i+1]].some(n=>n && !n.used && (/\d/.test(n.word)||units.has(n.word)||numberWord(n.word)))))
      unsupported('unsupported_currency')
  }
}
function readNumber(input:string,tokens:Token[],i:number) {
  const w=tokens[i]!.word
  let end=i+1
  const next=()=>tokens[end]?.used?'':tokens[end]?.word??''
  let cents:bigint
  let explicitFraction=false
  if (numberWord(w)) {
    while (numberWord(next())) end++
    if (/\d/.test(next())) unsupported('unsupported_number_format')
    cents=numberWords(tokens.slice(i,end).map(t=>t.word))*100n
  } else {
    let raw=w
    while (/^\d/.test(next())) {
      const gap=input.slice(tokens[end-1]!.span.end,tokens[end]!.span.start)
      if (!/^[ \u00a0\u202f]$/.test(gap)) break
      raw+=' '+next()
      end++
    }
    const value=numeric(raw)
    explicitFraction=value.fraction.length>0
    cents=value.cents
    if (isThousand(next())) {
      checkScale(next(),cents/100n,value.fraction)
      end++
      if (!units.has(next())) unsupported('unsupported_number_format')
      if (tokens[end+2] && minor.test(tokens[end+2]!.word)) unsupported('unsupported_number_format')
      cents*=1000n
      if (cents>99999999999n) invalid('amount_overflow')
    } else if (numberWord(next())) unsupported('unsupported_number_format')
  }
  take(tokens,i,end-i)
  return {cents,end,explicitFraction}
}
const minor=/^(цент|цента|центов|копейка|копейки|копеек)$/
function side(input:string,tokens:Token[],intent:Intent|undefined,issues:Set<Ambiguity>,budget:{count:number}):Partial<Money>|undefined {
  const labels=tokens.filter(t=>!t.used && units.has(t.word))
  const codes=new Set(labels.map(t=>units.get(t.word)!))
  const currency=codes.size===1?units.get(labels[0]!.word):undefined
  const sums:{amount:Amount; start:number; boundDollar:boolean}[]=[]
  for (const [i,t] of tokens.entries()) {
    if (t.used || units.has(t.word)) continue
    if (/^(полтора|полторы|миллиард[а-я]*|лям|половиной|\d+к)$/.test(t.word)) unsupported('unsupported_number_format')
    if (minor.test(t.word)) invalid('invalid_amount')
    if (!numberWord(t.word) && !/\d|^(nan|infinity|[-−+])$/.test(t.word)) continue
    if (++budget.count>8) invalid('too_many_amounts')
    const {cents,end,explicitFraction}=readNumber(input,tokens,i)
    const boundDollar=tokens[i-1]?.word==='$' || tokens[end]?.word==='$'
    let total=cents
    const unit=tokens[end]
    const sub=tokens[end+1]
    if (unit && units.has(unit.word) && sub && !sub.used && (/^\d/.test(sub.word)||numberWord(sub.word))) {
      let last=end+2
      while (numberWord(tokens[last]?.word??'') && !tokens[last]!.used) last++
      const part=tokens[last]
      if (part && !part.used && minor.test(part.word)) {
        const digits=tokens.slice(end+1,last).map(x=>x.word)
        // Even .00 already specifies a fraction. Never add a second one.
        if (explicitFraction || (currency==='RUB')!==part.word.startsWith('коп')) invalid('invalid_amount')
        if (/^\d/.test(sub.word) && !/^\d{1,2}$/.test(sub.word)) invalid('invalid_amount')
        const fraction=digits.length===1 && /^\d{1,2}$/.test(sub.word)?BigInt(sub.word):numberWords(digits)
        if (fraction>99n) invalid('invalid_amount')
        total+=fraction
        take(tokens,end+1,last-end)
      }
    }
    sums.push({amount:canonical(total),start:i,boundDollar})
  }
  for (const t of labels) t.used=true
  if (issues.has('unclear_quantity')) return
  if (sums.length>1) {
    // Account markers are already consumed. Only a free connector between
    // the two monetary expressions can pair a debit with its credit.
    const links=tokens.filter(t=>!t.used && t.word==='на')
    const at=links.length===1 ? tokens.indexOf(links[0]!) : -1
    // The connector must introduce the second amount (optionally currency-first).
    const creditStart=units.has(tokens[at+1]?.word??'')?at+2:at+1
    if (intent!=='transfer' || sums.length!==2 || codes.size>1 ||
        at<=sums[0]!.start || creditStart!==sums[1]!.start || tokens.some(t=>!t.used && t.word==='или')) {
      issues.add('multiple_amounts')
      if (intent==='transfer' && codes.size>1) issues.add('conflicting_currencies')
      return
    }
    if (sums[0]!.amount!==sums[1]!.amount) invalid('inconsistent_transfer')
    tokens[at]!.used=true
  }
  if (codes.size>1) issues.add('conflicting_currencies')
  const amount=sums[0]?.amount
  const onlyDollar=currency==='USD' && labels.every(t=>t.word==='$')
  const dollarCount=sums.filter(s=>s.boundDollar).length
  if (onlyDollar && labels.length!==dollarCount) {
    issues.add('conflicting_currencies')
    return amount?{amount}:undefined
  }
  if (!amount && !currency) return
  return {...(amount?{amount}:{}),...(currency?{currency}:{}),
    ...(onlyDollar?{currencySource:'dollar_assumption' as const}:{})}
}

export function amounts(input:string,tokens:Token[],intent:Intent|undefined,issues:Set<Ambiguity>) {
  const budget={count:0}
  const split=intent==='exchange'?tokens.findIndex(t=>!t.used && t.word==='на'):-1
  const money=side(input,split<0?tokens:tokens.slice(0,split),intent,issues,budget)
  const destinationMoney=split<0?undefined:side(input,tokens.slice(split+1),intent,issues,budget)
  if (split>=0) tokens[split]!.used=true
  if (money?.currency && money.currency===destinationMoney?.currency) issues.add('conflicting_currencies')
  return {...(money?{money}:{}),...(destinationMoney?{destinationMoney}:{})}
}
