import { useEffect, useState, type FormEvent } from 'react'
import { ChartColumn, Check } from 'lucide-react'
import { formatDate } from '../../shared/lib/dateFormat'
import { formatVnd } from '../../shared/lib/money'
import { fetchAllPages } from '../../shared/lib/pagination'
import { supabase } from '../../shared/lib/supabase'
import { Button, Input } from '../../shared/ui/Controls'
import type { InboundBankTransaction } from '../transactions/BankInbox'
import { LenderField } from './LenderField'
import { loanColumns, loanSummaries, type Summary } from './loanLedger'

type Props = { item: InboundBankTransaction; busy: boolean; approve: (lender: string, purpose: string, origin: string | null) => void }

export function BankLoanApproval({ item, busy, approve }: Props) {
  const [loans, setLoans] = useState<Summary[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [lender, setLender] = useState('')
  const [purpose, setPurpose] = useState('')
  const [origin, setOrigin] = useState('')
  const borrowing = item.kind === 'income'
  const amount = BigInt(item.amount_bigint)
  useEffect(() => {
    let ignored = false
    const client = supabase
    if (!client) return
    void fetchAllPages((from, to) => client.from('transactions').select(loanColumns)
      .in('kind', ['borrowed_funds', 'loan_principal_payment'])
      .order('created_at', { ascending: false }).order('id').range(from, to))
      .then(result => {
        if (ignored) return
        if (result.error || !result.data) setFailed(true)
        else setLoans(loanSummaries(result.data))
      }).catch(() => { if (!ignored) setFailed(true) })
    return () => { ignored = true }
  }, [attempt])

  if (!supabase || failed) return <div className="space-y-3">
    <p role="alert">Không tải được sổ vay. Vui lòng kiểm tra kết nối.</p>
    <Button onClick={() => { setFailed(false); setAttempt(attempt + 1) }}>Thử lại</Button>
  </div>
  if (!loans) return <p role="status">Đang tải sổ vay…</p>
  const eligible = loans.filter(({ loan, remaining }) => !loan.loan_connection_id && !loan.loan_counterparty_id && remaining !== null && remaining >= amount)
  const valid = borrowing ? Boolean(lender.trim() && purpose.trim()) : eligible.some(({ loan }) => loan.id === origin)
  function submit(event: FormEvent) {
    event.preventDefault()
    if (valid && !busy) approve(lender.trim(), purpose.trim(), borrowing ? null : origin)
  }

  return <form onSubmit={submit} className="space-y-4">
    <p className="flex gap-2 items-center p-3 rounded-xl bg-accent/10 text-sm font-semibold">
      <ChartColumn className="shrink-0" size={18} />
      {borrowing ? 'Tăng dư nợ và cộng vào tổng thu' : 'Giảm dư nợ và cộng vào tổng chi'}
    </p>
    {borrowing ? <fieldset disabled={busy} className="space-y-4">
      <legend className="font-bold">Khoản vay cá nhân</legend>
      <LenderField value={lender} onChange={setLender} names={loans.map(({ loan }) => loan.loan_lender_name ?? '')} />
      <label className="grid gap-1.5">Mục đích vay
        <Input required maxLength={240} value={purpose} onChange={event => setPurpose(event.target.value)} />
      </label>
    </fieldset> : <fieldset disabled={busy} className="space-y-2">
      <legend className="font-bold">Chọn khoản vay cá nhân</legend>
      {!eligible.length && <p className="text-sm text-muted">Không có khoản vay riêng tư nào còn đủ dư nợ cho lần trả này.</p>}
      {eligible.map(({ loan, remaining }) => <label key={loan.id}
        className="flex gap-3 items-center p-3 rounded-2xl bg-surface-raised border border-border cursor-pointer has-checked:border-accent">
        <input type="radio" name="origin" value={loan.id} checked={origin === loan.id} onChange={() => setOrigin(loan.id)} className="size-5 shrink-0 accent-accent" />
        <span>
          <strong className="block">{loan.loan_lender_name}</strong>
          <small className="block text-muted">{formatDate(loan.accounting_date)} · {loan.loan_purpose}</small>
          <span className="block mt-1">Còn {formatVnd(remaining!)}</span>
          {origin === loan.id && <span className="block mt-1 text-accent" role="status">Sau khi trả còn {formatVnd(remaining! - amount)}</span>}
        </span>
      </label>)}
    </fieldset>}
    <Button variant="primary" type="submit" disabled={!valid || busy} className="w-full">
      <Check size={18} />{busy ? 'Đang duyệt…' : borrowing ? 'Duyệt vay và cộng vào thu' : 'Duyệt trả nợ và cộng vào chi'}
    </Button>
  </form>
}
