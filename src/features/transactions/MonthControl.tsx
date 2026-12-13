import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { currentMonth } from './ledgerMonth'
import './ledger.css'

export function MonthControl({ value, onChange }: { value: string; onChange: (month: string) => void }) {
  const now = currentMonth()
  const step = (by: number) => {
    const next = new Date(value + '-01T00:00:00Z')
    next.setUTCMonth(next.getUTCMonth() + by)
    onChange(next.toISOString().slice(0, 7))
  }
  return <div className="ledger-month">
    <button type="button" aria-label="Tháng trước" disabled={value <= '0001-01'} onClick={() => step(-1)}><ChevronLeft size={19} /></button>
    <label>
      <CalendarDays size={18} />
      <span aria-hidden="true">Tháng {Number(value.slice(5))} / {value.slice(0,4)}</span>
      <input type="month" aria-label="Chọn tháng" value={value} min="0001-01" max={now} onChange={event => {
        const month = event.target.value
        if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= '0001-01' && month <= now) onChange(month)
      }} />
    </label>
    <button type="button" aria-label="Tháng sau" disabled={value >= now} onClick={() => step(1)}><ChevronRight size={19} /></button>
    {value !== now && <button className="ledger-today" type="button" onClick={() => onChange(now)}>Tháng này</button>}
  </div>
}
