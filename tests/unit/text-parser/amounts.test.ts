import {test,expect} from 'vitest'
import {positive} from '@/features/text-parser/amounts'
import {positiveAmount} from '@/features/transactions/api'
import {parseFinancialText} from '@/features/text-parser/parse'
import {context} from '../../fixtures/text-parser/corpus'
test.each(['$$4','4 $ $','4 с карты «А» $'])('standalone dollar requires one linked amount %s',raw=>{
  const suffix=raw.includes('карты')?'':' с карты «А»'
  expect(parseFinancialText('Купил '+raw+suffix+' категория «Б»',context)).toMatchObject({
    status:'ambiguous',reasons:expect.arrayContaining(['conflicting_currencies']),
  })
})
test.each(['1','1,2','1.23','9999999999999999.99','0.01','0.00','-1','1e6','01','1.000','10000000000000000'])('manual parity %s',raw=>{
  const value=positiveAmount(raw)
  if (value) {
    const [whole,fraction='']=value.split('.')
    expect(positive(raw)).toBe(whole+'.'+fraction.padEnd(2,'0'))
  } else expect(()=>positive(raw)).toThrow()
})
test.each(['CAD $4','$4 RUB','4 USD AUD','4 CAD USD','A$4','4 $ канадских долларов','4 $ ₽'])('currency evidence %s',raw=>{
  const result=parseFinancialText('Купил '+raw+' с карты «А», категория «Б»',context)
  if (raw.includes('RUB')||raw.includes('₽')) expect(result).toMatchObject({status:'ambiguous',reasons:expect.arrayContaining(['conflicting_currencies'])})
  else expect(result).toEqual({status:'unsupported',reason:'unsupported_currency'})
})
