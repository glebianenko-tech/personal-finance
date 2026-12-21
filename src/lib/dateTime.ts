const timeZone = 'Europe/Nicosia'
const clock = new Intl.DateTimeFormat('ru-RU', {
  timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function today(date = new Date()) {
  return date.toLocaleDateString('sv-SE', { timeZone })
}

// Calendar dates have no offset. Only timestamps are converted to Nicosia.
export function displayDate(iso: string) {
  return iso.split('-').reverse().join('.')
}

export function displayTimestamp(iso: string) {
  const date = new Date(iso)
  return displayDate(today(date)) + ' ' + clock.format(date)
}

export function formatDateInput(value: string) {
  return value.replace(/^(\d{2})(\d{2})(\d{4})$/, '$1.$2.$3')
}

export function parseDate(value: string) {
  if (!/^\d{2}\.\d{2}\.\d{4}$/.test(value)) return null
  const iso = value.split('.').reverse().join('-')
  const date = new Date(iso + 'T00:00:00Z')
  if (iso.startsWith('0000') || !Number.isFinite(date.getTime())) return null
  return date.toISOString().slice(0,10) === iso ? iso : null
}
