import {expect,test} from 'vitest'
import {parseFinancialText} from '@/features/text-parser/parse'
import {context} from '../../fixtures/text-parser/corpus'
import {complete} from '../../fixtures/text-parser/boundaries'
test.each(['один миллионов','один один','один сто','двадцать десять','три тысячи один миллион','ноль пять','одиннадцать тысячи','пятьдесят шестьдесят','две тысячи тысячи'])('bad group %s',words=>{
  expect(parseFinancialText(complete.replace('5',words),context).status).toBe('invalid')
})
test.each(['0','1','99','100'])('minor unit %s',n=>{
  const result=parseFinancialText(complete.replace('5 евро','5 евро '+n+' центов'),context)
  if (n==='100') expect(result.status).toBe('invalid')
  else expect(result).toMatchObject({status:'recognized',fields:{money:{amount:'5.'+n.padStart(2,'0')}}})
})
