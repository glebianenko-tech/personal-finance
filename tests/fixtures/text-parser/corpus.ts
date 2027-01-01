// Expected values are fixture literals, never calculated by the parser.
import type {Ambiguity, Invalid, Missing, Unsupported} from '@/features/text-parser/contract'

export const context = {today:'2027-01-01',timeZone:'Europe/Nicosia'} as const
const date = {value:context.today,source:'default'}
export type Example = {id:string; input:string; expected:object; ac:string; context:typeof context}
export const corpus:Example[] = []
const ac:Record<string,string> = {
  EXP:'01',INC:'02',TRF:'03',EXC:'03',WRD:'05',AMT:'04 06 09',DAT:'07 08',AMB:'10 11 13',
  UNS:'12 14',ADV:'09 19',F:'13',G:'01 04 05 11',Q:'11 13 14',V:'06 10',
}
function add(group:string,input:string,expected:object) {
  const count=corpus.filter(x=>x.id.startsWith(group)).length+1
  const id=group+(group.length===1 ? '' : '-')+String(count).padStart(group.length===1?2:3,'0')
  corpus.push({id,input,expected,context,ac:ac[group]!.split(' ').map(n=>'AC-021-'+n).join(',')})
}
function mention(input:string,text:string) {
  const start=input.indexOf(text)
  if (start<0) throw Error('Fixture reference')
  return {text,start,end:start+text.length}
}
const money=(amount:string,currency='EUR')=>({amount,currency})
const recognized=(fields:object)=>({status:'recognized',resolution:'unresolved',fields:{date,...fields}})
const ambiguous=(fields:object,missing:Missing[],...reasons:Ambiguity[])=>({
  status:'ambiguous',fields:{date,...fields},missing,reasons:missing.length?[...reasons,'missing_fields']:reasons,
})
const bad=(code:Invalid)=>({status:'invalid',errors:[code]})
const reject=(reason:Unsupported)=>({status:'unsupported',reason})
function single(input:string,value:object,income=false,account='Синяя',category='Кафе') {
  return {intent:income?'income':'expense',money:value,account:mention(input,account),category:mention(input,category)}
}
function pair(input:string,value:object,destination?:object,from='Луна',to='Север') {
  return {intent:destination?'exchange':'transfer',money:value,account:mention(input,from),
    destinationAccount:mention(input,to),...(destination?{destinationMoney:destination}:{})}
}
const tail=' с карты «Синяя», категория «Кафе»'
const base='Потратил 4 евро'+tail
const samples=[
  ['7 евро','7.00','EUR'],['12,50 €','12.50','EUR'],['0.01 USD','0.01','USD'],
  ['1 234 руб.','1234.00','RUB'],['25 долларов','25.00','USD'],['17 ₽','17.00','RUB'],
] as const
for (const [raw,total,unit] of samples) {
  for (const verb of ['Потратил','Потратила','Оплатил','Заплатила','Заплатил']) {
    const input=verb+' '+raw+tail
    add('EXP',input,recognized(single(input,money(total,unit))))
  }
  for (const verb of ['Получил','Получила','Заработал','Поступило']) {
    const input=verb+' '+raw+' на счёт «Восток», категория «Премия»'
    add('INC',input,recognized(single(input,money(total,unit),true,'Восток','Премия')))
  }
}
for (const verb of ['Перевёл','Перевела','Перекинул','Перекинула']) {
  for (const [raw,total,unit] of samples.slice(0,5)) {
    const input=verb+' '+raw+' со счёта «Луна» на счёт «Север»'
    add('TRF',input,recognized(pair(input,money(total,unit))))
  }
}
for (const verb of ['Обменял','Обменяла','Поменял','Конвертировала']) {
  for (const [raw,total,unit] of samples.slice(0,4)) {
    const into=unit==='USD'?'EUR':'USD'
    const input=verb+' '+raw+' со счёта «Луна» на 9,05 '+into+' на счёт «Север»'
    add('EXC',input,recognized(pair(input,money(total,unit),money('9.05',into))))
  }
}
for (const [words,value] of [
  ['один','1'],['две','2'],['пять','5'],['десять','10'],['одиннадцать','11'],['девятнадцать','19'],
  ['двадцать один','21'],['тридцать пять','35'],['сорок','40'],['девяносто девять','99'],
  ['сто','100'],['двести восемь','208'],['триста пятнадцать','315'],['четыреста пятьдесят два','452'],
  ['пятьсот','500'],['шестьсот','600'],['семьсот','700'],['восемьсот','800'],['девятьсот','900'],
  ['тысяча','1000'],['одна тысяча один','1001'],['две тысячи триста','2300'],['пять тысяч','5000'],
  ['один миллион','1000000'],['два миллиона пять тысяч','2005000'],['пять миллионов один','5000001'],
  ['девятьсот девяносто девять миллионов девятьсот девяносто девять тысяч девятьсот девяносто девять','999999999'],
] as const) {
  const input='Потратил '+words+' евро'+tail
  add('WRD',input,recognized(single(input,money(value+'.00'))))
}
for (const [raw,value,unit] of [['десять евро пять центов','10.05','EUR'],['три рубля сорок копеек','3.40','RUB'],
  ['12 долларов 50 центов','12.50','USD']] as const) {
  const input='Оплатил '+raw+tail
  add('WRD',input,recognized(single(input,money(value,unit))))
}
for (const [raw,value] of [
  ['0,01','0.01'],['1','1.00'],['15,2','15.20'],['15.25','15.25'],['1 250,50','1250.50'],
  ['1 251,50','1251.50'],['1 252,50','1252.50'],['1 000 000,01','1000000.01'],
  ['9007199254740991.99','9007199254740991.99'],['9007199254740992.01','9007199254740992.01'],
  ['9999999999999999,99','9999999999999999.99'],['5.00','5.00'],
] as const) {
  const input='Купила '+raw+' EUR'+tail
  add('AMT',input,recognized(single(input,money(value))))
}
for (const [raw,error] of [
  ['0','zero_amount'],['0.00','zero_amount'],['-25','negative_amount'],['1,234','excess_precision'],
  ['15.000','excess_precision'],['00015','invalid_amount'],['12 34','invalid_amount'],
  ['10000000000000000','amount_overflow'],['0.001','excess_precision'],['9.999','excess_precision'],
  ['1.230','excess_precision'],['1e6','invalid_amount'],
] as const) add('AMT','Потратил '+raw+' евро',bad(error))
for (const [raw,value] of [
  ['сегодня','2027-01-01'],['вчера','2026-12-31'],['позавчера','2026-12-30'],
  ['01.01.2027','2027-01-01'],['31.12.2026','2026-12-31'],['2024-02-29','2024-02-29'],
  ['29 февраля 2024','2024-02-29'],['1 марта 2025','2025-03-01'],['30 апреля 2025','2025-04-30'],
  ['1 мая 2026','2026-05-01'],['2 июня 2026','2026-06-02'],['3 июля 2026','2026-07-03'],
  ['4 августа 2026','2026-08-04'],['5 сентября 2026','2026-09-05'],['6 октября 2026','2026-10-06'],
  ['7 ноября 2026','2026-11-07'],['8 декабря 2026','2026-12-08'],['9 января 2026','2026-01-09'],
] as const) {
  const input=raw+' '+base
  add('DAT',input,recognized({...single(input,money('4.00')),date:{value,source:/^\d/.test(raw)?'absolute':'relative'}}))
}
for (const raw of ['29.02.2027','31.04.2026','00.01.2027','2026-13-01','30 февраля 2024','01.01.0000'])
  add('DAT',raw+' '+base,bad('invalid_date'))
