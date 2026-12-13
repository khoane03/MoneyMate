import { useId, useRef } from 'react'
import { UserRound, Users } from 'lucide-react'
import { Input } from '../../shared/ui/Controls'

type Props = {
  value: string
  onChange: (value: string) => void
  names: string[]
  disabled?: boolean
}

export function LenderField({ value, onChange, names, disabled }: Props) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const choices = [...new Set(names.map(name => name.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'))
  return <div className="grid gap-2 text-sm font-semibold">
    <label className="flex items-center gap-2" htmlFor={id}><UserRound size={16} /> Người cho vay</label>
    <div className="flex items-center gap-2">
      <Input id={id} ref={input} required disabled={disabled} autoComplete="off" maxLength={120} placeholder="Nhập tên"
        value={value} onChange={event => onChange(event.target.value)} />
      {choices.length > 0 && <label className="relative inline-flex items-center gap-1.5 rounded-xl bg-accent/10 text-accent px-3 py-3 focus-within:ring-2">
        <Users size={18} /> Chọn
        <select disabled={disabled} className="absolute inset-0 h-full w-full opacity-0 cursor-pointer" aria-label="Chọn người cho vay đã có"
          value={choices.includes(value) ? value : ''} onChange={event => {
            onChange(event.target.value)
            if (!event.target.value) input.current?.focus()
          }}>
          <option value="">Nhập tên mới</option>
          {choices.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>}
    </div>
  </div>
}
