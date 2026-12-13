import { Surface } from '../../shared/ui/Surface'
import { TransactionLink } from '../../shared/ui/TransactionLink'
import { Button as CommonButton } from '../../shared/ui/Controls'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  CirclePlus,
  Eye,
  EyeOff,
  HandCoins,
  Landmark,
  CalendarClock,
  RefreshCw,
  ScanLine,
  Zap,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../../shared/lib/supabase'
import { formatVnd } from '../../shared/lib/money'
import { formatDate } from '../../shared/lib/dateFormat'
import { fetchAllPages } from '../../shared/lib/pagination'
import { fetchCashflow } from '../../shared/lib/cashflow'
import { currentMonth, monthBounds, groupDays, flowTotals } from '../transactions/ledgerMonth'
import { MonthControl } from '../transactions/MonthControl'
import './dashboard.css'
import { LoadingModal } from '../../shared/ui/LoadingModal'
import { isIncomeKind, isSpendingKind } from '../../shared/lib/spending'
import { BankInbox, type InboundBankTransaction } from '../transactions/BankInbox'

type Transaction = {
  id: string
  kind: string
  amount_bigint: string
  accounting_date: string
  occurred_at: string
  created_at: string
  note: string
  category_id: string | null
  include_in_income?: boolean | null
}
type Category = { id: string; name: string; kind: 'income' | 'expense' }
type DashboardData = {
  transactions: Transaction[]
  categories: Category[]
  planned: { id: string; amount_bigint: string; expected_date: string; status: string }[]
  inbound: InboundBankTransaction[]
}

