import {parseDate} from '@/lib/dateTime'
import {invalid,unsupported,type DateField} from './contract'
import {months,relative} from './lexicon'
import {take,type Token} from './tokenize'

function absolute(raw:string) {
  const date=parseDate(raw.replace(/^(\d{4})-(\d\d)-(\d\d)$/,'$3.$2.$1'))
  return date ?? invalid('invalid_date')
}
function shift(day:string,delta:number) {
  const calendar=new Date(day+'T00:00:00Z')
  calendar.setUTCDate(calendar.getUTCDate()+delta)
  const result=calendar.toISOString().split('T')[0]!
  if (!/^\d{4}-/.test(result) || result.startsWith('0000')) invalid('invalid_date')
  return result
}
export function dates(tokens:Token[],today:string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(today) || absolute(today)!==today) invalid('invalid_date')
  const found:DateField[]=[]
  for (const [i,t] of tokens.entries()) {
    if (t.used) continue
    const w=t.word
    const delta=relative.get(w)
    const month=months.indexOf(tokens[i+1]?.word??'')
    if (delta!==undefined) found.push({value:shift(today,delta),source:'relative'})
    else if (/^(?:\d{2}\.\d{2}\.\d{4}|\d{4}-\d{2}-\d{2})[.,]?$/.test(w))
      found.push({value:absolute(w.slice(0,10)),source:'absolute'})
    else if (/^\d{1,2}$/.test(w) && month>=0) {
      const year=tokens[i+2]
      if (!year || year.used || !/^\d{4}[.,]?$/.test(year.word)) unsupported('unsupported_date_format')
      found.push({value:absolute([w.padStart(2,'0'),String(month+1).padStart(2,'0'),year.word.slice(0,4)].join('.')),source:'absolute'})
      take(tokens,i,3)
    } else if (/^(понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье|недавно|неделе|неделю|позже)$/.test(w)
      || (/^\d{1,2}\.\d{2}$/.test(w) && tokens[i-1]?.word!=='$' && !tokens[i+1] &&
        tokens.some(x=>x!==t && !x.used && /\d/.test(x.word))))
      unsupported('unsupported_date_format')
    else continue
    t.used=true
    if (found.length>4) invalid('too_many_dates')
  }
  if (!found.length) found.push({value:today,source:'default'})
  return found
}
