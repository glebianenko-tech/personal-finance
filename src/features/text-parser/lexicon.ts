import type {Currency,Intent} from './contract'

export const verbs = new Map<string,Intent>()
for (const [intent,words] of [
  ['expense','потратил потратила купил купила оплатил оплатила заплатил заплатила'],
  ['income','получил получила заработал заработала поступило'],
  ['transfer','перевел перевела перекинул перекинула'],
  ['exchange','обменял обменяла поменял поменяла конвертировал конвертировала'],
] as const) {
  for (const word of words.split(' ')) verbs.set(word,intent)
}
export const nouns = new Map<string,Intent>([['расход','expense'],['доход','income'],['перевод','transfer']])
export const units = new Map<string,Currency>()
for (const [currency,words] of [
  ['EUR','eur € евро'],['USD','usd $ доллар доллара долларов доллары'],
  ['RUB','rub ₽ руб рубль рубля рублей'],
] as const) {
  for (const word of words.split(' ')) units.set(word,currency)
}
export const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ')
export const relative = new Map([['позавчера',-2],['вчера',-1],['сегодня',0],['завтра',1]])
export const products = new Set(['кофе','обед','бензин','такси','хлеб','продукты','ужин','билет','чай'])