for (const [raw,total,currency] of samples) {
  const value=money(total,currency)
  const expense={intent:'expense',money:value}
  add('AMB','Купил кофе за '+raw,ambiguous({...expense,description:'кофе'},['account','category']))
  add('AMB','Получил '+raw,ambiguous({intent:'income',money:value},['account','category']))
  add('AMB','Перевёл '+raw,ambiguous({intent:'transfer',money:value},['account','destinationAccount']))
  add('AMB','Не потратил '+raw,ambiguous(expense,['account','category'],'negation'))
  add('AMB','Потратил '+raw+' или 98 евро',ambiguous({intent:'expense'},['amount','currency','account','category'],'multiple_amounts'))
}
for (const [input,reason] of [
  ['Дал в долг 100 евро','debt'],['Взял кредит на 5000 евро','loan'],['Вернул часть долга','repayment'],
  ['Заплатил проценты по кредиту','interest'],['На счёте фактически осталось 200 евро','reconciliation'],
  ['Установи начальный остаток 500 евро','opening_balance'],['Продал автомобиль за 8000 евро','vehicle'],
  ['Напоминай платить каждый месяц','scheduled_operation'],['Удали вчерашний расход','lifecycle_action'],
  ['Потратил 5 евро и получил 20 евро','multiple_operations'],['Перевёл 100 евро с комиссией 2 евро','fee'],
  ['Купил чай за 5 GBP','unsupported_currency'],['Получил 40 CAD','unsupported_currency'],
  ['Купил за полтора евро','unsupported_number_format'],['Потратил 5к рублей','unsupported_number_format'],
  ['Получил миллиард рублей','unsupported_number_format'],['В пятницу потратил 20 евро','unsupported_date_format'],
  ['Купил 5 евро 15.01','unsupported_date_format'],['Сегодня отличная погода','non_transaction'],
  ['Вчера взял взаймы 10 долларов','debt'],['Погасил кредит','repayment'],['Сверь баланс','reconciliation'],
] as const) add('UNS',input,reject(reason))
for (const [raw,error] of [
  ['NaN','invalid_amount'],['Infinity','invalid_amount'],['1e10','invalid_amount'],['5,0,1','invalid_amount'],
  ['1.2.3','invalid_amount'],['+1','invalid_amount'],['000','invalid_amount'],['−4','negative_amount'],
  ['сто сто','invalid_number_words'],['два три','invalid_number_words'],['ноль','zero_amount'],
  ['десять ноль','invalid_number_words'],['09','invalid_amount'],['0,0000','excess_precision'],
  ['2_000','invalid_amount'],['1/2','invalid_amount'],['0x10','invalid_amount'],['.99','invalid_amount'],
  ['1..2','invalid_amount'],['01,10','invalid_amount'],
] as const) add('ADV','Заплатил '+raw+' евро',bad(error))

