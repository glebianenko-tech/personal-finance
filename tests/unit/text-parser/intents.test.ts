import {expect,test} from 'vitest'
import {parseFinancialText} from '@/features/text-parser/parse'
import {context} from '../../fixtures/text-parser/corpus'
import {complete} from '../../fixtures/text-parser/boundaries'
test.each(['не','не факт что','допустим','покажи','сколько','возможно','если бы','если','планирую','хочу','может','условно','намерена','каждый день','узнай','в проекте','в долг','погасил','напомни'])('external marker %s',marker=>{
  for (const s of [marker+' '+complete,complete+' '+marker])
    expect(parseFinancialText(s,context).status).not.toBe('recognized')
})
test.each(['Расход','Переводчик','Доход','описание «Оплатил»'])('noun or quoted verb %s',word=>{
  expect(parseFinancialText(complete.replace('Оплатил',word),context).status).not.toBe('recognized')
})
