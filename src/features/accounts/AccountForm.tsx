import { useState, type FormEvent } from 'react'
import { FormField } from '@/components/form-field'
import { primary } from '@/features/auth/LoginPage'
import { currencies, decimal, kinds, templates, type Account, type Fields } from './model'
import { displayDate, formatDateInput, parseDate, today } from '@/lib/dateTime'
import type { Command } from './api'

const selectStyle = 'mt-2 block min-h-target w-full rounded-md border border-input bg-card px-3 focus-visible:outline-primary'

export function AccountForm({ account, busy, onSave }: {
  account: Account | undefined
  busy: boolean
  onSave: (command: Command) => void
}) {
  const [template,setTemplate] = useState('')
  const [errors,setErrors] = useState({ name:'', amount:'', date:'' })
  const initial = account?.snapshot ?? templates.find(item => item.name + ' ' + item.currency_code === template)
  const [amount,setAmount] = useState('')
  const [day,setDay] = useState(() => displayDate(today()))
  const negative = amount.startsWith('-')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (key:string) => String(form.get(key) ?? '').trim()
    const fields: Fields = {
      name:value('name'), institution:value('institution') || null, description:value('description') || null,
      currency_code: (value('currency') || initial?.currency_code) as Fields['currency_code'],
      type: (value('kind') || initial?.type) as Fields['type'],
    }
    const sum = decimal(amount)
    const date = parseDate(day)
    const invalid = {
      name:fields.name ? '' : 'Введите название счёта',
      amount:!account && !sum ? 'Введите сумму до 16 целых и двух дробных цифр' : '',
      date: account ? '' : !date ? 'Введите существующую дату в формате ДД.ММ.ГГГГ' :
        date > today() ? 'Укажите сегодня или прошедшую дату' : '',
    }
    setErrors(invalid)
    if (Object.values(invalid).some(Boolean)) return
    if (account) onSave({ action:'update_account',payload:{ id:account.id,expected:account.snapshot,fields } })
    else if (sum && date) onSave({ action:'create_account',payload:{ fields,amount:sum,date } })
  }

  return <form onSubmit={submit} noValidate autoComplete="off">
    <fieldset disabled={busy} className="grid min-w-0 gap-4">
      {!account && <label>Шаблон
        <select className={selectStyle} value={template} onChange={e => setTemplate(e.target.value)}>
          <option value="">Без шаблона</option>
          {templates.map(t => <option key={t.name+t.currency_code}>{t.name} {t.currency_code}</option>)}
        </select>
      </label>}
      <div key={template} className="grid gap-4">
        <FormField id="name" name="name" label="Название счёта" required maxLength={150}
          defaultValue={initial?.name ?? ''} error={errors.name} />
        <FormField id="institution" name="institution" label="Банк или платёжная система"
          defaultValue={initial?.institution ?? ''} maxLength={150} />
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
          <label>Тип счёта<select className={selectStyle} name="kind" disabled={account?.history}
            defaultValue={initial?.type ?? 'bank'}>
            {Object.entries(kinds).map(([key,title]) => <option key={key} value={key}>{title}</option>)}
          </select></label>
          <label>Валюта<select className={selectStyle} name="currency" disabled={account?.history}
            defaultValue={initial?.currency_code ?? 'EUR'}>
            {currencies.map(code => <option key={code}>{code}</option>)}
          </select></label>
        </div>
        {account?.history && <p className="text-sm">У счёта есть история. Изменить тип и валюту нельзя.</p>}
      </div>
      {!account && <>
        <FormField id="amount" label="Начальный остаток" inputMode="decimal" required placeholder="0,00"
          value={amount} error={errors.amount}
          onChange={e => setAmount(e.target.value.trim().replace('−','-'))}
          description="Не считается доходом или расходом. Для пустого счёта введите 0." />
        <button type="button" aria-pressed={negative} className="min-h-target rounded-md border border-input text-primary"
          onClick={() => setAmount(negative ? amount.slice(1) : '-' + amount)}>{negative ? 'Убрать минус' : 'Поставить минус'}</button>
        <FormField id="date" name="date" type="text" inputMode="numeric" label="Дата остатка" required
          placeholder="ДД.ММ.ГГГГ" value={day} onChange={e => setDay(formatDateInput(e.target.value))}
          description="ДД.ММ.ГГГГ по времени Никосии. Можно ввести 8 цифр без точек." error={errors.date} />
      </>}
      <FormField id="description" name="description" label="Описание" defaultValue={initial?.description ?? ''} />
      <button className={primary}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>
    </fieldset>
  </form>
}
