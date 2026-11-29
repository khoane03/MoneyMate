import { TransactionLink } from '../../shared/ui/TransactionLink'
import { Button as CommonButton } from '../../shared/ui/Controls'
import { useCallback, useEffect, useMemo, useState } from 'react'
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
  ShieldCheck,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../../shared/lib/supabase'
import { formatVnd } from '../../shared/lib/money'
import { formatDate } from '../../shared/lib/dateFormat'
import { fetchAllPages } from '../../shared/lib/pagination'
import { Surface } from '../../shared/ui/Surface'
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
type Month = { key: string; label: string; income: bigint; expense: bigint }
type DashboardData = {
  transactions: Transaction[]
  categories: Category[]
  planned: { id: string; amount_bigint: string; expected_date: string; status: string }[]
  inbound: InboundBankTransaction[]
}

const currencyKinds = new Set(['income', 'expense', 'loan_principal_payment'])
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
    new Date(),
  )

function recentMonths(): Month[] {
  const now = new Date(`${today()}T12:00:00+07:00`)
  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1)
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
    return {
      key,
      label: new Intl.DateTimeFormat('vi-VN', { month: 'short' }).format(date),
      income: 0n,
      expense: 0n,
    }
  })
}

export function DashboardPage() {
  const [data, setData] = useState<DashboardData>({
    transactions: [],
    categories: [],
    planned: [],
    inbound: [],
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedMonth, setSelectedMonth] = useState<string>(() => today().slice(0, 7))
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
    const sixMonthsAgo = recentMonths()[0]?.key ?? today().slice(0, 7)
    const earliestMonth = selectedMonth < sixMonthsAgo ? selectedMonth : sixMonthsAgo
    const readTransactions = async () => {
      const all: Transaction[] = []
      for (let from = 0; ; from += 1000) {
        const page = await client
          .from('transactions')
          .select(
            'id,kind,amount_bigint,accounting_date,occurred_at,created_at,note,category_id,include_in_income',
          )
          .gte('accounting_date', `${earliestMonth}-01`)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, from + 999)
        if (page.error) return { data: null, error: page.error }
        const rows = (page.data ?? []) as Transaction[]
        all.push(...rows)
        if (rows.length < 1000) return { data: all, error: null }
      }
    }
    const [transactions, categories, planned, inbound] = await Promise.all([
      readTransactions(),
      fetchAllPages((from, to) => client.from('categories').select('id,name,kind')
        .order('kind').order('name').order('id').range(from, to)),
      client.from('planned_expenses').select('id,amount_bigint,expected_date,status').eq('status', 'planned').gte('expected_date', today()).order('expected_date').limit(50),
      fetchAllPages((from, to) => client.from('inbound_bank_transactions')
        .select('id,bank_code,account_number_hint,raw_message,amount_bigint,kind,description,occurred_at,status,suggested_wallet_id,suggested_category_id,matched_transaction_id,created_at')
        .eq('status', 'pending')
        .order('occurred_at', { ascending: false }).range(from, to))
    ])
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
    const months = recentMonths()
    const monthMap = new Map(months.map((month) => [month.key, month]))
    const activeMonthKey = selectedMonth || today().slice(0, 7)
    let income = 0n
    let expense = 0n
    let incomeCurrent = 0n
    let expenseCurrent = 0n
    const categories = new Map<string, bigint>()
    for (const transaction of data.transactions) {
      const amount = BigInt(transaction.amount_bigint)
      if (isIncomeKind(transaction.kind, transaction.include_in_income)) {
        income += amount
        const month = monthMap.get(transaction.accounting_date.slice(0, 7))
        if (month) month.income += amount
        if (transaction.accounting_date.startsWith(activeMonthKey))
          incomeCurrent += amount
      } else if (isSpendingKind(transaction.kind)) {
        expense += amount
        const month = monthMap.get(transaction.accounting_date.slice(0, 7))
        if (month) month.expense += amount
        if (transaction.accounting_date.startsWith(activeMonthKey)) {
          expenseCurrent += amount
          const categoryName = transaction.kind === 'loan_principal_payment' ? 'Trả nợ' :
            data.categories.find(
              (category) => category.id === transaction.category_id,
            )?.name ?? 'Chưa phân loại'
          categories.set(
            categoryName,
            (categories.get(categoryName) ?? 0n) + amount,
          )
        }
      }
    }
    const maxFlow =
      months.reduce(
        (max, month) => (month.income > max ? month.income : max),
        0n,
      ) >
      months.reduce(
        (max, month) => (month.expense > max ? month.expense : max),
        0n,
      )
        ? months.reduce(
            (max, month) => (month.income > max ? month.income : max),
            0n,
          )
        : months.reduce(
            (max, month) => (month.expense > max ? month.expense : max),
            0n,
          )
    const topCategories = [...categories]
      .sort((a, b) =>
        a[1] > b[1] ? -1 : a[1] < b[1] ? 1 : a[0].localeCompare(b[0], 'vi'),
      )
      .slice(0, 4)
    return {
      months,
      currentMonthKey: activeMonthKey,
      income,
      expense,
      incomeCurrent,
      expenseCurrent,
      topCategories,
      maxFlow,
    }
  }, [data, selectedMonth])

  const todayMonthKey = today().slice(0, 7)
  const isCurrentMonthSelected = selectedMonth === todayMonthKey
  const currentMonthLabel = new Intl.DateTimeFormat('vi-VN', {
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${selectedMonth}-01T12:00:00+07:00`))
  const monthNet = summary.incomeCurrent - summary.expenseCurrent
  const hasFinancialData =
    data.transactions.length > 0 || data.planned.length > 0
  const upcomingPlanned = data.planned.filter(item => {
    const difference = (new Date(`${item.expected_date}T12:00:00+07:00`).getTime() - new Date(`${today()}T12:00:00+07:00`).getTime()) / 86_400_000
    return difference >= 0 && difference <= 30
  })
  const upcomingPlannedTotal = upcomingPlanned.reduce((sum, item) => sum + BigInt(item.amount_bigint), 0n)

  return (
    <section className="dashboard w-full max-w-6xl mx-auto space-y-6" aria-labelledby="dashboard-title">
      <LoadingModal message="Đang tổng hợp dữ liệu tài chính…" show={loading} />
      <header className="dashboard-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-border/50">
        <div>
          <p className="eyebrow text-[11px] font-bold tracking-wider text-muted uppercase">TÀI CHÍNH CỦA BẠN</p>
          <h1 id="dashboard-title" className="text-2xl sm:text-3xl font-extrabold tracking-tight text-text">Tổng quan</h1>
          <p className="subheading text-xs sm:text-sm text-muted mt-0.5">
            Dòng tiền cá nhân, chuẩn kế toán VND và cập nhật trực tiếp từ sổ giao dịch.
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

      {!hasFinancialData && !loading && !error ? (
        <div className="dashboard-welcome p-8 sm:p-12 rounded-3xl bg-surface border border-border/80 text-center flex flex-col items-center justify-center max-w-lg mx-auto shadow-sm">
          <div className="welcome-mark w-16 h-16 rounded-2xl bg-gradient-to-br from-brand-sage to-accent text-white flex items-center justify-center mb-4 shadow-md ring-4 ring-white/20">
            <CirclePlus size={32} />
          </div>
          <p className="eyebrow text-xs font-bold tracking-wider uppercase text-muted mb-1">BẮT ĐẦU TỪ ĐÂY</p>
          <h2 className="text-xl sm:text-2xl font-bold text-text mb-2">Ghi chép thu chi đầu tiên</h2>
          <p className="text-sm text-muted mb-6 leading-relaxed">
            Ghi lại khoản thu nhập hoặc chi tiêu đầu tiên để bắt đầu theo dõi dòng tiền, ngân sách và công nợ của bạn.
          </p>
          <TransactionLink
            className="primary-button !min-h-[44px] px-5 text-sm font-bold flex items-center gap-2 shadow-md active:scale-95 transition-all text-white"
            to="/transactions?action=new"
            aria-label="Ghi giao dịch đầu tiên"
            title="Ghi giao dịch đầu tiên"
          >
            <CirclePlus size={18} aria-hidden="true" />
            <span>Ghi giao dịch ngay</span>
          </TransactionLink>
        </div>
      ) : (
        <>
          {/* Monthly Cashflow Overview Hero Card */}
          <section
            className="balance-overview-card relative overflow-hidden rounded-3xl p-5 sm:p-7 bg-gradient-to-br from-brand-sage via-[#0f766e] to-accent text-white shadow-xl shadow-accent/15 border border-white/20"
            aria-label="Tổng quan dòng tiền tháng này"
          >
            <div className="card-top-row relative z-10 flex flex-wrap items-center justify-between gap-2.5 mb-4">
              <div className="card-brand-tag flex items-center gap-2">
                <span className="card-chip w-6 h-4.5 rounded bg-gradient-to-br from-amber-200 to-amber-500 shadow-xs" aria-hidden="true" />
                <span className="card-brand-label text-[10px] tracking-widest font-bold uppercase text-white/90">DÒNG TIỀN {currentMonthLabel}</span>
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold backdrop-blur-md transition-all cursor-pointer">
                  <CalendarClock size={13} aria-hidden="true" />
                  <input
                    type="month"
                    value={selectedMonth}
                    max={todayMonthKey}
                    aria-label="Chọn tháng xem dòng tiền"
                    onChange={event => {
                      if (event.target.value) setSelectedMonth(event.target.value)
                    }}
                    className="bg-transparent text-white text-xs font-semibold focus:outline-none cursor-pointer [color-scheme:dark]"
                  />
                </label>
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
                  <ShieldCheck size={14} aria-hidden="true" />
                  Bảo mật cấp RLS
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
          <section className="quick-actions-bar grid grid-cols-3 sm:grid-cols-5 gap-2.5 sm:gap-3" aria-label="Thao tác nhanh">
            <TransactionLink to="/transactions?action=new" className="quick-action-item bg-surface hover:bg-accent-soft/30 border border-border/80 hover:border-accent/40 rounded-2xl p-3 flex flex-col items-center justify-center text-center gap-2 shadow-2xs hover:shadow-sm active:scale-95 transition-all group">
              <div className="quick-action-circle income w-11 h-11 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center transition-transform group-hover:scale-110">
                <CirclePlus size={20} />
              </div>
              <span className="text-xs font-semibold text-text group-hover:text-accent transition-colors">Thu / Chi</span>
            </TransactionLink>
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
              <small className="text-[11px] text-muted/80 mt-1 truncate">{currentMonthLabel}</small>
            </Surface>

            <Surface as="article" className="metric-card p-4 sm:p-5 flex flex-col justify-between">
              <div className="metric-label flex items-center gap-2 text-xs font-medium text-muted">
                <span className="metric-icon wallet-mini w-7 h-7 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center">
                  <CalendarClock size={16} />
                </span>
                <span>Dự kiến 30 ngày</span>
              </div>
              <strong className="text-lg sm:text-xl md:text-2xl font-bold tracking-tight text-text tabular-nums mt-3 break-words">
                {loading ? '—' : showBalance ? formatVnd(upcomingPlannedTotal) : '•••••••• ₫'}
              </strong>
              <small className="text-[11px] text-accent font-medium mt-1 truncate hover:underline">
                <Link to="/planned-expenses">{upcomingPlanned.length} khoản sắp tới</Link>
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
              <small className="text-[11px] text-muted/80 mt-1 truncate">{currentMonthLabel}</small>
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
            {/* Cashflow Bar Chart */}
            <article className="dashboard-panel cashflow-panel lg:col-span-7 bg-surface border border-border/80 rounded-2xl p-5 sm:p-6 shadow-xs flex flex-col justify-between">
              <header className="panel-heading flex items-start justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-text tracking-tight">Dòng tiền sáu tháng</h2>
                  <p className="text-xs text-muted mt-0.5">So sánh thu và chi thực tế</p>
                </div>
                <Link to="/reports" className="panel-link inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline">
                  Báo cáo chi tiết <ChevronRight size={15} />
                </Link>
              </header>

              {loading ? (
                <div className="chart-loading py-12 text-center text-xs text-muted animate-pulse" aria-live="polite">
                  Đang tổng hợp dữ liệu…
                </div>
              ) : summary.months.every(
                  (month) => month.income === 0n && month.expense === 0n,
                ) ? (
                <div className="chart-empty py-12 text-center text-xs text-muted">
                  Chưa có giao dịch thu hoặc chi trong sáu tháng này.
                </div>
              ) : (
                <div
                  className="flow-chart h-44 flex items-end justify-between gap-2 sm:gap-4 px-2 pt-4 pb-1 border-b border-border/70"
                  role="img"
                  aria-label="Biểu đồ cột dòng tiền trong sáu tháng. Cột xanh là thu nhập, cột đỏ là chi tiêu."
                >
                  {summary.months.map((month) => {
                    const incomeHeight =
                      summary.maxFlow > 0n
                        ? Math.max(
                            Number((month.income * 100n) / summary.maxFlow),
                            month.income > 0n ? 4 : 0,
                          )
                        : 0
                    const expenseHeight =
                      summary.maxFlow > 0n
                        ? Math.max(
                            Number((month.expense * 100n) / summary.maxFlow),
                            month.expense > 0n ? 4 : 0,
                          )
                        : 0
                    const isCurrent = month.key === summary.currentMonthKey
                    return (
                      <div
                        className={`flow-month flex-1 flex flex-col items-center justify-end h-full gap-2 ${isCurrent ? 'font-bold' : ''}`}
                        key={month.key}
                        aria-label={`${month.label}: thu ${formatVnd(month.income)}, chi ${formatVnd(month.expense)}`}
                      >
                        <div className="flow-bars w-full flex items-end justify-center gap-1 h-32">
                          <span
                            className="flow-bar income-bar w-2.5 sm:w-4 rounded-t bg-accent-cyan transition-all duration-300"
                            style={{ height: `${incomeHeight}%` }}
                            title={`Thu ${formatVnd(month.income)}`}
                          />
                          <span
                            className="flow-bar expense-bar w-2.5 sm:w-4 rounded-t bg-accent transition-all duration-300"
                            style={{ height: `${expenseHeight}%` }}
                            title={`Chi ${formatVnd(month.expense)}`}
                          />
                        </div>
                        <span className={`flow-month-label text-[11px] truncate ${isCurrent ? 'text-accent font-bold' : 'text-muted'}`}>
                          {month.label}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}

              <div className="chart-legend flex items-center justify-center gap-6 mt-4 pt-3 border-t border-border/50 text-xs text-muted">
                <span className="flex items-center gap-2">
                  <i className="legend-dot income-dot w-2.5 h-2.5 rounded-full bg-accent-cyan" />
                  Thu nhập: {showBalance ? formatVnd(summary.income) : '•••••••• ₫'}
                </span>
                <span className="flex items-center gap-2">
                  <i className="legend-dot expense-dot w-2.5 h-2.5 rounded-full bg-accent" />
                  Chi tiêu: {showBalance ? formatVnd(summary.expense) : '•••••••• ₫'}
                </span>
              </div>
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
                    const percentage = Number((amount * 100n) / (summary.topCategories[0]?.[1] ?? amount))
                    return (
                      <li key={name} className="space-y-1.5">
                        <div className="category-row flex items-center justify-between text-xs sm:text-sm">
                          <span className="font-medium text-text truncate pr-2">{name}</span>
                          <strong className="font-semibold text-text tabular-nums shrink-0">
                            {showBalance ? formatVnd(amount) : '•••••• ₫'}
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
                <Link to="/transactions" className="panel-link inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline">
                  Tất cả giao dịch <ChevronRight size={15} />
                </Link>
              </header>

              {loading ? (
                <div className="chart-loading py-10 text-center text-xs text-muted animate-pulse">Đang tải giao dịch…</div>
              ) : data.transactions.filter((transaction) =>
                  currencyKinds.has(transaction.kind),
                ).length === 0 ? (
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
                  {data.transactions
                    .filter((transaction) =>
                      currencyKinds.has(transaction.kind) || isIncomeKind(transaction.kind, transaction.include_in_income),
                    )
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
                          : 'Chưa phân loại')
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
        </>
      )}
    </section>
  )
}
