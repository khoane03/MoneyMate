import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, HandCoins, LockKeyhole, Plus } from 'lucide-react'
import { supabase } from '../../shared/lib/supabase'
import { formatVnd } from '../../shared/lib/money'
import { formatDate } from '../../shared/lib/dateFormat'
import { fetchAllPages } from '../../shared/lib/pagination'
import { calculateLoanPaid, calculateLoanRemaining, calculateOutstanding, groupLoansByLender } from '../../shared/lib/loanBalances'
import { LoadingModal } from '../../shared/ui/LoadingModal'
import { ImageViewer } from '../../shared/ui/ImageViewer'
import { getPrivateImageUrl } from '../../shared/lib/privateMedia'
import { useLoanSecurity } from './loanSecurityContext'
import { Button } from '../../shared/ui/Controls'
import { TransactionLink } from '../../shared/ui/TransactionLink'

type LoanRow = {
  id: string
  kind: string
  amount_bigint: string
  accounting_date: string
  note: string
  affects_outstanding: boolean
  affects_wallet: boolean
  loan_lender_name: string | null
  loan_purpose: string | null
  loan_origin_transaction_id: string | null
  loan_connection_id: string | null
  loan_counterparty_id: string | null
}
type SharedLoan = {
  id: string; connection_id: string; borrower_user_id: string; counterparty_user_id: string
  lender_name: string; purpose: string; principal_bigint: string; accounting_date: string
}
type SharedPayment = {
  id: string; shared_loan_id: string; amount_bigint: string; accounting_date: string; reduces_balance: boolean
  status: 'pending' | 'confirmed' | 'rejected' | 'cancelled'; created_by: string; evidence_url?: string | null
}

