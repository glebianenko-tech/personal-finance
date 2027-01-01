import {useEffect,useRef,useState} from 'react'
import {Card} from '@/components/ui/card'
import {displayDate,today} from '@/lib/dateTime'
import {parseFinancialText} from './parse'
import type {Ambiguity,Invalid,Missing,Money,ParseResult,Unsupported} from './contract'

const labels:Record<Missing,string>={
  intent:'тип операции',amount:'сумма',currency:'валюта',account:'счёт',category:'категория',
  destinationAccount:'счёт зачисления',destinationAmount:'сумма зачисления',destinationCurrency:'валюта зачисления',
}
const intent={income:'Доход',expense:'Расход',transfer:'Перевод',exchange:'Обмен'}
const reasons:Record<Ambiguity,string>={
  missing_fields:'',multiple_intents:'Уточните действие.',multiple_amounts:'Указано несколько сумм.',
  multiple_dates:'Указано несколько дат.',multiple_accounts:'Несколько счетов для одной стороны.',
  multiple_categories:'Указано несколько категорий.',conflicting_currencies:'Проверьте валюты.',
  unclear_direction:'Уточните направление операции.',negation:'Действие отрицается.',
  unclear_description:'Уточните описание.',factuality_unclear:'Неясно, что произошло.',
  future_date_conflict:'Для операции с будущей датой используйте ручной ввод.',
  unclear_quantity:'Отделите количество от итоговой суммы словом «за».',
}
const errors:Record<Invalid,string>={
  empty_input:'Введите текст.',input_too_long:'Сократите текст до 1 000 знаков.',too_many_tokens:'Сократите сообщение.',
  invalid_character:'Уберите управляющие символы.',invalid_quoted_field:'Проверьте кавычки и заполните поле.',
  mention_too_long:'Сократите название до 100 знаков.',description_too_long:'Сократите описание до 500 знаков.',
  too_many_dates:'Укажите одну дату.',too_many_amounts:'Слишком много сумм.',number_too_long:'Сократите запись числа.',
  invalid_amount:'Проверьте формат суммы.',zero_amount:'Укажите сумму больше нуля.',negative_amount:'Введите сумму без минуса.',
  amount_overflow:'Сумма превышает допустимый предел.',excess_precision:'Допустимо до двух знаков после запятой.',
  invalid_number_words:'Проверьте число или введите его цифрами.',invalid_date:'Проверьте дату.',
  inconsistent_transfer:'Суммы перевода в одной валюте должны совпадать.',unrecognized_input:'Опишите одну операцию.',
}
const unsupported:Record<Unsupported,string>={
  debt:'Долги',loan:'Кредиты',repayment:'Погашения',interest:'Проценты',reconciliation:'Сверка',
  opening_balance:'Начальный остаток',vehicle:'Операции с автомобилем',scheduled_operation:'Расписания',
  lifecycle_action:'Изменение истории',multiple_operations:'Несколько операций',fee:'Комиссия',
  unsupported_currency:'Другая валюта',unsupported_number_format:'Такой формат числа',
  unsupported_date_format:'Такой формат даты',non_transaction:'Нефинансовое сообщение',
  unsupported_quote:'Цитата без названия поля',informational_query:'Вопрос',conditional_statement:'Условие',
  hypothetical_statement:'Предположение',planned_operation:'План',intended_operation:'Намерение',unit_price:'Цена за единицу',
}
function value(m:Partial<Money>) {
  return [m.amount?.replace('.',','),m.currency,m.currencySource?'($ принят за USD)':''].filter(Boolean).join(' ')
}

function Details({result:r}:{result:ParseResult}) {
  if (r.status==='invalid') return <p>{r.errors.map(e=>errors[e]).join(' ')}</p>
  if (r.status==='unsupported') return <p>{unsupported[r.reason]} — вне возможностей разбора.</p>
  const f=r.fields
  return <>
    <p className="font-semibold">{f.intent?intent[f.intent]:'Тип не определён'}
      {f.money && ' · '+value(f.money)}
      {'destinationMoney' in f && f.destinationMoney && ' → '+value(f.destinationMoney)}</p>
    {f.date && <p>Дата · {displayDate(f.date.value)}{f.date.source==='default'?' (по умолчанию)':''}</p>}
    {f.account && <p>Счёт · {f.account.text}</p>}
    {'destinationAccount' in f && f.destinationAccount && <p>Зачисление · {f.destinationAccount.text}</p>}
    {'category' in f && f.category && <p>Категория · {f.category.text}</p>}
    {f.description && <p>Описание · {f.description}</p>}
    {r.status==='ambiguous' && <>
      {r.reasons.map(code=>code==='missing_fields'?null:<p key={code}>{reasons[code]}</p>)}
      {!!r.missing.length && <p>Не указаны поля — {r.missing.map(key=>labels[key]).join(', ')}.</p>}
    </>}
    <p className="text-muted-foreground">Названия счетов и категорий не проверены.</p>
  </>
}

export function TextParserPreview() {
  const [open,setOpen]=useState(false)
  const [input,setInput]=useState('')
  const [result,setResult]=useState<ParseResult|'error'>()
  const editor=useRef<HTMLTextAreaElement>(null)
  function clear() {
    setResult(undefined)
    setInput('')
  }
  useEffect(()=>{
    function reset() {
      if (editor.current) editor.current.value=''
      clear()
      setOpen(false)
    }
    window.addEventListener('pagehide',reset)
    window.addEventListener('pageshow',reset)
    return ()=>{
      window.removeEventListener('pagehide',reset)
      window.removeEventListener('pageshow',reset)
    }
  },[])
  function preview() {
    try {
      setResult(parseFinancialText(input,{today:today(),timeZone:'Europe/Nicosia'}))
    } catch {
      setResult('error')
    }
  }
  return <Card className="min-w-0 gap-3 p-4">
    <button type="button" className="flex min-h-target items-center justify-between font-semibold"
      aria-expanded={open} aria-controls="text-preview" onClick={()=>{clear();setOpen(!open)}}>
      Разобрать текст<span aria-hidden="true">{open?'−':'+'}</span>
    </button>
    <div id="text-preview" hidden={!open}>
      {open && <div className="grid min-w-0 gap-3">
        <label htmlFor="entry-text">Одна операция · только предпросмотр</label>
        <textarea id="entry-text" rows={3} ref={editor} value={input} autoComplete="off" autoCorrect="off"
          spellCheck={false} placeholder="Например, вчера купил кофе за 4 евро"
          className="w-full min-w-0 rounded-md border border-input bg-card p-3"
          onChange={event=>{setInput(event.target.value);setResult(undefined)}}/>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="min-h-target rounded-md bg-primary px-4 text-primary-foreground" onClick={preview}>Разобрать</button>
          <button type="button" className="min-h-target px-2" onClick={()=>{clear();editor.current?.focus()}}>Очистить</button>
        </div>
        <div role="status" aria-atomic="true" className="grid gap-1 wrap-anywhere">
          {result && <>
            <strong>Операция не сохранена.</strong>
            {result==='error'?<p>Разбор недоступен. Ручная форма ниже.</p>:<Details result={result}/>}
          </>}
        </div>
      </div>}
    </div>
  </Card>
}
