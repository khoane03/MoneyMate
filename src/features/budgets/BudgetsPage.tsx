import { useCallback, useEffect, useMemo, useState } from 'react'
import { CirclePlus, Gauge, LoaderCircle, RefreshCw, Target } from 'lucide-react'
import { supabase } from '../../shared/lib/supabase'
import { formatVnd, normalizeVndInput, parseVnd } from '../../shared/lib/money'
import { getBudgetMetrics } from '../../shared/lib/budgets'
import { fetchAllPages } from '../../shared/lib/pagination'
import { LoadingModal } from '../../shared/ui/LoadingModal'
import { Button, Dropdown, IconButton, Input } from '../../shared/ui/Controls'
import { calculateSpendingTotal } from '../../shared/lib/spending'
import { AmountInWords } from '../../shared/ui/AmountInWords'
import { plannedTotal, plannedTotalByCategory, type PlannedExpense } from '../../shared/lib/plannedExpenses'

type Budget = { id: string; category_id: string | null; period_start: string; limit_bigint: string }
type Category = { id: string; name: string; kind: 'income' | 'expense' }
type Transaction = { category_id: string | null; kind: string; amount_bigint: string }
const monthStart = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()).slice(0, 7) + '-01'

export function BudgetsPage() {
  const [userId, setUserId] = useState('')
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [plannedExpenses, setPlannedExpenses] = useState<PlannedExpense[]>([])
  const [categoryId, setCategoryId] = useState('')
  const [limit, setLimit] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return }
    const client = supabase
    setLoading(true); setError('')
    const [{ data: userData, error: authError }, budgetResult, categoryResult, plannedResult] = await Promise.all([
      client.auth.getUser(),
      fetchAllPages((from, to) => client.from('budgets').select('id,category_id,period_start,limit_bigint')
        .eq('period_start', monthStart).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAllPages((from, to) => client.from('categories').select('id,name,kind').eq('kind', 'expense')
        .order('name').order('id').range(from, to)),
      fetchAllPages((from, to) => client.from('planned_expenses').select('id,amount_bigint,expected_date,category_id,wallet_id,note,reminder_days,status,converted_transaction_id,version,created_at,updated_at')
        .eq('status', 'planned').gte('expected_date', monthStart).lt('expected_date', `${Number(monthStart.slice(0, 4)) + (monthStart.slice(5, 7) === '12' ? 1 : 0)}-${monthStart.slice(5, 7) === '12' ? '01' : String(Number(monthStart.slice(5, 7)) + 1).padStart(2, '0')}-01`).order('expected_date').range(from, to)),
    ])
    const transactionRows: Transaction[] = []
    let transactionError = false
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
    for (let offset = 0; ; offset += 1000) {
      const result = await client.from('transactions').select('id,category_id,kind,amount_bigint').in('kind', ['expense', 'loan_principal_payment']).gte('accounting_date', monthStart).lte('accounting_date', today).order('accounting_date', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 999)
      if (result.error) { transactionError = true; break }
      const page = (result.data ?? []) as Transaction[]
      transactionRows.push(...page)
      if (page.length < 1000) break
    }
    if (authError || budgetResult.error || categoryResult.error || plannedResult.error || transactionError) setError('Không tải được ngân sách tháng này. Hãy kiểm tra kết nối và thử lại.')
    else {
      setUserId(userData.user?.id ?? '')
      setBudgets((budgetResult.data ?? []) as Budget[])
      setCategories((categoryResult.data ?? []) as Category[])
      setTransactions(transactionRows)
      setPlannedExpenses((plannedResult.data ?? []) as PlannedExpense[])
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    const update = () => { void refresh() }
    window.addEventListener('moneymate:financial-change', update)
    return () => window.removeEventListener('moneymate:financial-change', update)
  }, [refresh])

  useEffect(() => { void refresh() }, [refresh])

  const spentByCategory = useMemo(() => {
    const result = new Map<string, bigint>()
    for (const transaction of transactions) {
      const key = transaction.category_id ?? ''
      result.set(key, (result.get(key) ?? 0n) + BigInt(transaction.amount_bigint))
    }
    return result
  }, [transactions])
  const spentTotal = calculateSpendingTotal(transactions)
  const forecastTotal = plannedTotal(plannedExpenses)
  const forecastByCategory = plannedTotalByCategory(plannedExpenses)

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setSuccess('')
    if (!userId || !supabase) { setError('Bạn cần đăng nhập để lưu ngân sách.'); return }
    try { if (parseVnd(limit) <= 0n) throw new Error() } catch { setError('Hạn mức phải là số đồng nguyên dương hợp lệ.'); return }
    setBusy(true)
    const { error: saveError } = await supabase.from('budgets').upsert({ owner_id: userId, category_id: categoryId || null, period_start: monthStart, limit_bigint: limit }, { onConflict: 'owner_id,period_start,category_id' })
    if (saveError) setError(saveError.code === '42501' ? 'Không có quyền lưu ngân sách cho danh mục này.' : 'Không lưu được hạn mức. Hãy kiểm tra giá trị hoặc thử lại.')
    else { setCategoryId(''); setLimit(''); setSuccess('Đã lưu hạn mức cho tháng này.'); await refresh() }
    setBusy(false)
  }

  const monthLabel = new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric' }).format(new Date(`${monthStart}T12:00:00+07:00`))
  const budgetCards = budgets.map(budget => {
    const category = categories.find(item => item.id === budget.category_id)
    const spent = budget.category_id ? spentByCategory.get(budget.category_id) ?? 0n : spentTotal
    const limitAmount = BigInt(budget.limit_bigint)
    const planned = budget.category_id ? forecastByCategory.get(budget.category_id) ?? 0n : forecastTotal
    const projected = spent + planned
    return { ...budget, label: category?.name ?? 'Ngân sách chung', spent, planned, projected, limitAmount, ...getBudgetMetrics(projected, limitAmount) }
  })

  return (
    <section className="space-y-6 max-w-5xl mx-auto pb-12" aria-labelledby="budgets-title">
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
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-accent/10 text-accent font-semibold text-xs border border-accent/20 self-start sm:self-auto shrink-0 shadow-xs">
          <Target size={15} />
          <span>{monthLabel}</span>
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

      {/* Budget Set Form */}
      <form onSubmit={save} className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-4">
        <div>
          <span className="text-[11px] font-bold tracking-wider uppercase text-accent">THÁNG NÀY</span>
          <h2 className="text-lg font-bold text-text mt-0.5">Đặt hạn mức</h2>
          <p className="text-xs text-muted mt-0.5">Chọn một danh mục hoặc áp dụng cho tổng chi tiêu toàn diện.</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
          <div className="space-y-1.5">
            <label htmlFor="budget-category" className="text-xs font-semibold text-text/80">
              Phạm vi ngân sách
            </label>
            <Dropdown id="budget-category" value={categoryId} onChange={event => setCategoryId(event.target.value)}>
              <option value="">Tổng chi tiêu</option>
              {categories.map(category => (
                <option key={category.id} value={category.id}>{category.name}</option>
              ))}
            </Dropdown>
          </div>

          <div className="space-y-1.5 sm:col-span-1 lg:col-span-2">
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

      {/* Overview KPI Card */}
      <div className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-accent/10 border border-accent/20 text-accent flex items-center justify-center shrink-0">
            <Gauge size={22} />
          </div>
          <div className="space-y-0.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">Đã chi / Dự kiến / Tổng khả năng</span>
            <div className="text-base sm:text-lg font-bold text-text tabular-nums flex flex-wrap items-baseline gap-1.5">
              <span className="text-rose-500">{formatVnd(spentTotal)}</span>
              <span className="text-muted text-xs">/</span>
              <span className="text-amber-500">{formatVnd(forecastTotal)}</span>
              <span className="text-muted text-xs">/</span>
              <span className="text-accent">{formatVnd(spentTotal + forecastTotal)}</span>
            </div>
            <p className="text-xs text-muted">
              {transactions.length} khoản thực tế · {plannedExpenses.length} khoản dự kiến
            </p>
          </div>
        </div>
      </div>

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
                  text: 'Đã vượt hạn mức',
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
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <span className="text-sm font-bold text-text block truncate">{budget.label}</span>
                      <div className="text-base font-bold text-text tabular-nums">
                        {formatVnd(budget.projected)}{' '}
                        <span className="text-xs font-normal text-muted">/ {formatVnd(budget.limitAmount)}</span>
                      </div>
                      <p className="text-[11px] text-muted truncate">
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
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}