export function LoansPage() {
  const loanSecurity = useLoanSecurity()
  const [rows, setRows] = useState<LoanRow[]>([])
  const [sharedLoans, setSharedLoans] = useState<SharedLoan[]>([])
  const [sharedPayments, setSharedPayments] = useState<SharedPayment[]>([])
  const [currentUserId, setCurrentUserId] = useState('')
  const [actionBusy, setActionBusy] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    if (!supabase) { setError('Cần cấu hình dịch vụ để mở sổ vay.'); setLoading(false); return }
    setLoading(true)
    const client = supabase
    const [result, shared, payments, user] = await Promise.all([
      fetchAllPages((from, to) => client.from('transactions')
        .select('id,kind,amount_bigint,accounting_date,note,affects_outstanding,affects_wallet,loan_lender_name,loan_purpose,loan_origin_transaction_id,loan_connection_id,loan_counterparty_id')
        .in('kind', ['borrowed_funds', 'loan_principal_payment'])
        .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAllPages((from, to) => client.from('shared_personal_loans')
        .select('id,connection_id,borrower_user_id,counterparty_user_id,lender_name,purpose,principal_bigint,accounting_date')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAllPages((from, to) => client.from('shared_personal_loan_payments')
        .select('id,shared_loan_id,amount_bigint,accounting_date,reduces_balance,status,created_by')
        .order('accounting_date', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      client.auth.getUser()
    ])
    if (result.error || shared.error || payments.error || user.error || !user.data.user) setError('Không tải được sổ vay hoặc khoản vay được chia sẻ. Kiểm tra kết nối và thử lại.')
    else {
      setRows((result.data ?? []) as LoanRow[])
      setSharedLoans((shared.data ?? []) as SharedLoan[])
      const paymentRows = (payments.data ?? []) as SharedPayment[]
      if (paymentRows.length) {
        const evidence = await client.from('shared_loan_payment_evidence').select('shared_payment_id,storage_path').in('shared_payment_id', paymentRows.map(payment => payment.id))
        if (!evidence.error) await Promise.all((evidence.data ?? []).map(async item => {
          const payment = paymentRows.find(row => row.id === item.shared_payment_id)
          if (payment) payment.evidence_url = await getPrivateImageUrl(item.storage_path, 1800).catch(() => null)
        }))
      }
      setSharedPayments(paymentRows)
      setCurrentUserId(user.data.user.id)
      setError('')
    }
    setLoading(false)
  }, [])

  const resolvePayment = async (payment: SharedPayment, approve: boolean) => {
    if (!supabase) return
    setActionBusy(payment.id)
    setError('')
    const { error: actionError } = await supabase.rpc('resolve_shared_loan_repayment', {
      p_shared_payment_id: payment.id,
      p_receiver_wallet_id: null,
      p_approve: approve
    })
    if (actionError) setError('Không thể cập nhật đề nghị trả nợ. Có thể đề nghị đã được xử lý; hãy tải lại.')
    else await refresh()
    setActionBusy('')
  }

  const cancelPayment = async (payment: SharedPayment) => {
    if (!supabase) return
    setActionBusy(payment.id)
    const { error: actionError } = await supabase.rpc('cancel_shared_loan_repayment', { p_shared_payment_id: payment.id })
    if (actionError) setError('Không thể hủy đề nghị trả nợ. Tải lại để kiểm tra trạng thái.')
    else await refresh()
    setActionBusy('')
  }

  useEffect(() => {
    const update = () => { void refresh() }
    window.addEventListener('moneymate:financial-change', update)
    return () => window.removeEventListener('moneymate:financial-change', update)
  }, [refresh])

  useEffect(() => { void refresh() }, [refresh])

  const outstanding = useMemo(() => calculateOutstanding(rows), [rows])
  const loans = useMemo(() => rows.filter(row => row.kind === 'borrowed_funds').map(loan => {
    const repayments = rows.filter(row => row.kind === 'loan_principal_payment' && row.loan_origin_transaction_id === loan.id)
    const paid = calculateLoanPaid(loan.id, rows)
    const remaining = loan.affects_outstanding ? calculateLoanRemaining(loan.id, loan.amount_bigint, rows) : null
    return { loan, repayments: repayments.sort((a, b) => b.accounting_date.localeCompare(a.accounting_date)), paid, remaining }
  }), [rows])
  const loanGroups = useMemo(() => groupLoansByLender(loans.map(item => ({
    ...item,
    id: item.loan.id,
    loan_lender_name: item.loan.loan_lender_name
  }))), [loans])
  const unlinkedRepayments = rows.filter(row => row.kind === 'loan_principal_payment' && !row.loan_origin_transaction_id)
  const hasUntrackedRows = rows.some(row => !row.affects_outstanding)

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      <LoadingModal message="Đang tải sổ Vay & Trả nợ…" show={loading} />

      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-border/40">
        <div>
          <span className="text-[11px] font-bold tracking-widest uppercase text-accent">SỔ THEO DÕI RIÊNG</span>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight mt-0.5">Vay & Trả nợ</h1>
          <p className="text-sm text-muted mt-1">Theo dõi khoản vay, lịch sử thanh toán và số dư còn lại.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          {loanSecurity?.status?.enabled && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => void loanSecurity.lock()}
              aria-label="Khóa sổ vay"
              title="Khóa sổ vay ngay"
            >
              <LockKeyhole size={16} aria-hidden="true" />
              <span>Khóa sổ</span>
            </Button>
          )}
          <TransactionLink
            to="/transactions?action=new&kind=borrowed_funds&historical=1"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-border bg-surface text-text hover:bg-accent-soft/40 font-semibold text-xs transition-all duration-150 shadow-xs active:scale-[0.98]"
          >
            <Plus size={16} aria-hidden="true" />
            <span>Thêm khoản vay cũ</span>
          </TransactionLink>
          <TransactionLink
            to="/transactions?action=new&kind=borrowed_funds"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-r from-brand-sage to-accent text-white font-semibold text-xs shadow-xs hover:brightness-105 transition-all duration-150 active:scale-[0.98]"
          >
            <Plus size={16} aria-hidden="true" />
            <span>Ghi khoản vay</span>
          </TransactionLink>
        </div>
      </header>

      {/* Loan Balance Overview Bento Card */}
      <section className="p-6 rounded-3xl bg-surface border border-border/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4" aria-label="Tổng dư nợ đang theo dõi">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-500 border border-amber-500/20 flex items-center justify-center shrink-0">
            <HandCoins size={24} />
          </div>
          <div className="space-y-0.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted block">Tổng dư nợ đang theo dõi</span>
            <strong className="text-2xl sm:text-3xl font-extrabold text-text tabular-nums block">
              {formatVnd(outstanding > 0n ? outstanding : 0n)}
            </strong>
          </div>
        </div>
        <div className="text-left sm:text-right space-y-0.5 pt-2 sm:pt-0 border-t sm:border-t-0 sm:border-l border-border/60 sm:pl-6">
          <span className="text-xs font-bold text-accent block">
            {loans.filter(item => item.remaining !== null && item.remaining > 0n).length} khoản còn dư nợ
          </span>
          <small className="text-[11px] text-muted block">Khoản vay cũ không làm tăng số dư ví.</small>
        </div>
      </section>

      {hasUntrackedRows && (
        <p className="p-3 rounded-xl bg-muted/10 text-muted text-xs" role="status">
          Một số khoản trong lịch sử được lưu mà không thay đổi tổng dư nợ.
        </p>
      )}

      {/* History & Groups */}
      <section className="space-y-4">
        <div>
          <span className="text-[11px] font-bold tracking-wider uppercase text-accent">GỘP THEO NGƯỜI CHO VAY</span>
          <h2 className="text-lg font-bold text-text">Các khoản vay</h2>
        </div>

        {error && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm flex items-center justify-between gap-3" role="alert">
            <span>{error}</span>
            <Button variant="secondary" onClick={() => void refresh()}>Thử lại</Button>
          </div>
        )}

        {!loading && !error && loans.length === 0 && (
          <div className="text-center py-16 px-4 rounded-3xl border border-dashed border-border/80 bg-surface/50 space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-accent/10 text-accent flex items-center justify-center mx-auto">
              <HandCoins size={28} />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-text">Chưa có khoản vay</h3>
              <p className="text-xs text-muted max-w-sm mx-auto">
                Thêm khoản vay mới hoặc nhập dư nợ cũ để bắt đầu theo dõi.
              </p>
            </div>
            <TransactionLink
              to="/transactions?action=new&kind=borrowed_funds&historical=1"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-accent text-white font-semibold text-xs shadow-xs hover:bg-accent/90 transition-all active:scale-[0.98]"
            >
              <Plus size={16} />
              <span>Thêm khoản vay cũ</span>
            </TransactionLink>
          </div>
        )}

        {loanGroups.map(group => {
          const totalBorrowed = group.loans.reduce((sum, item) => sum + BigInt(item.loan.amount_bigint), 0n)
          const totalPaid = group.loans.reduce((sum, item) => sum + item.paid, 0n)
          const totalRemaining = group.loans.reduce((sum, item) => sum + (item.remaining ?? 0n), 0n)
          const trackedLoans = group.loans.filter(item => item.remaining !== null)
          const lenderPrefill = group.loans.find(item => item.loan.loan_lender_name)?.loan.loan_lender_name?.trim() ?? ''

          return (
            <article key={group.key} className="p-5 sm:p-6 rounded-3xl bg-surface border border-border/80 shadow-xs space-y-5">
              {/* Group Header */}
              <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border/40">
                <div className="flex items-center gap-3">
                  <span className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
                    <HandCoins size={20} />
                  </span>
                  <div>
                    <strong className="text-base font-bold text-text block">Tổng vay từ {group.lenderName}</strong>
                    <small className="text-xs text-muted">{group.loans.length} khoản vay chi tiết</small>
                  </div>
                </div>
                <b className="text-lg font-extrabold text-text tabular-nums">{formatVnd(totalBorrowed.toString())}</b>
              </header>

              {/* Group Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-2xl bg-surface-raised border border-border/60">
                  <span className="text-[11px] text-muted font-medium block">Tổng đã vay</span>
                  <strong className="text-sm font-bold text-text tabular-nums">{formatVnd(totalBorrowed.toString())}</strong>
                </div>
                <div className="p-3.5 rounded-2xl bg-surface-raised border border-border/60">
                  <span className="text-[11px] text-muted font-medium block">Đã trả theo dõi</span>
                  <strong className="text-sm font-bold text-emerald-500 tabular-nums">{formatVnd(totalPaid.toString())}</strong>
                </div>
                <div className="p-3.5 rounded-2xl bg-surface-raised border border-border/60">
                  <span className="text-[11px] text-muted font-medium block">Còn dư nợ theo dõi</span>
                  <strong className="text-sm font-bold text-rose-500 tabular-nums">
                    {trackedLoans.length ? formatVnd(totalRemaining.toString()) : 'Không theo dõi'}
                  </strong>
                </div>
              </div>

              <div className="flex justify-end">
                <TransactionLink
                  to="/transactions?action=new&kind=borrowed_funds"
                  state={{ loanLenderPrefill: lenderPrefill }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border bg-surface text-text hover:bg-accent-soft/40 font-semibold text-xs transition-colors"
                >
                  <Plus size={15} />
                  <span>{lenderPrefill ? 'Thêm khoản vay từ người này' : 'Thêm khoản vay'}</span>
                </TransactionLink>
              </div>

              {/* Individual Loans List */}
              <div className="space-y-3 pt-1">
                {group.loans.map(({ loan, repayments, paid, remaining }) => (
                  <article key={loan.id} className="p-4 sm:p-5 rounded-2xl bg-surface-raised border border-border/60 space-y-3">
                    <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="w-8 h-8 rounded-lg bg-accent/10 text-accent flex items-center justify-center shrink-0">
                          <ArrowDownLeft size={16} />
                        </span>
                        <div>
                          <strong className="text-sm font-bold text-text block">
                            {loan.loan_purpose || loan.note || 'Khoản vay'}
                          </strong>
                          <small className="text-xs text-muted">
                            Vay từ {loan.loan_lender_name || 'Chưa ghi rõ'} · {formatDate(loan.accounting_date)}
                          </small>
                        </div>
                      </div>
                      <b className="text-base font-bold text-text tabular-nums">{formatVnd(loan.amount_bigint)}</b>
                    </header>

                    {!loan.affects_wallet && (
                      <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-muted/15 text-muted">
                        Khoản vay cũ · Không cộng vào ví
                      </span>
                    )}

                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div><span className="text-muted block text-[11px]">Đã vay</span><strong className="tabular-nums font-semibold text-text">{formatVnd(loan.amount_bigint)}</strong></div>
                      <div><span className="text-muted block text-[11px]">Đã trả</span><strong className="tabular-nums font-semibold text-emerald-500">{formatVnd(paid.toString())}</strong></div>
                      <div><span className="text-muted block text-[11px]">Còn nợ</span><strong className="tabular-nums font-semibold text-rose-500">{remaining === null ? 'Không theo dõi' : formatVnd(remaining.toString())}</strong></div>
                    </div>

                    {loan.note && loan.loan_purpose && (
                      <p className="text-xs text-muted italic">Ghi chú: {loan.note}</p>
                    )}

                    {repayments.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-border/40">
                        <span className="text-xs font-semibold text-text/80 block">Lịch sử trả nợ</span>
                        <div className="space-y-1">
                          {repayments.map(repayment => (
                            <div key={repayment.id} className="flex items-center justify-between text-xs py-1 px-2 rounded-lg bg-surface/60">
                              <span className="inline-flex items-center gap-1 text-muted">
                                <ArrowUpRight size={14} className="text-emerald-500" />
                                {formatDate(repayment.accounting_date)}
                              </span>
                              <strong className="tabular-nums text-text">{formatVnd(repayment.amount_bigint)}</strong>
                              {!repayment.affects_outstanding && (
                                <small className="text-muted text-[10px]">Không trừ dư nợ</small>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {remaining !== null && remaining > 0n && (
                      <div className="pt-1">
                        <TransactionLink
                          to={`/transactions?action=new&kind=loan_principal_payment&loanId=${loan.id}`}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-accent text-white font-semibold text-xs shadow-xs hover:bg-accent/90 transition-all active:scale-[0.98]"
                        >
                          <Plus size={15} />
                          <span>Trả nợ</span>
                        </TransactionLink>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </article>
          )
        })}

        {/* Shared Loans Section */}
        {sharedLoans.length > 0 && (
          <div className="space-y-4 pt-4 border-t border-border/40">
            <div>
              <span className="text-[11px] font-bold tracking-wider uppercase text-accent">THEO DÕI CÙNG NGƯỜI KẾT NỐI</span>
              <h2 className="text-lg font-bold text-text">Khoản vay chia sẻ</h2>
              <p className="text-xs text-muted">Thông tin ví riêng chỉ bạn xem được.</p>
            </div>

            {sharedLoans.map(loan => {
              const sourceLoan = rows.find(row => row.kind === 'borrowed_funds'
                && row.loan_connection_id === loan.connection_id
                && row.loan_counterparty_id === loan.counterparty_user_id
                && row.amount_bigint === loan.principal_bigint
                && row.accounting_date === loan.accounting_date
                && row.loan_lender_name === loan.lender_name
                && row.loan_purpose === loan.purpose)
              const payments = sharedPayments.filter(payment => payment.shared_loan_id === loan.id)
                .sort((a, b) => b.accounting_date.localeCompare(a.accounting_date))
              const paid = payments.filter(payment => payment.reduces_balance && payment.status === 'confirmed')
                .reduce((sum, payment) => sum + BigInt(payment.amount_bigint), 0n)
              const remaining = BigInt(loan.principal_bigint) > paid ? BigInt(loan.principal_bigint) - paid : 0n

              return (
                <article key={loan.id} className="p-5 sm:p-6 rounded-3xl bg-surface border border-accent/25 shadow-xs space-y-4">
                  <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-border/40">
                    <div className="flex items-center gap-3">
                      <span className="w-10 h-10 rounded-xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
                        <ArrowDownLeft size={18} />
                      </span>
                      <div>
                        <strong className="text-base font-bold text-text block">{loan.purpose}</strong>
                        <small className="text-xs text-muted">Vay từ {loan.lender_name} · {formatDate(loan.accounting_date)}</small>
                      </div>
                    </div>
                    <b className="text-lg font-extrabold text-text tabular-nums">{formatVnd(loan.principal_bigint)}</b>
                  </header>

                  <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-accent/10 text-accent border border-accent/20">
                    Hai người cùng theo dõi
                  </span>

                  <div className="grid grid-cols-3 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-surface-raised border border-border/60"><span className="text-[11px] text-muted block">Đã vay</span><strong className="tabular-nums font-bold text-text">{formatVnd(loan.principal_bigint)}</strong></div>
                    <div className="p-3 rounded-xl bg-surface-raised border border-border/60"><span className="text-[11px] text-muted block">Đã trả</span><strong className="tabular-nums font-bold text-emerald-500">{formatVnd(paid.toString())}</strong></div>
                    <div className="p-3 rounded-xl bg-surface-raised border border-border/60"><span className="text-[11px] text-muted block">Còn nợ</span><strong className="tabular-nums font-bold text-rose-500">{formatVnd(remaining.toString())}</strong></div>
                  </div>

                  {remaining > 0n && currentUserId === loan.borrower_user_id && sourceLoan && (
                    <div>
                      <TransactionLink
                        to={`/transactions?action=new&kind=loan_principal_payment&loanId=${sourceLoan.id}`}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-accent text-white font-semibold text-xs shadow-xs hover:bg-accent/90 transition-all active:scale-[0.98]"
                      >
                        <Plus size={15} />
                        <span>Trả nợ</span>
                      </TransactionLink>
                    </div>
                  )}

                  {payments.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-border/40">
                      <h4 className="text-xs font-bold text-text">Lịch sử trả nợ</h4>
                      <div className="space-y-2">
                        {payments.map(payment => (
                          <div key={payment.id} className="p-3 rounded-xl bg-surface-raised border border-border/60 space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="inline-flex items-center gap-1 text-muted">
                                <ArrowUpRight size={14} className="text-emerald-500" />
                                {formatDate(payment.accounting_date)}
                              </span>
                              <strong className="tabular-nums text-text">{formatVnd(payment.amount_bigint)}</strong>
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                payment.status === 'confirmed'
                                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                  : payment.status === 'pending'
                                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                  : 'bg-rose-500/10 text-rose-500'
                              }`}>
                                {payment.status === 'pending' ? 'Chờ xác nhận' : payment.status === 'confirmed' ? 'Đã xác nhận' : payment.status === 'rejected' ? 'Đã từ chối' : 'Đã hủy'}
                              </span>
                            </div>

                            {payment.status === 'pending' && currentUserId === loan.counterparty_user_id && (
                              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                                <Button
                                  variant="primary"
                                  disabled={actionBusy === payment.id}
                                  onClick={() => void resolvePayment(payment, true)}
                                >
                                  {actionBusy === payment.id ? 'Đang xác nhận…' : 'Xác nhận đã nhận'}
                                </Button>
                                <Button
                                  variant="secondary"
                                  disabled={actionBusy === payment.id}
                                  onClick={() => void resolvePayment(payment, false)}
                                >
                                  Từ chối
                                </Button>
                              </div>
                            )}

                            {payment.status === 'pending' && currentUserId === payment.created_by && (
                              <div className="flex items-center justify-between gap-2 pt-1">
                                <span className="text-xs text-muted">Chờ bên cho vay xác nhận. Hai ví chưa được cập nhật.</span>
                                <Button variant="secondary" disabled={actionBusy === payment.id} onClick={() => void cancelPayment(payment)}>
                                  Hủy đề nghị
                                </Button>
                              </div>
                            )}

                            {payment.evidence_url && (
                              <div className="pt-1">
                                <ImageViewer src={payment.evidence_url} alt="Ảnh minh chứng khoản trả nợ" label="Xem ảnh minh chứng" className="inline-flex items-center gap-2 text-xs font-semibold text-accent hover:underline">
                                  <img src={payment.evidence_url} alt="" className="w-12 h-12 rounded-lg object-cover border border-border" loading="lazy" />
                                  <span>Xem ảnh minh chứng</span>
                                </ImageViewer>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}

        {/* Unlinked repayments */}
        {!loading && !error && unlinkedRepayments.length > 0 && (
          <div className="space-y-3 pt-4 border-t border-border/40">
            <h3 className="text-sm font-bold text-text">Khoản trả chưa gắn với khoản vay</h3>
            <div className="space-y-2">
              {unlinkedRepayments.map(row => (
                <div key={row.id} className="flex items-center justify-between p-3.5 rounded-2xl bg-surface border border-border/60 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-text font-medium">
                    <ArrowUpRight size={15} className="text-emerald-500" />
                    {row.loan_lender_name || 'Người cho vay'} · {row.loan_purpose || formatDate(row.accounting_date)}
                  </span>
                  <strong className="text-sm font-bold text-text tabular-nums">{formatVnd(row.amount_bigint)}</strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