export function DashboardPage() {
  const request = useRef(0)
  const [data, setData] = useState<DashboardData>({
    transactions: [],
    categories: [],
    planned: [],
    inbound: [],
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedMonth, setSelectedMonth] = useState(currentMonth)
  const [showBalance, setShowBalance] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mm_show_balance') === 'true'
    } catch {
      return false
    }
  })

  function toggleBalanceVisibility() {
    setShowBalance((prev) => {
      const next = !prev
      try {
        localStorage.setItem('mm_show_balance', String(next))
      } catch {
        /* ignore */
      }
      return next
    })
  }

  const refresh = useCallback(async () => {
    if (!supabase) {
      setLoading(false)
      return
    }
    const client = supabase
    setLoading(true)
    setError('')
    const id = ++request.current
    const [first, last] = monthBounds(selectedMonth)
    const [transactions, categories, planned, inbound] = await Promise.all([
      fetchCashflow(first, last),
      fetchAllPages((from, to) => client.from('categories').select('id,name,kind')
        .order('kind').order('name').order('id').range(from, to)),
      fetchAllPages((from, to) => client.from('planned_expenses')
        .select('id,amount_bigint::text,expected_date,status').eq('status', 'planned')
        .gte('expected_date', first).lte('expected_date', last).order('expected_date').order('id').range(from, to)),
      fetchAllPages((from, to) => client.from('inbound_bank_transactions')
        .select('id,bank_code,account_number_hint,raw_message,amount_bigint::text,kind,description,occurred_at,status,suggested_wallet_id,suggested_category_id,matched_transaction_id,created_at')
        .eq('status', 'pending')
        .order('occurred_at', { ascending: false }).range(from, to))
    ])
    if (id !== request.current) return
    if (transactions.error || categories.error || planned.error) {
      setError('Chưa tải được tổng quan. Kiểm tra mạng rồi thử tải lại.')
    } else {
      setData({
        transactions: (transactions.data ?? []) as Transaction[],
        categories: (categories.data ?? []) as Category[],
        planned: (planned.data ?? []) as DashboardData['planned'],
        inbound: (inbound.data ?? []) as InboundBankTransaction[],
      })
    }
    setLoading(false)
  }, [selectedMonth])

  useEffect(() => {
    const update = () => { void refresh() }
    window.addEventListener('moneymate:financial-change', update)
    return () => window.removeEventListener('moneymate:financial-change', update)
  }, [refresh])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const summary = useMemo(() => {
    const rows = data.transactions.filter(row => row.accounting_date.startsWith(selectedMonth))
    const { income, expense, incomeCount, expenseCount } = flowTotals(rows)
    const categories = new Map<string, bigint>()
    const recent = rows.filter(row => isSpendingKind(row.kind) || isIncomeKind(row.kind, row.include_in_income))
      .sort((a, b) => b.accounting_date.localeCompare(a.accounting_date) || b.created_at.localeCompare(a.created_at))
    for (const row of recent) {
      if (!isSpendingKind(row.kind)) continue
      const name = row.kind === 'loan_principal_payment' ? 'Trả nợ'
        : data.categories.find(category => category.id === row.category_id)?.name ?? 'Khác'
      categories.set(name, (categories.get(name) ?? 0n) + BigInt(row.amount_bigint))
    }
    const topCategories = [...categories].sort((a,b) => a[1] === b[1] ? a[0].localeCompare(b[0], 'vi') : a[1] > b[1] ? -1 : 1)
    const days = groupDays(recent).reverse()
    const peak = days.reduce((max, day) => day.expense > max ? day.expense : max, 0n)
    return { incomeCurrent: income, expenseCurrent: expense, incomeCount, expenseCount, recent, topCategories, days, peak }
  }, [data, selectedMonth])

  const isCurrentMonthSelected = selectedMonth === currentMonth()
  const currentMonthLabel = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', month: 'long',
    year: 'numeric',
  }).format(new Date(`${selectedMonth}-01T12:00:00+07:00`))
  const monthNet = summary.incomeCurrent - summary.expenseCurrent
  const upcomingPlanned = data.planned.filter(item => item.expected_date.startsWith(selectedMonth))
  const upcomingPlannedTotal = upcomingPlanned.reduce((sum, item) => sum + BigInt(item.amount_bigint), 0n)

  return (
    <section className="dashboard w-full max-w-6xl mx-auto space-y-6" aria-labelledby="dashboard-title">
      <LoadingModal message="Đang tổng hợp dữ liệu tài chính…" show={loading} />
      <header className="dashboard-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-border/50">
        <div>
          <p className="eyebrow text-[11px] font-bold tracking-wider text-muted uppercase">TÀI CHÍNH CỦA BẠN</p>
          <h1 id="dashboard-title" className="text-2xl sm:text-3xl font-extrabold tracking-tight text-text">Tổng quan</h1>
          <p className="subheading text-xs sm:text-sm text-muted mt-0.5">
            Thu chi và giao dịch trong {currentMonthLabel}.
          </p>
        </div>
        <div className="dashboard-actions flex items-center gap-2.5">
          <CommonButton
            className="icon-button"
            type="button"
            onClick={() => void refresh()}
            aria-label="Làm mới dữ liệu"
            disabled={loading}
          >
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
          </CommonButton>
          <TransactionLink
            className="primary-button !min-h-[42px] px-3.5 sm:px-4 text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all text-white"
            to="/transactions?action=new"
            aria-label="Ghi giao dịch"
            title="Ghi giao dịch"
          >
            <CirclePlus size={18} aria-hidden="true" />
            <span>Ghi giao dịch</span>
          </TransactionLink>
        </div>
      </header>

      {error && (
        <div className="dashboard-error p-4 rounded-xl bg-expense/10 border border-expense/20 text-expense flex items-center justify-between gap-3 text-sm font-medium" role="alert">
          <span>{error}</span>
          <CommonButton
            type="button"
            className="text-button underline hover:opacity-80"
            onClick={() => void refresh()}
          >
            Thử lại
          </CommonButton>
        </div>
      )}

      <MonthControl value={selectedMonth} onChange={setSelectedMonth} />
      {!error && <>
          {/* Monthly Cashflow Overview Hero Card */}
          <section
            className="balance-overview-card relative overflow-hidden rounded-3xl p-5 sm:p-7 bg-gradient-to-br from-brand-sage via-[#0f766e] to-accent text-white shadow-xl shadow-accent/15 border border-white/20"
            aria-label={`Tổng quan dòng tiền ${currentMonthLabel}`}
          >
            <div className="card-top-row relative z-10 flex flex-wrap items-center justify-between gap-2.5 mb-4">
              <div className="card-brand-tag flex items-center gap-2">
                <span className="card-chip w-6 h-4.5 rounded bg-gradient-to-br from-amber-200 to-amber-500 shadow-xs" aria-hidden="true" />
                <span className="card-brand-label text-[10px] tracking-widest font-bold uppercase text-white/90">DÒNG TIỀN {currentMonthLabel}</span>
              </div>
              <div className="flex items-center gap-2">
                <CommonButton
                  type="button"
                  className="privacy-toggle-btn inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold backdrop-blur-md active:scale-95 transition-all"
                  onClick={toggleBalanceVisibility}
                  aria-label={
                    showBalance ? 'Ẩn số tiền' : 'Hiện số tiền'
                  }
                  title={showBalance ? 'Ẩn số tiền' : 'Hiện số tiền'}
                >
                  {showBalance ? <Eye size={15} /> : <EyeOff size={15} />}
                  <span>{showBalance ? 'Ẩn số tiền' : 'Hiện số tiền'}</span>
                </CommonButton>
              </div>
            </div>

            <div className="card-balance-body relative z-10 my-3">
              <span className="balance-label text-[11px] font-semibold tracking-wider uppercase text-white/80">
                {isCurrentMonthSelected
                  ? 'CHÊNH LỆCH THU - CHI THÁNG NÀY'
                  : `CHÊNH LỆCH THU - CHI ${currentMonthLabel.toUpperCase()}`}
              </span>
              <strong className="balance-amount-display block text-3xl sm:text-4xl md:text-5xl font-extrabold tracking-tight tabular-nums my-2 break-words">
                {loading
                  ? 'Đang tải…'
                  : showBalance
                    ? `${monthNet > 0n ? '+' : ''}${formatVnd(monthNet)}`
                    : '•••••••• ₫'}
              </strong>
              <div className="card-footer-meta flex flex-wrap items-center gap-4 text-xs text-white/85">
                <span className="inline-flex items-center gap-1.5">
                  <ArrowDownLeft size={14} aria-hidden="true" />
                  Thu: {showBalance ? formatVnd(summary.incomeCurrent) : '•••••• ₫'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ArrowUpRight size={14} aria-hidden="true" />
                  Chi: {showBalance ? formatVnd(summary.expenseCurrent) : '•••••• ₫'}
                </span>
                <span className="card-security-badge inline-flex items-center gap-1.5">
                  {summary.recent.length} giao dịch
                </span>
              </div>
            </div>

            <div className="card-action-bar relative z-10 pt-4 mt-4 border-t border-white/15 flex flex-wrap items-center gap-2.5">
              <TransactionLink
                to="/transactions?action=new"
                className="card-action-btn secondary bg-white/15 hover:bg-white/25 text-white border border-white/25 px-4 py-2.5 rounded-xl font-semibold text-xs sm:text-sm active:scale-95 transition-all inline-flex items-center justify-center gap-2 backdrop-blur-md"
              >
                <CirclePlus size={16} />
                <span>Ghi thu / chi</span>
              </TransactionLink>
              <Link to="/reports" className="card-action-btn ghost ml-auto text-white/90 hover:text-white hover:bg-white/10 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1 active:scale-95 transition-all">
                <span>Xem báo cáo</span>
                <ChevronRight size={15} />
              </Link>
            </div>
          </section>

          {/* Bank Inbox Notification Widget if any pending */}
          <BankInbox
            items={data.inbound}
            categories={data.categories}
            onRefresh={refresh}
          />

          {/* Quick Action Navigation Bar */}
          <section className="quick-actions-bar grid grid-cols-3 sm:grid-cols-6 gap-2.5 sm:gap-3" aria-label="Thao tác nhanh">
            <TransactionLink to="/transactions?action=new" className="quick-action-item bg-surface hover:bg-accent-soft/30 border border-border/80 hover:border-accent/40 rounded-2xl p-3 flex flex-col items-center justify-center text-center gap-2 shadow-2xs hover:shadow-sm active:scale-95 transition-all group">
              <div className="quick-action-circle income w-11 h-11 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center transition-transform group-hover:scale-110">
                <CirclePlus size={20} />
              </div>
              <span className="text-xs font-semibold text-text group-hover:text-accent transition-colors">Thu / Chi</span>
            </TransactionLink>
            <Link to="/bill-checkin" className="quick-action-item bg-surface border border-border/80 rounded-2xl p-3 flex flex-col items-center justify-center gap-2">
              <span className="quick-action-circle w-11 h-11 rounded-xl bg-accent-soft text-accent flex items-center justify-center"><Zap size={20} /></span>
              <span className="text-xs font-semibold text-text">Ghi nhanh</span>
            </Link>
            <Link to="/receipts" className="quick-action-item bg-surface hover:bg-accent-soft/30 border border-border/80 hover:border-accent/40 rounded-2xl p-3 flex flex-col items-center justify-center text-center gap-2 shadow-2xs hover:shadow-sm active:scale-95 transition-all group">
              <div className="quick-action-circle receipt w-11 h-11 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center transition-transform group-hover:scale-110">
                <ScanLine size={20} />
              </div>
              <span className="text-xs font-semibold text-text group-hover:text-accent transition-colors">Quét bill OCR</span>
            </Link>
            <Link to="/sharing" className="quick-action-item bg-surface hover:bg-accent-soft/30 border border-border/80 hover:border-accent/40 rounded-2xl p-3 flex flex-col items-center justify-center text-center gap-2 shadow-2xs hover:shadow-sm active:scale-95 transition-all group">
              <div className="quick-action-circle sharing w-11 h-11 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center transition-transform group-hover:scale-110">
                <HandCoins size={20} />
              </div>
              <span className="text-xs font-semibold text-text group-hover:text-accent transition-colors">Chia tiền</span>
            </Link>
            <Link to="/loans" className="quick-action-item bg-surface hover:bg-accent-soft/30 border border-border/80 hover:border-accent/40 rounded-2xl p-3 flex flex-col items-center justify-center text-center gap-2 shadow-2xs hover:shadow-sm active:scale-95 transition-all group">
              <div className="quick-action-circle sharing w-11 h-11 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center transition-transform group-hover:scale-110">
                <Landmark size={20} aria-hidden="true" />
              </div>
              <span className="text-xs font-semibold text-text group-hover:text-accent transition-colors">Vay &amp; Trả nợ</span>
            </Link>
            <Link to="/planned-expenses" className="quick-action-item bg-surface hover:bg-accent-soft/30 border border-border/80 hover:border-accent/40 rounded-2xl p-3 flex flex-col items-center justify-center text-center gap-2 shadow-2xs hover:shadow-sm active:scale-95 transition-all group">
              <div className="quick-action-circle transfer w-11 h-11 rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center transition-transform group-hover:scale-110">
                <CalendarClock size={20} />
              </div>
              <span className="text-xs font-semibold text-text group-hover:text-accent transition-colors">Dự kiến</span>
            </Link>
          </section>

          {/* Month Flow Metrics */}
          <div
            className="metric-grid grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
            aria-label={`Thu chi ${currentMonthLabel}`}
          >
            <Surface as="article" className="metric-card p-4 sm:p-5 flex flex-col justify-between">
              <div className="metric-label flex items-center gap-2 text-xs font-medium text-muted">
                <span className="metric-icon income-icon w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <ArrowDownLeft size={16} />
                </span>
                <span>Thu nhập tháng</span>
              </div>
              <strong className="text-lg sm:text-xl md:text-2xl font-bold tracking-tight text-income tabular-nums mt-3 break-words">
                {loading
                  ? '—'
                  : showBalance
                    ? formatVnd(summary.incomeCurrent)
                    : '•••••••• ₫'}
              </strong>
              <small className="text-[11px] text-muted/80 mt-1 truncate">{summary.incomeCount} giao dịch</small>
            </Surface>

            <Surface as="article" className="metric-card p-4 sm:p-5 flex flex-col justify-between">
              <div className="metric-label flex items-center gap-2 text-xs font-medium text-muted">
                <span className="metric-icon wallet-mini w-7 h-7 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center">
                  <CalendarClock size={16} />
                </span>
                <span>Dự kiến tháng</span>
              </div>
              <strong className="text-lg sm:text-xl md:text-2xl font-bold tracking-tight text-text tabular-nums mt-3 break-words">
                {loading ? '—' : showBalance ? formatVnd(upcomingPlannedTotal) : '•••••••• ₫'}
              </strong>
              <small className="text-[11px] text-accent font-medium mt-1 truncate hover:underline">
                <Link to="/planned-expenses">{upcomingPlanned.length} khoản dự kiến</Link>
              </small>
            </Surface>

            <Surface as="article" className="metric-card p-4 sm:p-5 flex flex-col justify-between">
              <div className="metric-label flex items-center gap-2 text-xs font-medium text-muted">
                <span className="metric-icon expense-icon w-7 h-7 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                  <ArrowUpRight size={16} />
                </span>
                <span>Chi tiêu tháng</span>
              </div>
              <strong className="text-lg sm:text-xl md:text-2xl font-bold tracking-tight text-expense tabular-nums mt-3 break-words">
                {loading
                  ? '—'
                  : showBalance
                    ? formatVnd(summary.expenseCurrent)
                    : '•••••••• ₫'}
              </strong>
              <small className="text-[11px] text-muted/80 mt-1 truncate">{summary.expenseCount} giao dịch</small>
            </Surface>

            <Surface as="article" className="metric-card p-4 sm:p-5 flex flex-col justify-between">
              <div className="metric-label flex items-center gap-2 text-xs font-medium text-muted">
                <span className="metric-icon wallet-mini w-7 h-7 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <HandCoins size={16} />
                </span>
                <span>Dòng tiền ròng</span>
              </div>
              <strong
                className={`text-lg sm:text-xl md:text-2xl font-bold tracking-tight tabular-nums mt-3 break-words ${
                  summary.incomeCurrent >= summary.expenseCurrent
                    ? 'text-income'
                    : 'text-expense'
                }`}
              >
                {loading
                  ? '—'
                  : showBalance
                    ? (summary.incomeCurrent >= summary.expenseCurrent
                        ? '+'
                        : '') +
                      formatVnd(summary.incomeCurrent - summary.expenseCurrent)
                    : '•••••••• ₫'}
              </strong>
              <small className="text-[11px] text-muted/80 mt-1 truncate">Thu nhập trừ chi tiêu</small>
            </Surface>
          </div>

          <div className="dashboard-panels grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
            <article className="dashboard-panel daily-chart lg:col-span-7 bg-surface border border-border/80 rounded-2xl p-5 sm:p-6">
              <h2 className="text-base sm:text-lg font-bold">Chi tiêu theo ngày</h2>
              <p className="text-xs text-muted">{currentMonthLabel} · {summary.expenseCount} khoản chi</p>
              {summary.peak === 0n ? <p className="text-sm text-muted py-10">Chưa có khoản chi.</p> :
                <div className="daily-bars" tabIndex={0} role="region" aria-label="Chi tiêu theo ngày, cuộn ngang để xem thêm">
                  {summary.days.filter(day => day.expense > 0n).map(day =>
                    <div key={day.date} className="daily-bar">
                      <b>{showBalance ? formatVnd(day.expense) : '•••• ₫'}</b>
                      <div><i style={{ height: showBalance ? String(Number(day.expense * 1000n / summary.peak) / 10) + '%' : '40%' }} /></div>
                      <span>{formatDate(day.date).slice(0,5)}</span>
                    </div>
                  )}
                </div>}
            </article>

            {/* Category Breakdown */}
            <article className="dashboard-panel category-panel lg:col-span-5 bg-surface border border-border/80 rounded-2xl p-5 sm:p-6 shadow-xs flex flex-col justify-between">
              <header className="panel-heading flex items-start justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-text tracking-tight">Chi tiêu theo danh mục</h2>
                  <p className="text-xs text-muted mt-0.5">{currentMonthLabel}</p>
                </div>
                <Link to="/categories" className="panel-link inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline">
                  Danh mục <ChevronRight size={15} />
                </Link>
              </header>

              {loading ? (
                <div className="chart-loading py-12 text-center text-xs text-muted animate-pulse">Đang tổng hợp dữ liệu…</div>
              ) : summary.topCategories.length === 0 ? (
                <div className="chart-empty py-12 text-center text-xs text-muted">
                  Chưa có khoản chi nào trong tháng này.
                </div>
              ) : (
                <ul className="category-summary space-y-3.5 my-auto">
                  {summary.topCategories.map(([name, amount]) => {
                    const percentage = summary.expenseCurrent > 0n ? Number((amount * 100n) / summary.expenseCurrent) : 0
                    return (
                      <li key={name} className="space-y-1.5">
                        <div className="category-row flex items-center justify-between text-xs sm:text-sm">
                          <span className="font-medium text-text truncate pr-2">{name}</span>
                          <strong className="font-semibold text-text tabular-nums shrink-0">
                            {showBalance ? String(percentage) + '% · ' + formatVnd(amount) : '•••••• ₫'}
                          </strong>
                        </div>
                        <div className="category-track w-full h-2 rounded-full bg-border/40 overflow-hidden">
                          <span
                            className="block h-full rounded-full bg-gradient-to-r from-brand-sage to-accent transition-all duration-300"
                            style={{ width: `${percentage}%` }}
                          />
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </article>

            {/* Recent Activity List */}
            <article className="dashboard-panel activity-panel lg:col-span-12 bg-surface border border-border/80 rounded-2xl p-5 sm:p-6 shadow-xs">
              <header className="panel-heading flex items-start justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-text tracking-tight">Giao dịch gần đây</h2>
                  <p className="text-xs text-muted mt-0.5">Các khoản ghi nhận mới nhất</p>
                </div>
                <Link to={`/transactions?month=${selectedMonth}`} className="panel-link inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline">
                  Tất cả giao dịch <ChevronRight size={15} />
                </Link>
              </header>

              {loading ? (
                <div className="chart-loading py-10 text-center text-xs text-muted animate-pulse">Đang tải giao dịch…</div>
              ) : summary.recent.length === 0 ? (
                <div className="activity-empty py-12 flex flex-col items-center justify-center text-center gap-3">
                  <span className="empty-icon w-12 h-12 rounded-2xl bg-accent-soft/40 text-accent flex items-center justify-center">
                    <CirclePlus size={24} />
                  </span>
                  <div>
                    <strong className="text-sm font-bold text-text">Chưa có giao dịch</strong>
                    <p className="text-xs text-muted mt-1">Ghi khoản thu hoặc chi đầu tiên để bắt đầu theo dõi.</p>
                  </div>
                  <TransactionLink
                    to="/transactions?action=new"
                    className="text-button text-accent font-semibold text-xs inline-flex items-center gap-1.5 hover:underline mt-1"
                    aria-label="Thêm giao dịch"
                    title="Thêm giao dịch"
                  >
                    <CirclePlus size={16} aria-hidden="true" />
                    <span>Thêm giao dịch</span>
                  </TransactionLink>
                </div>
              ) : (
                <ul className="activity-list divide-y divide-border/60">
                  {summary.recent
                    .slice(0, 6)
                    .map((transaction) => {
                      const isIncome = isIncomeKind(transaction.kind, transaction.include_in_income)
                      const categoryName = transaction.kind === 'loan_principal_payment' ? 'Trả nợ' :
                        transaction.kind === 'borrowed_funds' ? 'Vay' :
                        data.categories.find(
                          (category) => category.id === transaction.category_id,
                        )?.name ??
                        (isIncome
                          ? 'Thu nhập'
                          : 'Khác')
                      return (
                        <li
                          key={transaction.id}
                          className="activity-item-interactive py-3 sm:py-3.5 flex items-center justify-between gap-3 hover:bg-accent-soft/20 px-2 rounded-xl transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`activity-icon w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 ${
                                isIncome
                                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                  : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {isIncome ? (
                                <ArrowDownLeft size={18} />
                              ) : (
                                <ArrowUpRight size={18} />
                              )}
                            </span>
                            <div className="activity-info flex flex-col min-w-0">
                              <strong className="text-xs sm:text-sm font-semibold text-text truncate">
                                {transaction.note.trim() || categoryName}
                              </strong>
                              <small className="text-[11px] text-muted truncate mt-0.5">
                                {formatDate(transaction.accounting_date)} · {categoryName}
                              </small>
                            </div>
                          </div>
                          <b
                            className={`text-xs sm:text-sm font-bold tabular-nums shrink-0 ${
                              isIncome ? 'text-income' : 'text-expense'
                            }`}
                          >
                            {isIncome ? '+' : '−'}
                            {showBalance
                              ? formatVnd(transaction.amount_bigint)
                              : '•••••• ₫'}
                          </b>
                        </li>
                      )
                    })}
                </ul>
              )}
            </article>
          </div>
        </>}
    </section>
  )
}