const four=money('4.00')
add('F',base,recognized(single(base,four)))
for (const [prefix,reason] of [['Хочу потратить','intended_operation'],['Планирую потратить','planned_operation'],
  ['Я бы потратил','hypothetical_statement'],['Если бы я потратил','conditional_statement']] as const)
  add('F',prefix+' 4 евро'+tail,reject(reason))
const not='Не потратил 4 евро'+tail
add('F',not,ambiguous(single(not,four),[],'negation'))
add('F','Завтра потрачу 4 евро'+tail,reject('planned_operation'))
add('F',base+' 02.01.2027',ambiguous({...single(base,four),date:{source:'absolute',value:'2027-01-02'}},[],'future_date_conflict'))
add('F','Получил 20 евро на счёт «Маяк», категория «Доход»?',reject('informational_query'))
add('F','Если переведу 2 евро со счёта «А» на счёт «Б»',reject('conditional_statement'))
add('F','Обменял бы 2 евро со счёта «А» на 3 USD на счёт «Б»',reject('hypothetical_statement'))
add('F','Сколько потратил вчера',reject('informational_query'))
add('F',base+' и планирую купить ещё',reject('planned_operation'))
add('G','Кофе 4 евро',ambiguous({description:'Кофе',money:four},['intent','account'],'factuality_unclear'))
add('G','Потратил 2,5 тысячи рублей',ambiguous({intent:'expense',money:money('2500.00','RUB')},['account','category']))
add('G','Купил 2 кофе за 8 евро',ambiguous({intent:'expense',description:'2 кофе',money:money('8.00')},['account','category']))
const lunch='Обед 15 евро с Revolut'
add('G',lunch,ambiguous({description:'Обед',money:money('15.00'),account:mention(lunch,'Revolut')},['intent'],'factuality_unclear'))
add('G','Потратил 2,555 тысячи рублей',bad('excess_precision'))
add('G','Потратил 2 тысячи тысяч рублей',reject('unsupported_number_format'))
add('G','Купил 2 кофе по 8 евро',reject('unit_price'))
add('G','Купил 2 кофе 8 евро',ambiguous({intent:'expense',description:'кофе'},['amount','currency','account','category'],'unclear_quantity'))
const dollar=(amount:string)=>({...money(amount,'USD'),currencySource:'dollar_assumption'})
const replaceMoney=(raw:string)=>base.replace('4 евро',raw)
const sign=replaceMoney('$4')
add('V',sign,recognized(single(sign,dollar('4.00'))))
add('V',replaceMoney('4 $ CAD'),reject('unsupported_currency'))
add('V',replaceMoney('4 AUD $'),reject('unsupported_currency'))
const conflict=replaceMoney('4 $ EUR')
add('V',conflict,ambiguous(single(conflict,{amount:'4.00'}),['currency'],'conflicting_currencies'))
const explicit=replaceMoney('4 USD $')
add('V',explicit,recognized(single(explicit,money('4.00','USD'))))
const conversion='Обменял 4 евро со счёта «А» на $5 на счёт «Б»'
add('V',conversion,recognized(pair(conversion,four,dollar('5.00'),'А','Б')))
add('V','Обменял $4 со счёта «А» на 5 NZD на счёт «Б»',reject('unsupported_currency'))
const names='Потратил 4 евро с карты «Кредит 2028», категория «Долг 50 USD»'
add('Q',names,recognized(single(names,four,false,'Кредит 2028','Долг 50 USD')))
const quoted='Вчера 31.02.2027 получил 99 CAD?'
add('Q',base+', описание «'+quoted+'»',recognized({...single(base,four),description:quoted}))
const ascii='не планирую погашение кредита 100 ₽'
add('Q',base+', описание "'+ascii+'"',recognized({...single(base,four),description:ascii}))
const hidden='Потратил с карты «4 евро», категория «Обед»'
add('Q',hidden,ambiguous({intent:'expense',account:mention(hidden,'4 евро'),category:mention(hidden,'Обед')},['amount','currency']))
add('Q',base+', описание «5 евро» или 7 евро',ambiguous({intent:'expense',account:mention(base,'Синяя'),
  category:mention(base,'Кафе'),description:'5 евро'},['amount','currency'],'multiple_amounts'))
add('Q',base+', описание «Вчера» 31.02.2027',bad('invalid_date'))
add('Q',base+', описание «Обед», комиссия 1 евро',reject('fee'))
