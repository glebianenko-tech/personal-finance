export const kinds = { bank: 'Банковский счёт', cash: 'Наличные', wallet: 'Электронный кошелёк', savings: 'Накопительный счёт' }
export const currencies = ['EUR','USD','RUB'] as const
export type Fields = {
  name: string
  type: keyof typeof kinds
  currency_code: typeof currencies[number]
  institution: string | null
  description: string | null
}
export type Account = {
  id: string
  snapshot: Fields & { archived_at: string | null }
  balance: string
  history: boolean
  future: boolean
  opening: { date: string; amount: string; eur: string | null } | null
}
export const templates: Fields[] = ([
  ['Revolut','EUR'],['Revolut','USD'],['Alpha Bank','EUR'],['Тинькофф','RUB'],['Eurobank','EUR'],
  ['Наличные','EUR'],['Наличные','USD'],['Наличные','RUB'],
] as const).map(([name, currency_code]) => ({
  name, currency_code, description: null,
  type: name === 'Наличные' ? 'cash' : 'bank', institution: name === 'Наличные' ? null : name,
}))

export function decimal(input: string) {
  const value = input.trim().replace(',', '.')
  return /^-?(0|[1-9]\d{0,15})(\.\d{1,2})?$/.test(value) ? value : null
}

export function money(value: string, currency: string) {
  const [whole, cents = ''] = value.split('.')
  return whole!.replace('-', '−').replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ',' +
    cents.padEnd(2, '0') + ' ' + (currency === 'EUR' ? '€' : currency)
}
