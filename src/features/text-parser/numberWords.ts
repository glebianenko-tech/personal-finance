import {invalid,unsupported} from './contract'

const values=new Map<string,bigint>()
function series(words:string,first:bigint,step:bigint) {
  let n=first
  for (const word of words.split(' ')) {
    values.set(word,n)
    n+=step
  }
}
series('ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать',0n,1n)
series('двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят девяносто',20n,10n)
series('сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот',100n,100n)
values.set('одна',1n).set('одно',1n).set('две',2n)
const thousands=['тысяча','тысячи','тысяч']
const millions=['миллион','миллиона','миллионов']
export const isThousand=(word:string)=>thousands.includes(word)
export const numberWord=(word:string)=>values.has(word)||isThousand(word)||millions.includes(word)

function form(n:bigint) {
  const end=n%10n
  if (n%100n>=11n && n%100n<=14n) return 2
  return end===1n ? 0 : end>=2n && end<=4n ? 1 : 2
}
export function numberWords(words:string[]) {
  if (words.length>24) invalid('number_too_long')
  if (words.length===1 && words[0]==='ноль') return 0n
  let sum=0n, group=0n, ceiling=1000n, previous=1000000000n
  for (const word of words) {
    const n=values.get(word)
    if (n!==undefined) {
      if (!n || n>=ceiling) invalid('invalid_number_words')
      group+=n
      ceiling=n>=100n?100n:n>=20n?10n:1n
      continue
    }
    const scale=isThousand(word)?1000n:1000000n
    const forms=scale===1000n?thousands:millions
    if (scale>=previous) invalid('invalid_number_words')
    if (!group && word==='тысяча') group=1n
    if (!group || word!==forms[form(group)]) invalid('invalid_number_words')
    sum+=group*scale
    previous=scale
    group=0n
    ceiling=1000n
  }
  if (!sum && !group) invalid('invalid_number_words')
  return sum+group
}

export function checkScale(word:string,whole:bigint,fraction:string) {
  if (word!==thousands[fraction && /[1-9]/.test(fraction)?1:form(whole)]) unsupported('unsupported_number_format')
}
