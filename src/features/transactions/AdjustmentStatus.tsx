import { money } from '@/features/accounts/model'
import { displayDate } from '@/lib/dateTime'
import type { AdjustmentReceipt } from './api'

export function AdjustmentStatus({ receipt:r }:{ receipt:AdjustmentReceipt }) {
  return <div role="status" className="grid gap-1">
    <strong>{r.manual_transaction==='unchanged' ? 'Остатки совпадают. Операция не создана.' : 'Корректировка сохранена'}</strong>
    <p>{displayDate(r.date)} · {money(r.preview.balance,r.currency)} → {money(r.actual,r.currency)}</p>
    {r.preview.eur===null && <p>Нет курса на дату сверки. Сумма сохранена без оценки в EUR.</p>}
  </div>
}
