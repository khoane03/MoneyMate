import './planning.css'
import { monthlyAllocation } from './monthlyAllocation'
import { fetchCashflow } from '../../shared/lib/cashflow'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CalendarClock, ChartPie, Wallet, Tag, ChevronDown, ChevronUp, CirclePlus, Gauge, LoaderCircle, RefreshCw, Target } from 'lucide-react'
import { supabase } from '../../shared/lib/supabase'
import { formatVnd, normalizeVndInput, parseVnd } from '../../shared/lib/money'
import { formatDate } from '../../shared/lib/dateFormat'
import { getBudgetMetrics } from '../../shared/lib/budgets'
import { fetchAllPages } from '../../shared/lib/pagination'
import { LoadingModal } from '../../shared/ui/LoadingModal'
import { Button, Dropdown, IconButton, Input } from '../../shared/ui/Controls'
import { isSpendingKind } from '../../shared/lib/spending'
import { AmountInWords } from '../../shared/ui/AmountInWords'
import { plannedTotal, plannedTotalByCategory, type PlannedExpense } from '../../shared/lib/plannedExpenses'

type Budget = { id: string; category_id: string | null; period_start: string; limit_bigint: string }
type Category = { id: string; name: string; kind: 'income' | 'expense' }
type Transaction = { id: string; category_id: string | null; kind: string; amount_bigint: string; accounting_date: string; note: string }
const currentMonthKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()).slice(0, 7)

function nextMonthStart(monthKey: string): string {
  const year = Number(monthKey.slice(0, 4))
  const month = Number(monthKey.slice(5, 7))
  return month === 12
    ? `${year + 1}-01-01`
    : `${year}-${String(month + 1).padStart(2, '0')}-01`
}

