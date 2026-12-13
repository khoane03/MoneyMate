import { useState } from 'react'
import { Fingerprint, KeyRound } from 'lucide-react'
import { formatVnd, normalizeVndInput, parseVnd } from '../../shared/lib/money'
import { supabase } from '../../shared/lib/supabase'
import { createUuid } from '../../shared/lib/uuid'
import { Button, Input } from '../../shared/ui/Controls'
import { LoanDialog } from './LoanDialog'
import { useLoanSecurity } from './loanSecurityContext'
import { reauthenticateWithPassword, unlockLoansWithPasskey, unlockLoansWithPassword } from './loanSecurity'
import type { LoanRow } from './loanLedger'

export function LoanCorrection({ loan, close }: { loan: LoanRow; close: () => void }) {
  const security = useLoanSecurity()
  const [command] = useState(createUuid)
  const [amount, setAmount] = useState(loan.amount_bigint)
  const [name, setName] = useState(loan.loan_lender_name ?? '')
  const [purpose, setPurpose] = useState(loan.loan_purpose ?? '')
  const [date, setDate] = useState(loan.accounting_date)
  const [income, setIncome] = useState(Boolean(loan.include_in_income))
  const [remove, setRemove] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(passkey: boolean) {
    if (busy || !supabase) return
    setError('')
    if (!navigator.onLine) { setError('Cần kết nối mạng để xác thực.'); return }
    if (!loan.updated_at) { setError('Tải lại sổ vay trước khi sửa.'); return }
    if (!remove) {
      try {
        if (!name.trim() || !purpose.trim() || !date || parseVnd(amount) <= 0n) throw new Error()
      } catch { setError('Kiểm tra tên, mục đích, ngày vay và số tiền.'); return }
    }
    setBusy(true)
    setPassword('')
    try {
      if (passkey) await unlockLoansWithPasskey()
      else if (security?.status?.enabled) await unlockLoansWithPassword(password)
      else await reauthenticateWithPassword(password)
      const { error: failure } = await supabase.rpc('correct_loan', {
        p_id: loan.id, p_expected: loan.updated_at, p_command: command, p_void: remove,
        p_amount: remove ? loan.amount_bigint : amount, p_day: remove ? loan.accounting_date : date,
        p_lender: remove ? loan.loan_lender_name : name.trim(), p_purpose: remove ? loan.loan_purpose : purpose.trim(),
        p_income: remove ? Boolean(loan.include_in_income) : income,
      })
      if (failure) {
        setError(failure.code === '23514' ? 'Khoản đã liên kết ngân hàng hoặc trả nợ. Không thể thay đổi.'
          : failure.code === '40001' ? 'Dữ liệu đã thay đổi. Hãy tải lại sổ vay.'
          : 'Chưa thể lưu. Kiểm tra kết nối và xác thực lại.')
        return
      }
      window.dispatchEvent(new Event('moneymate:financial-change'))
      close()
    } catch { setError('Không xác thực được. Hãy thử lại.') }
    finally { setBusy(false) }
  }
  return <LoanDialog title={remove ? 'Xóa khoản vay' : 'Sửa khoản vay'} busy={busy} onClose={close}>
    <fieldset disabled={busy} className="space-y-3 text-sm">
      <label className="flex min-h-11 items-center gap-2 text-expense">
        <input type="checkbox" checked={remove} onChange={event => setRemove(event.target.checked)} />
        Xóa khoản vay {formatVnd(loan.amount_bigint)}
      </label>
      {!remove && <>
        <label className="block">Người cho vay<Input maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="block">Mục đích<Input maxLength={240} value={purpose} onChange={e => setPurpose(e.target.value)} /></label>
        <label className="block">Số tiền (₫)<Input inputMode="numeric" maxLength={19} value={amount} onChange={e => setAmount(normalizeVndInput(e.target.value))} /></label>
        <label className="block">Ngày vay<Input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={income} onChange={e => setIncome(e.target.checked)} />Cộng vào thu</label>
      </>}
      {loan.loan_connection_id && <p>Thay đổi sẽ hiển thị với người đang được chia sẻ khoản này.</p>}
      <label className="block">Mật khẩu tài khoản<Input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
      {error && <p role="alert" className="text-expense">{error}</p>}
      <Button variant={remove ? 'danger' : 'primary'} disabled={!password} onClick={() => void submit(false)}>
        <KeyRound size={17} />{remove ? 'Xác thực và xóa' : 'Xác thực và lưu'}
      </Button>
      {!!security?.status?.passkeyCount && <Button onClick={() => void submit(true)}>
        <Fingerprint size={17} />{remove ? 'Xóa' : 'Lưu'} bằng passkey / Face ID
      </Button>}
    </fieldset>
  </LoanDialog>
}
