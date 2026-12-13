import { useState, type FormEvent } from 'react'
import { Check, Layers } from 'lucide-react'
import { formatDate } from '../../shared/lib/dateFormat'
import { formatVnd, normalizeVndInput, parseVnd } from '../../shared/lib/money'
import { supabase } from '../../shared/lib/supabase'
import { createUuid } from '../../shared/lib/uuid'
import { AmountInWords } from '../../shared/ui/AmountInWords'
import { Button, Input } from '../../shared/ui/Controls'
import { showToast } from '../../shared/ui/toast'
import { LoanDialog } from './LoanDialog'
import { accountingDay, allocatePayment, type Lender } from './loanLedger'

export function GroupRepayment({ group, close }: { group: Lender; close: () => void }) {
  const [command] = useState(createUuid)
  const [date, setDate] = useState(() => accountingDay(new Date()))
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [locked, setLocked] = useState(false)
  let amount = 0n
  try { amount = parseVnd(input) } catch { /* Show validation before sending. */ }
  const portions = allocatePayment(group, amount)
  const valid = portions.length > 0 && portions.length <= 100 && Boolean(date)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid || busy) return
    if (!navigator.onLine || !supabase) { setError('Cần kết nối mạng để ghi trả nợ.'); return }
    setBusy(true)
    setError('')
    setLocked(true)
    try {
      const { error: rpcError } = await supabase.rpc('repay_private_loans', {
        p_command: command, p_day: date,
        p_allocations: portions.map(({ loan, amount }) => ({ id: loan.id, amount: amount.toString() }))
      })
      if (rpcError) {
        if (['22023', '23514', '42501'].includes(rpcError.code)) {
          setLocked(false)
          setError('Dư nợ hoặc quyền truy cập đã thay đổi. Đóng và tải lại sổ vay để kiểm tra.')
          return
        }
        throw rpcError
      }
      close()
      showToast('Đã ghi khoản trả nợ.', 'success')
      window.dispatchEvent(new Event('moneymate:financial-change'))
    } catch {
      setError('Chưa xác nhận được kết quả. Thử lại với cùng mã giao dịch để tránh ghi trùng.')
    } finally { setBusy(false) }
  }

  return <LoanDialog title="Trả nợ chung" onClose={close} busy={busy}>
    <form onSubmit={submit} className="space-y-4">
      <div className="rounded-2xl bg-accent/10 p-4">
        <strong className="flex gap-2 items-center"><Layers size={18} />{group.name}</strong>
        <p className="text-sm mt-1">Tổng dư nợ · {formatVnd(group.total)}</p>
      </div>
      <fieldset disabled={locked || busy} className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="group-amount">Số tiền trả (₫)</label>
          {group.total <= 9223372036854775807n && <Button type="button" onClick={() => setInput(String(group.total))}>Trả hết</Button>}
        </div>
        <Input id="group-amount" required inputMode="numeric" maxLength={19} value={input}
          onChange={event => setInput(normalizeVndInput(event.target.value))} aria-describedby="group-amount-words" />
        <AmountInWords id="group-amount" value={input} />
        <label className="grid gap-1.5">Ngày trả<Input type="date" value={date} required onChange={event => setDate(event.target.value)} /></label>
      </fieldset>
      {input && !portions.length && <p role="alert">Nhập số tiền dương, không vượt quá dư nợ.</p>}
      {portions.length > 100 && <p role="alert">Mỗi lần trả tối đa 100 khoản. Hãy giảm số tiền.</p>}
      {valid && <div className="space-y-2 text-sm">
        <h3 className="font-bold">Phân bổ từ khoản vay cũ nhất</h3>
        {portions.map(({ loan, amount }) => <div key={loan.id} className="flex flex-wrap justify-between items-center gap-2 py-2 border-b border-border">
          <span>{loan.loan_purpose}<small className="block text-muted">{formatDate(loan.accounting_date)}</small></span>
          <b>{formatVnd(amount)}</b>
        </div>)}
        <p>Tổng trả <strong>{formatVnd(amount)}</strong></p>
        <p>Sau khi trả còn <strong>{formatVnd(group.total - amount)}</strong></p>
      </div>}
      {error && <p role="alert" className="text-sm text-expense">{error}</p>}
      <Button type="submit" variant="primary" className="w-full" disabled={busy || !valid}>
        <Check size={18} />{busy ? 'Đang ghi…' : locked ? 'Thử lại' : 'Xác nhận trả nợ'}
      </Button>
    </form>
  </LoanDialog>
}