export function BudgetsPage() {
  const [userId, setUserId] = useState('')
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey)
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [plannedExpenses, setPlannedExpenses] = useState<PlannedExpense[]>([])
  const [categoryId, setCategoryId] = useState('')
  const [limit, setLimit] = useState('')
  const [expandedBudgetIds, setExpandedBudgetIds] = useState<Record<string, boolean>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const periodStart = `${selectedMonth}-01`
  const periodNextStart = nextMonthStart(selectedMonth)

  const generation = useRef(0)
  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return }
    const request = ++generation.current
    const client = supabase
    setLoading(true); setError('')
    const [cashflow, { data: userData, error: authError }, budgetResult, categoryResult, plannedResult] = await Promise.all([
      fetchCashflow(periodStart, new Date(Date.parse(periodNextStart) - 86400000).toISOString().slice(0, 10)),
      client.auth.getUser(),
      fetchAllPages((from, to) => client.from('budgets').select('id,category_id,period_start,limit_bigint::text')
        .eq('period_start', periodStart).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAllPages((from, to) => client.from('categories').select('id,name,kind').eq('kind', 'expense')
        .order('name').order('id').range(from, to)),
      fetchAllPages((from, to) => client.from('planned_expenses').select('id,amount_bigint::text,expected_date,category_id,wallet_id,note,reminder_days,status,converted_transaction_id,version,created_at,updated_at')
        .eq('status', 'planned').gte('expected_date', periodStart).lt('expected_date', periodNextStart).order('expected_date').order('id').range(from, to)),
    ])
    if (request !== generation.current) return
    const transactionRows = (cashflow.data ?? []).filter(row => isSpendingKind(row.kind))
    if (authError || budgetResult.error || categoryResult.error || plannedResult.error || cashflow.error) {
      setBudgets([]); setTransactions([]); setPlannedExpenses([])
      setError('Không tải được ngân sách tháng này. Hãy kiểm tra kết nối và thử lại.')
    } else {
      setUserId(userData.user?.id ?? '')
      setBudgets((budgetResult.data ?? []) as Budget[])
      setCategories((categoryResult.data ?? []) as Category[])
      setTransactions(transactionRows)
      setPlannedExpenses((plannedResult.data ?? []) as PlannedExpense[])
    }
    setLoading(false)
  }, [periodStart, periodNextStart])

  useEffect(() => {
    const update = () => { void refresh() }
    window.addEventListener('moneymate:financial-change', update)
    return () => window.removeEventListener('moneymate:financial-change', update)
  }, [refresh])

  useEffect(() => { void refresh() }, [refresh])

  const { spentByCategory, spentTotal, combinedMonthLimit, principal } = monthlyAllocation(budgets, transactions)
  const forecastTotal = plannedTotal(plannedExpenses)
  const forecastByCategory = plannedTotalByCategory(plannedExpenses)

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setSuccess('')
    if (!userId || !supabase) { setError('Bạn cần đăng nhập để lưu ngân sách.'); return }
    try { if (parseVnd(limit) <= 0n) throw new Error() } catch { setError('Hạn mức phải là số đồng nguyên dương hợp lệ.'); return }
    setBusy(true)
    const { error: saveError } = await supabase.from('budgets').upsert({ owner_id: userId, category_id: categoryId || null, period_start: periodStart, limit_bigint: limit }, { onConflict: 'owner_id,period_start,category_id' })
    if (saveError) setError(saveError.code === '42501' ? 'Không có quyền lưu ngân sách cho danh mục này.' : 'Không lưu được hạn mức. Hãy kiểm tra giá trị hoặc thử lại.')
    else { setCategoryId(''); setLimit(''); setSuccess(`Đã lưu hạn mức cho ${new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric' }).format(new Date(`${periodStart}T12:00:00+07:00`))}.`); await refresh() }
    setBusy(false)
  }

  const monthLabel = new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric' }).format(new Date(`${periodStart}T12:00:00+07:00`))
  const budgetCards = budgets.map(budget => {
    const category = categories.find(item => item.id === budget.category_id)
    const spent = spentByCategory.get(budget.category_id ?? '') ?? 0n
    const limitAmount = BigInt(budget.limit_bigint)
    const planned = forecastByCategory.get(budget.category_id ?? '') ?? 0n
    const projected = spent + planned
    const items = transactions.filter(t => t.kind === 'expense' && t.category_id === budget.category_id)
    return { ...budget, label: category?.name ?? 'Khác', spent, planned, projected, limitAmount, items, ...getBudgetMetrics(projected, limitAmount) }
  })

  const selectedBudget = budgetCards.find(budget => (budget.category_id ?? '') === categoryId)
  const covered = new Set(budgetCards.map(budget => budget.category_id ?? ''))
  const unallocated = [...new Set([...spentByCategory.keys(), ...forecastByCategory.keys()])].filter(key => !covered.has(key))
  const combinedMonthMetrics = combinedMonthLimit > 0n ? getBudgetMetrics(spentTotal + forecastTotal, combinedMonthLimit) : null

  return (
    <section className="mm-planning space-y-5 max-w-5xl mx-auto pb-12" aria-labelledby="budgets-title">
      <LoadingModal message="Đang tổng hợp ngân sách tháng…" show={loading} />

      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-border/40">
        <div>
          <p className="text-[11px] font-bold tracking-widest uppercase text-accent">KẾ HOẠCH CHI TIÊU</p>
          <h1 id="budgets-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight mt-0.5">
            Ngân sách
          </h1>
          <p className="text-sm text-muted mt-1">
            Theo dõi chi tiêu so với hạn mức trong {monthLabel}.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-surface border border-border text-text font-semibold text-xs shadow-xs">
            <Target size={15} className="text-accent shrink-0" />
            <input
              type="month"
              value={selectedMonth}
              aria-label="Chọn tháng ngân sách"
              onChange={event => {
                if (event.target.value) setSelectedMonth(event.target.value)
              }}
              className="bg-transparent text-text text-xs font-semibold focus:outline-none cursor-pointer"
            />
          </label>
        </div>
      </header>

      {/* Alerts */}
      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="alert">
          <span>{error}</span>
          <Button variant="secondary" onClick={() => void refresh()}>Thử lại</Button>
        </div>
      )}
      {success && (
        <p className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 text-sm font-medium" role="status">
          {success}
        </p>
      )}

      {!loading && !error && <article className="mm-summary space-y-4">
        <div className="flex items-center gap-3">
          <Gauge className="text-accent-strong shrink-0" size={30} />
          <div>
            <h2 className="text-sm font-semibold text-muted">Ngân sách chung · {monthLabel}</h2>
            <strong className="text-2xl sm:text-3xl">{formatVnd(combinedMonthLimit)}</strong>
          </div>
        </div>
        {combinedMonthMetrics && <div className="h-2.5 rounded-full overflow-hidden bg-muted/15 relative">
          <div className="absolute h-full bg-accent/30" style={{width: Math.min(100, combinedMonthMetrics.percent) + '%'}} />
          <div className={`absolute h-full ${combinedMonthMetrics.overage ? 'bg-expense' : 'bg-accent'}`}
            style={{width: Math.min(100, getBudgetMetrics(spentTotal, combinedMonthLimit).percent) + '%'}} />
        </div>}
        <dl className="mm-figures">
          <div><dt><Wallet size={16}/>Đã chi</dt><dd>{formatVnd(spentTotal)}</dd></div>
          <div><dt><CalendarClock size={16}/>Dự kiến</dt><dd>{formatVnd(forecastTotal)}</dd></div>
          <div><dt><ChartPie size={16}/>Tổng dự phóng</dt><dd>{formatVnd(spentTotal + forecastTotal)}</dd></div>
          {combinedMonthMetrics && <div>
            <dt>{combinedMonthMetrics.overage ? 'Dự kiến vượt' : 'Dự kiến còn'}</dt>
            <dd className={combinedMonthMetrics.overage ? 'text-expense' : 'text-income'}>{formatVnd(combinedMonthMetrics.overage || combinedMonthMetrics.remaining)}</dd>
          </div>}
        </dl>
        {principal > 0n && <p className="text-xs text-muted">Đã chi bao gồm {formatVnd(principal)} trả nợ gốc.</p>}
      </article>}
      <details className="bg-surface-raised border border-border rounded-2xl">
      <summary><CirclePlus size={19}/>Đặt hạn mức</summary>
      <form onSubmit={save} className="p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-bold tracking-wider uppercase text-accent">{monthLabel.toUpperCase()}</span>
            <h2 className="text-lg font-bold text-text mt-0.5">Phân bổ theo danh mục</h2>
            <p className="text-xs text-muted mt-0.5">Ngân sách chung cộng tất cả hạn mức, kể cả mục Khác dành cho khoản chưa có danh mục.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 items-start">
          <div className="space-y-1.5">
            <label htmlFor="budget-month" className="text-xs font-semibold text-text/80">
              Tháng áp dụng
            </label>
            <Input
              id="budget-month"
              type="month"
              value={selectedMonth}
              onChange={event => {
                if (event.target.value) setSelectedMonth(event.target.value)
              }}
              required
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="budget-category" className="text-xs font-semibold text-text/80">
              Phạm vi ngân sách
            </label>
            <Dropdown id="budget-category" value={categoryId} onChange={event => setCategoryId(event.target.value)}>
              <option value="">Khác</option>
              {categories.map(category => (
                <option key={category.id} value={category.id}>{category.name}</option>
              ))}
            </Dropdown>
          </div>

          <div className="space-y-1.5 sm:col-span-2 lg:col-span-2">
            <label htmlFor="budget-limit" className="text-xs font-semibold text-text/80">
              Hạn mức (₫)
            </label>
            <Input
              id="budget-limit"
              inputMode="numeric"
              placeholder="Ví dụ: 5.000.000"
              value={limit}
              onChange={event => setLimit(normalizeVndInput(event.target.value))}
              required
            />
            {selectedBudget && <p className="text-xs text-muted">Hạn mức hiện tại {formatVnd(selectedBudget.limitAmount)}</p>}
            <AmountInWords id="budget-limit" value={limit} />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <Button type="submit" variant="primary" disabled={busy || loading} className="w-full sm:w-auto">
            {busy ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : <CirclePlus size={17} aria-hidden="true" />}
            <span>Lưu hạn mức</span>
          </Button>
        </div>
      </form>

      </details>

      {/* Month Limits Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 pt-2">
          <div>
            <span className="text-[11px] font-bold tracking-wider uppercase text-accent">TỔNG QUAN DANH MỤC</span>
            <h2 className="text-lg font-bold text-text">Hạn mức của tháng</h2>
            <p className="text-xs text-muted">Cập nhật theo các khoản chi đã ghi sổ.</p>
          </div>
          <IconButton onClick={() => void refresh()} label="Làm mới ngân sách" disabled={loading}>
            <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
          </IconButton>
        </div>

        {loading ? null : budgetCards.length === 0 ? (
          <div className="text-center py-12 px-4 rounded-2xl border border-dashed border-border/80 bg-surface/50 space-y-3">
            <div className="w-12 h-12 rounded-full bg-accent/10 text-accent flex items-center justify-center mx-auto">
              <Target size={24} />
            </div>
            <h3 className="text-base font-bold text-text">Chưa đặt ngân sách</h3>
            <p className="text-xs text-muted max-w-sm mx-auto">
              Thêm hạn mức đầu tiên để biết mình đã sử dụng bao nhiêu ngân sách tháng này.
            </p>
          </div>
        ) : (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {budgetCards.map(budget => {
              const stateColors = {
                over: {
                  border: 'border-rose-500/40 hover:border-rose-500/60',
                  badge: 'bg-rose-500/10 text-rose-500 border border-rose-500/20',
                  bar: 'bg-rose-500',
                  text: budget.overage ? 'Vượt hạn mức' : 'Đã đủ hạn mức',
                },
                near: {
                  border: 'border-amber-500/40 hover:border-amber-500/60',
                  badge: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20',
                  bar: 'bg-amber-500',
                  text: 'Sắp chạm hạn mức',
                },
                normal: {
                  border: 'border-border/80 hover:border-accent/40',
                  badge: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20',
                  bar: 'bg-emerald-500',
                  text: 'Trong hạn mức',
                },
              }[budget.state]

              return (
                <li
                  key={budget.id}
                  className={`p-5 rounded-2xl bg-surface border ${stateColors.border} shadow-xs transition-shadow duration-200 space-y-3`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <span className="text-sm font-bold text-text flex gap-2 items-center"><Tag size={16} className="text-accent-strong" />{budget.label}</span>
                      <div className="text-base font-bold text-text tabular-nums">
                        {formatVnd(budget.projected)}{' '}
                        <span className="text-xs font-normal text-muted">/ {formatVnd(budget.limitAmount)}</span>
                      </div>
                      <p className="text-xs text-muted">
                        Đã chi {formatVnd(budget.spent)} · Dự kiến {formatVnd(budget.planned)}
                      </p>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${stateColors.badge}`}>
                      {stateColors.text}
                    </span>
                  </div>

                  {/* Progress Bar */}
                  <div
                    className="h-2 w-full bg-muted/15 rounded-full overflow-hidden"
                    role="progressbar"
                    aria-label={`Dự phóng sử dụng ${budget.label}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.min(100, budget.percent)}
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${stateColors.bar}`}
                      style={{ width: `${Math.min(100, budget.percent)}%` }}
                    />
                  </div>

                  {/* Footer */}
                  <div className="flex items-center justify-between text-xs text-muted pt-1">
                    <span>{budget.percent}% nếu chi đúng kế hoạch</span>
                    <span className={budget.overage > 0n ? 'text-rose-500 font-semibold' : 'text-text/80 font-medium'}>
                      {budget.overage > 0n
                        ? `Có thể vượt ${formatVnd(budget.overage)}`
                        : `Dự kiến còn ${formatVnd(budget.remaining)}`}
                    </span>
                  </div>

                  {/* Expandable small expenses in this month */}
                  <div className="pt-2 border-t border-border/50">
                    <button
                      type="button"
                      aria-expanded={!!expandedBudgetIds[budget.id]}
                      onClick={() => setExpandedBudgetIds(prev => ({ ...prev, [budget.id]: !prev[budget.id] }))}
                      className="w-full flex items-center justify-between text-xs font-semibold text-accent hover:underline py-1 cursor-pointer min-h-11"
                    >
                      <span>Các khoản chi trong tháng ({budget.items.length})</span>
                      {expandedBudgetIds[budget.id] ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </button>
                    {expandedBudgetIds[budget.id] && (
                      budget.items.length === 0 ? (
                        <p className="text-[11px] text-muted py-2">Chưa có khoản chi nào trong mục này.</p>
                      ) : (
                        <ul className="mt-2 space-y-1.5 max-h-52 overflow-y-auto pr-1">
                          {budget.items.map(tx => (
                            <li key={tx.id} className="flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-xl bg-surface-raised/70 border border-border/50">
                              <div className="min-w-0">
                                <span className="font-medium text-text block truncate">
                                  {tx.note.trim() || (tx.kind === 'loan_principal_payment' ? 'Trả nợ' : 'Chi tiêu')}
                                </span>
                                <span className="text-[10px] text-muted">{formatDate(tx.accounting_date)}</span>
                              </div>
                              <strong className="tabular-nums text-rose-500 font-semibold shrink-0">
                                -{formatVnd(tx.amount_bigint)}
                              </strong>
                            </li>
                          ))}
                        </ul>
                      )
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {unallocated.length > 0 && <article className="bg-surface-raised border border-border rounded-2xl p-5 space-y-3">
        <h2 className="font-bold"><Tag size={17}/>Chưa đặt hạn mức</h2>
        {unallocated.map(key => <div key={key} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <strong>{categories.find(item => item.id === key)?.name ?? 'Khác'}</strong>
          <span>Đã chi {formatVnd(spentByCategory.get(key) ?? 0n)} · Dự kiến {formatVnd(forecastByCategory.get(key) ?? 0n)}</span>
        </div>)}
      </article>}
    </section>
  )
}
