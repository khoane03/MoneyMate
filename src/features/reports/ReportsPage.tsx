import { useCallback, useEffect, useState } from 'react'
import { Download, FileBarChart2, RefreshCw } from 'lucide-react'
import { supabase } from '../../shared/lib/supabase'
import { formatVnd } from '../../shared/lib/money'
import { formatDate } from '../../shared/lib/dateFormat'
import { fetchAllPages } from '../../shared/lib/pagination'
import { LoadingModal } from '../../shared/ui/LoadingModal'
import { calculateSpendingTotal, isIncomeKind, isSpendingKind } from '../../shared/lib/spending'
import { Button, Dropdown, Input } from '../../shared/ui/Controls'

type Transaction = { id: string; kind: string; amount_bigint: string; accounting_date: string; occurred_at: string; note: string; category_id: string | null; include_in_income?: boolean | null }
type Category = { id: string; name: string }
type ReportData = { transactions: Transaction[]; categories: Category[] }

function hcmDate(date = new Date()) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(date) }
function monthStart(date: string) { return `${date.slice(0, 7)}-01` }
const initialRange = { from: monthStart(hcmDate()), to: hcmDate() }
function csvCell(value: string) { const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value; return `"${safe.replaceAll('"', '""')}"` }

export function ReportsPage() {
  const [from, setFrom] = useState(initialRange.from)
  const [to, setTo] = useState(hcmDate())
  const [applied, setApplied] = useState(initialRange)
  const [categoryFilter, setCategoryFilter] = useState('')
  const [data, setData] = useState<ReportData>({ transactions: [], categories: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async (range: { from: string; to: string }) => {
    if (!supabase) { setLoading(false); return }
    const client = supabase
    if (range.from > range.to) { setError('Ngày bắt đầu phải trước hoặc trùng ngày kết thúc.'); return }
    setLoading(true); setError('')
    const transactions: Transaction[] = []
    for (let offset = 0; ; offset += 1000) {
      const result = await client.from('transactions').select('id,kind,amount_bigint,accounting_date,occurred_at,note,category_id,include_in_income').gte('accounting_date', range.from).lte('accounting_date', range.to).order('accounting_date', { ascending: false }).order('occurred_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 999)
      if (result.error) { setError('Không tải được báo cáo. Kiểm tra kết nối rồi thử lại.'); setLoading(false); return }
      const page = (result.data ?? []) as Transaction[]
      transactions.push(...page)
      if (page.length < 1000) break
    }
    const categories = await fetchAllPages((from, to) => client.from('categories').select('id,name')
      .order('name').order('id').range(from, to))
    if (categories.error) setError('Một phần dữ liệu báo cáo chưa tải được. Thử tải lại để cập nhật đầy đủ.')
    else setData({ transactions, categories: (categories.data ?? []) as Category[] })
    setApplied(range); setLoading(false)
  }, [])

  useEffect(() => {
    const update = () => { void load(applied) }
    window.addEventListener('moneymate:financial-change', update)
    return () => window.removeEventListener('moneymate:financial-change', update)
  }, [load, applied])
  useEffect(() => { void load(initialRange) }, [load])

  const monetaryRows = data.transactions.filter(row => {
    if (!isIncomeKind(row.kind, row.include_in_income) && !isSpendingKind(row.kind)) return false
    if (categoryFilter === '__uncategorized__') return !row.category_id
    if (categoryFilter) return row.category_id === categoryFilter
    return true
  })
  const income = monetaryRows.filter(row => isIncomeKind(row.kind, row.include_in_income)).reduce((sum, row) => sum + BigInt(row.amount_bigint), 0n)
  const expense = calculateSpendingTotal(monetaryRows)
  const categoryTotals = new Map<string, bigint>()
  for (const row of monetaryRows.filter(item => isSpendingKind(item.kind))) {
    const name = row.kind === 'loan_principal_payment' ? 'Trả nợ' : data.categories.find(category => category.id === row.category_id)?.name ?? 'Chưa phân loại'
    categoryTotals.set(name, (categoryTotals.get(name) ?? 0n) + BigInt(row.amount_bigint))
  }
  const categories = [...categoryTotals].sort((a, b) => a[1] > b[1] ? -1 : a[1] < b[1] ? 1 : a[0].localeCompare(b[0], 'vi')).slice(0, 8)
  const largestExpenses = monetaryRows.filter(row => isSpendingKind(row.kind)).sort((a, b) => BigInt(a.amount_bigint) > BigInt(b.amount_bigint) ? -1 : BigInt(a.amount_bigint) < BigInt(b.amount_bigint) ? 1 : 0).slice(0, 8)
  const maxCategory = categories[0]?.[1] ?? 0n

  function exportCsv() {
    const header = ['Ngày', 'Loại', 'Danh mục', 'Ghi chú', 'Số tiền (VND)']
    const rows = monetaryRows.map(row => [row.accounting_date, isIncomeKind(row.kind, row.include_in_income) ? (row.kind === 'borrowed_funds' ? 'Vay (tính thu)' : 'Thu nhập') : row.kind === 'loan_principal_payment' ? 'Trả nợ' : 'Chi tiêu', row.kind === 'loan_principal_payment' ? 'Trả nợ' : row.kind === 'borrowed_funds' ? 'Vay' : data.categories.find(category => category.id === row.category_id)?.name ?? 'Chưa phân loại', row.note, isIncomeKind(row.kind, row.include_in_income) ? row.amount_bigint : `-${row.amount_bigint}`])
    const csv = '\uFEFF' + [header, ...rows].map(line => line.map(value => csvCell(String(value))).join(',')).join('\r\n')
    const href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a'); link.href = href; link.download = `moneymate-bao-cao-${applied.from}-${applied.to}.csv`; link.click(); URL.revokeObjectURL(href)
  }

  return (
    <section className="space-y-6 max-w-5xl mx-auto pb-12" aria-labelledby="reports-title">
      <LoadingModal message="Đang phân tích báo cáo tài chính…" show={loading} />

      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-border/40">
        <div>
          <p className="text-[11px] font-bold tracking-widest uppercase text-accent">BỨC TRANH TÀI CHÍNH</p>
          <h1 id="reports-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight mt-0.5">
            Báo cáo
          </h1>
          <p className="text-sm text-muted mt-1">
            Tổng hợp từ giao dịch thực tế trong sổ của bạn.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={exportCsv}
          disabled={loading || monetaryRows.length === 0}
          className="self-start sm:self-auto shrink-0"
        >
          <Download size={17} />
          <span>Xuất CSV</span>
        </Button>
      </header>

      {/* Date Filter Form */}
      <form
        onSubmit={event => { event.preventDefault(); void load({ from, to }) }}
        className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs flex flex-col sm:flex-row items-end gap-4"
      >
        <div className="w-full sm:w-auto flex-1 space-y-1.5">
          <label htmlFor="report-from" className="text-xs font-semibold text-text/80">Từ ngày</label>
          <Input id="report-from" type="date" value={from} max={to} onChange={event => setFrom(event.target.value)} />
        </div>
        <div className="w-full sm:w-auto flex-1 space-y-1.5">
          <label htmlFor="report-to" className="text-xs font-semibold text-text/80">Đến ngày</label>
          <Input id="report-to" type="date" value={to} min={from} onChange={event => setTo(event.target.value)} />
        </div>
        <div className="w-full sm:w-52 space-y-1.5">
          <label htmlFor="report-category" className="text-xs font-semibold text-text/80">Danh mục</label>
          <Dropdown id="report-category" value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}>
            <option value="">Tất cả danh mục</option>
            <option value="__uncategorized__">Chưa phân loại</option>
            {data.categories.map(category => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </Dropdown>
        </div>
        <Button variant="primary" disabled={loading} className="w-full sm:w-auto shrink-0">
          {loading ? <RefreshCw className="animate-spin" size={16} /> : <FileBarChart2 size={16} />}
          <span>Xem báo cáo</span>
        </Button>
      </form>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="alert">
          <span>{error}</span>
          <Button variant="secondary" onClick={() => void load(applied)}>Thử lại</Button>
        </div>
      )}

      {/* 3 Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <article className="p-5 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-1">
          <span className="text-xs font-semibold text-muted uppercase tracking-wider">Tổng thu</span>
          <div className="text-xl sm:text-2xl font-extrabold text-emerald-500 tabular-nums">
            {formatVnd(income)}
          </div>
        </article>

        <article className="p-5 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-1">
          <span className="text-xs font-semibold text-muted uppercase tracking-wider">Tổng chi</span>
          <div className="text-xl sm:text-2xl font-extrabold text-rose-500 tabular-nums">
            {formatVnd(expense)}
          </div>
        </article>

        <article className="p-5 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-1">
          <span className="text-xs font-semibold text-muted uppercase tracking-wider">Chênh lệch</span>
          <div className={`text-xl sm:text-2xl font-extrabold tabular-nums ${income >= expense ? 'text-emerald-500' : 'text-rose-500'}`}>
            {formatVnd(income - expense)}
          </div>
        </article>
      </div>

      {/* Grid: Categories Breakdown & Largest Expenses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Categories Breakdown */}
        <article className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-4">
          <header className="pb-2 border-b border-border/40">
            <h2 className="text-base font-bold text-text">Chi tiêu theo danh mục</h2>
            <p className="text-xs text-muted">Từ {applied.from} đến {applied.to}</p>
          </header>

          {loading ? null : categories.length === 0 ? (
            <div className="text-center py-10 text-xs text-muted">
              Không có khoản chi nào trong khoảng ngày này.
            </div>
          ) : (
            <ul className="space-y-3">
              {categories.map(([name, amount]) => {
                const percent = maxCategory ? Number((amount * 100n) / maxCategory) : 0
                return (
                  <li key={name} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-medium">
                      <span className="text-text truncate">{name}</span>
                      <strong className="text-text tabular-nums shrink-0">{formatVnd(amount)}</strong>
                    </div>
                    <div className="h-2 w-full bg-muted/15 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-accent rounded-full transition-all duration-300"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </article>

        {/* Largest Expenses */}
        <article className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-4">
          <header className="pb-2 border-b border-border/40">
            <h2 className="text-base font-bold text-text">Khoản chi lớn</h2>
            <p className="text-xs text-muted">Gồm chi tiêu và trả nợ gốc</p>
          </header>

          {loading ? null : largestExpenses.length === 0 ? (
            <div className="text-center py-10 text-xs text-muted">
              Chưa có khoản chi để xếp hạng.
            </div>
          ) : (
            <ol className="space-y-2.5">
              {largestExpenses.map((row, index) => (
                <li
                  key={row.id}
                  className="flex items-center gap-3 p-3 rounded-xl bg-surface-raised border border-border/60 hover:border-accent/40 transition-colors"
                >
                  <span className="w-7 h-7 rounded-lg bg-accent/10 text-accent font-bold text-xs flex items-center justify-center shrink-0">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <div className="flex-1 min-w-0">
                    <strong className="text-xs font-semibold text-text block truncate">
                      {row.kind === 'loan_principal_payment'
                        ? row.note.trim() || 'Trả nợ'
                        : row.note.trim() || data.categories.find(c => c.id === row.category_id)?.name || 'Chưa phân loại'}
                    </strong>
                    <p className="text-[11px] text-muted truncate">
                      {row.kind === 'loan_principal_payment' ? 'Trả nợ · ' : ''}
                      {formatDate(row.accounting_date)} · {data.categories.find(c => c.id === row.category_id)?.name ?? 'Chưa phân loại'}
                    </p>
                  </div>
                  <b className="text-xs font-bold text-rose-500 tabular-nums shrink-0">
                    -{formatVnd(row.amount_bigint)}
                  </b>
                </li>
              ))}
            </ol>
          )}
        </article>
      </div>

      {!loading && monetaryRows.length === 0 && !error && (
        <p className="text-xs text-muted text-center pt-2">
          Vay tiền được loại khỏi tổng thu chi; tiền trả nợ gốc được tính vào tổng chi.
        </p>
      )}
    </section>
  )
}
