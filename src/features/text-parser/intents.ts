import {unsupported,type Ambiguity,type Unsupported} from './contract'
import {verbs,nouns,relative} from './lexicon'
import type {Token} from './tokenize'

const specialized:[RegExp,Unsupported][]=[
  [/процент[а-я]*/g,'interest'],[/погас[а-я]*|погашение|вернул[аи]? (?:часть )?(?:долг[а-я]*|кредит[а-я]*)/g,'repayment'],
  [/долг[а-я]*|взаймы|одолжил[аи]?|занял[аи]?|займ[а-я]*/g,'debt'],[/кредит[а-я]*|ипотек[а-я]*/g,'loan'],
  [/(?:начальный|стартовый) (?:остаток|баланс)/g,'opening_balance'],
  [/свер[ьяки][а-я]*|остаток|баланс|фактически|осталось/g,'reconciliation'],
  [/(?:автомобил[а-я]*|машин[ау]|авто)/g,'vehicle'],
  [/напом[а-я]*|каждый|ежемесячно|регулярно/g,'scheduled_operation'],
  [/удали|отмени|измени|восстанови|исправь/g,'lifecycle_action'],[/комисси[а-я]*/g,'fee'],
  [/погода|температура|привет/g,'non_transaction'],
]
export function intentOf(tokens:Token[],issues:Set<Ambiguity>) {
  const available=tokens.filter(t=>!t.used)
  const words=available.map(t=>t.word)
  const phrase=' '+tokens.map(t=>t.used?'#':t.word).join(' ')+' '
  if (/ (?:\?|сколько|когда|правда ли|покажи|узнай|ли) /.test(phrase)) unsupported('informational_query')
  if (/ (?:если|при условии) /.test(phrase)) unsupported('conditional_statement')
  if (/ (?:бы|допустим|предположим|возможно) /.test(phrase)) unsupported('hypothetical_statement')
  const negative=words.includes('не')
  if (negative) issues.add('negation')
  else if (/ (?:планирую|собираюсь|запланировал[а]?|потрачу|получу|переведу|обменяю) /.test(phrase))
    unsupported('planned_operation')
  else if (/ (?:хочу|намерен|намерена|надо|нужно) /.test(phrase)) unsupported('intended_operation')
  for (const [pattern,reason] of specialized) {
    for (const match of phrase.matchAll(pattern)) {
      if (phrase[match.index-1]===' ' && phrase[match.index+match[0].length]===' ') unsupported(reason)
    }
  }
  const actions=available.filter(t=>verbs.has(t.word)||nouns.has(t.word))
  if (actions.length>1) {
    if (!words.includes('или') && actions.filter(t=>verbs.has(t.word)).length>1) unsupported('multiple_operations')
    issues.add('multiple_intents')
  }
  const subjects=available.filter(t=>t.word==='я')
  for (const [i,t] of tokens.entries()) {
    if (t.used) continue
    if (verbs.has(t.word)||nouns.has(t.word)||t.word==='не') t.used=true
    if (t.word==='я') {
      const next=tokens[i+1]?.word??''
      const action=relative.has(next)?tokens[i+2]?.word:next
      if (subjects.length===1 && verbs.has(action??'')) t.used=true
      else issues.add('factuality_unclear')
    }
    if (t.word==='никогда'||t.word==='отнюдь') {
      if (tokens[i+1]?.word==='не') t.used=true
      else issues.add('factuality_unclear')
    }
  }
  const action=actions[0]?.word??''
  if (!verbs.has(action) && !negative && !issues.has('multiple_intents')) issues.add('factuality_unclear')
  return actions.length===1 ? verbs.get(action)??nouns.get(action) : undefined
}
