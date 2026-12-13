import '../budgets/planning.css'
import { fetchAllPages } from '../../shared/lib/pagination'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, SkipForward, Tag, CalendarClock, CheckCircle2, CirclePlus, CloudOff, History, LoaderCircle, Pencil, RotateCcw, XCircle } from 'lucide-react'
import { supabase } from '../../shared/lib/supabase'
import { formatVnd, normalizeVndInput, parseVnd } from '../../shared/lib/money'
import { formatDate } from '../../shared/lib/dateFormat'
import { Button, Dropdown, Input, Textarea } from '../../shared/ui/Controls'
import { LoadingModal } from '../../shared/ui/LoadingModal'
import { AmountInWords } from '../../shared/ui/AmountInWords'
import { useConfirm } from '../../shared/ui/useConfirm'
import { dueState, flushPlannedExpenseOutbox, getPendingPlannedExpenses, hcmDate, queuePlannedExpense, type PlannedExpense, type PlannedExpenseInput } from '../../shared/lib/plannedExpenses'

type Category = { id: string; name: string }
type FormState = { note: string; amount: string; expectedDate: string; categoryId: string; reminderDays: string }
const emptyForm = (): FormState => ({ note: '', amount: '', expectedDate: hcmDate(), categoryId: '', reminderDays: '1' })

export function PlannedExpensesPage() {
  const editor = useRef<HTMLDetailsElement>(null)
  const confirm = useConfirm()
  const [userId, setUserId] = useState('')
  const [rows, setRows] = useState<PlannedExpense[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [form, setForm] = useState<FormState>(emptyForm)
  const [editing, setEditing] = useState<PlannedExpense | null>(null)
  const [converting, setConverting] = useState<PlannedExpense | null>(null)
  const [actual, setActual] = useState<FormState>(emptyForm)
  const [tab, setTab] = useState<'active' | 'history'>('active')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); setError('Chưa cấu hình kết nối Supabase.'); return }
    setLoading(true); setError('')
    const client = supabase
    const ownerId = navigator.onLine
      ? (await client.auth.getUser()).data.user?.id
      : (await client.auth.getSession()).data.session?.user.id
    if (!ownerId) { setLoading(false); setError('Bạn cần đăng nhập để xem khoản chi dự kiến.'); return }
    if (!navigator.onLine) {
      setUserId(ownerId)
      setRows(await getPendingPlannedExpenses(ownerId))
      setLoading(false)
      return
    }
    await flushPlannedExpenseOutbox(ownerId)
    const [plans, categoryResult, pending] = await Promise.all([
      fetchAllPages((from, to) => client.from('planned_expenses').select('id,amount_bigint::text,expected_date,category_id,wallet_id,note,reminder_days,status,converted_transaction_id,version,created_at,updated_at').order('expected_date').order('id').range(from, to)),
      fetchAllPages((from, to) => client.from('categories').select('id,name').eq('kind', 'expense').order('name').order('id').range(from, to)),
      getPendingPlannedExpenses(ownerId),
    ])
    if (plans.error || categoryResult.error) setError('Không tải được dữ liệu dự kiến. Hãy kiểm tra kết nối và migration rồi thử lại.')
    else {
      const remote = (plans.data ?? []) as PlannedExpense[]
      setRows([...pending.filter(item => !remote.some(row => row.id === item.id)), ...remote])
      setCategories((categoryResult.data ?? []) as Category[])
      setUserId(ownerId)
    }
    setLoading(false)
  }, [])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { const online = () => void refresh(); window.addEventListener('online', online); return () => window.removeEventListener('online', online) }, [refresh])

  const visible = useMemo(() => {
    let list = rows.filter(row => tab === 'active' ? row.status === 'planned' : row.status !== 'planned')
    if (categoryFilter === '__uncategorized__') list = list.filter(row => !row.category_id)
    else if (categoryFilter) list = list.filter(row => row.category_id === categoryFilter)
    return list.sort((a, b) => a.expected_date.localeCompare(b.expected_date) * (tab === 'active' ? 1 : -1))
  }, [rows, tab, categoryFilter])
  const byMonth = useMemo(() => {
    const groups = new Map<string, PlannedExpense[]>()
    for (const plan of visible) {
      const key = plan.expected_date.slice(0, 7)
      const group = groups.get(key)
      if (group) group.push(plan)
      else groups.set(key, [plan])
    }
    return Array.from(groups)
  }, [visible])
  const activeTotal = useMemo(() => rows.reduce((sum, row) => row.status === 'planned' ? sum + BigInt(row.amount_bigint) : sum, 0n), [rows])

  function validate(state: FormState) {
    if (!state.note.trim() || state.note.trim().length > 240) throw new Error('Nội dung cần từ 1 đến 240 ký tự.')
    if (parseVnd(state.amount) <= 0n) throw new Error('Số tiền phải là số đồng nguyên dương.')
    if (!state.expectedDate) throw new Error('Hãy chọn ngày dự kiến.')
  }

  async function save(event: React.FormEvent) {
    event.preventDefault(); setError(''); setNotice('')
    try { validate(form) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Dữ liệu chưa hợp lệ.'); return }
    if (!supabase || !userId) { setError('Bạn cần đăng nhập để lưu.'); return }
    setBusy(true)
    const id = editing?.id ?? crypto.randomUUID()
    if (!editing && !navigator.onLine) {
      const input: PlannedExpenseInput = { id, amount_bigint: form.amount, expected_date: form.expectedDate, category_id: form.categoryId || null, wallet_id: null, note: form.note.trim(), reminder_days: Number(form.reminderDays), idempotency_key: crypto.randomUUID() }
      try {
        await queuePlannedExpense(userId, input)
        setNotice('Đã lưu trên thiết bị. Khoản dự kiến sẽ tự đồng bộ khi có mạng.')
        setForm(emptyForm())
        if (editor.current) editor.current.open = false
        setRows(current => [...current, { ...input, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          converted_transaction_id: null, pending: true, version: 1, status: 'planned' }])
      } catch {
        setError('Không lưu được trên thiết bị. Kiểm tra dung lượng trống và thử lại.')
      } finally { setBusy(false) }
      return
    }
    let result
    try {
      result = editing
        ? await supabase.rpc('update_planned_expense', { p_id: editing.id, p_expected_version: editing.version, p_amount_bigint: form.amount, p_expected_date: form.expectedDate, p_category_id: form.categoryId || null, p_wallet_id: null, p_note: form.note.trim(), p_reminder_days: Number(form.reminderDays) })
        : await supabase.rpc('create_planned_expense', { p_id: id, p_amount_bigint: form.amount, p_expected_date: form.expectedDate, p_category_id: form.categoryId || null, p_wallet_id: null, p_note: form.note.trim(), p_reminder_days: Number(form.reminderDays), p_idempotency_key: crypto.randomUUID() })
    } catch {
      setError('Không lưu được khoản dự kiến. Hãy kiểm tra kết nối và thử lại.')
      setBusy(false)
      return
    }
    if (result.error) setError(result.error.code === '40001' ? 'Khoản dự kiến vừa được thay đổi ở thiết bị khác. Hãy tải lại.' : 'Không lưu được khoản dự kiến. Hãy kiểm tra dữ liệu và thử lại.')
    else {
      setNotice(editing ? 'Đã cập nhật khoản chi dự kiến.' : 'Đã thêm khoản chi dự kiến.')
      setEditing(null)
      setForm(emptyForm())
      if (editor.current) editor.current.open = false
      await refresh()
      window.dispatchEvent(new Event('moneymate:financial-change'))
    }
    setBusy(false)
  }

  function edit(row: PlannedExpense) {
    setEditing(row); setConverting(null)
    setForm({ note: row.note, amount: row.amount_bigint, expectedDate: row.expected_date, categoryId: row.category_id ?? '', reminderDays: String(row.reminder_days) })
    if (editor.current) {
      editor.current.open = true
      editor.current.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
      editor.current.querySelector('input')?.focus({ preventScroll: true })
    }
  }

  function openConversion(row: PlannedExpense) {
    setConverting(row); setEditing(null)
    setActual({ note: row.note, amount: row.amount_bigint, expectedDate: hcmDate(), categoryId: row.category_id ?? '', reminderDays: '0' })
  }

  async function convert(event: React.FormEvent) {
    event.preventDefault(); if (!converting || !supabase) return
    setError(''); setNotice('')
    try { validate(actual) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Dữ liệu chưa hợp lệ.'); return }
    setBusy(true)
    const occurredAt = new Date(`${actual.expectedDate}T12:00:00+07:00`).toISOString()
    try {
      const result = await supabase.rpc('convert_planned_expense', { p_id: converting.id, p_expected_version: converting.version, p_wallet_id: null, p_amount_bigint: actual.amount, p_occurred_at: occurredAt, p_accounting_date: actual.expectedDate, p_category_id: actual.categoryId || null, p_note: actual.note.trim(), p_idempotency_key: crypto.randomUUID() })
      if (result.error) setError('Không thể ghi khoản chi thực tế. Hãy tải lại và thử lại.')
      else { setConverting(null); setNotice('Đã ghi khoản chi thực tế và giữ lại kế hoạch để đối chiếu.'); await refresh(); window.dispatchEvent(new Event('moneymate:financial-change')) }
    } catch {
      setError('Không thể ghi khoản chi thực tế. Hãy tải lại và thử lại.')
    } finally { setBusy(false) }
  }

  async function changeStatus(row: PlannedExpense, status: 'planned' | 'skipped' | 'cancelled') {
    if (!supabase || row.pending) return
    const accepted = await confirm({ title: status === 'planned' ? 'Khôi phục khoản dự kiến?' : status === 'skipped' ? 'Đánh dấu bỏ qua?' : 'Hủy khoản dự kiến?', description: 'Thao tác này không tạo hoặc xóa giao dịch thực tế.', confirmLabel: status === 'planned' ? 'Khôi phục' : status === 'skipped' ? 'Bỏ qua' : 'Hủy khoản', tone: status === 'cancelled' ? 'danger' : 'neutral' })
    if (!accepted) return
    setBusy(true); setError('')
    const { error: rpcError } = await supabase.rpc('set_planned_expense_status', { p_id: row.id, p_expected_version: row.version, p_status: status })
    if (rpcError) setError('Không cập nhật được trạng thái. Hãy tải lại và thử lại.')
    else { setNotice(status === 'planned' ? 'Đã khôi phục khoản dự kiến.' : 'Đã cập nhật trạng thái.'); await refresh(); window.dispatchEvent(new Event('moneymate:financial-change')) }
    setBusy(false)
  }

  const categoryName = (id: string | null) => categories.find(item => item.id === id)?.name ?? 'Khác'

  return (
    <section className="mm-planning space-y-5 max-w-5xl mx-auto pb-12" aria-labelledby="planned-title">
      <LoadingModal show={loading} message="Đang tải khoản chi dự kiến…" />

      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-border/40">
        <div>
          <p className="text-[11px] font-bold tracking-widest uppercase text-accent">CHỦ ĐỘNG TRƯỚC KHI CHI</p>
          <h1 id="planned-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight mt-0.5">
            Khoản chi dự kiến
          </h1>
          <p className="text-sm text-muted mt-1">
            Khoản dự kiến chỉ tính vào tổng chi sau khi bạn chọn “Đã chi”.
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-surface border border-border/80 shadow-xs flex items-center gap-3.5 self-start sm:self-auto shrink-0">
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center shrink-0">
            <CalendarClock size={20} />
          </div>
          <div>
            <span className="text-[11px] text-muted font-medium uppercase tracking-wider block">Tổng dự kiến mọi tháng</span>
            <strong className="text-base sm:text-lg font-bold text-text tabular-nums">{formatVnd(activeTotal)}</strong>
          </div>
        </div>
      </header>

      {/* Alerts */}
      {error && (
        <p className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 text-sm font-medium" role="status">
          {notice}
        </p>
      )}

      {/* Creation / Edit Form */}
      <details ref={editor} className="bg-surface-raised rounded-2xl border border-border">
      <summary><CirclePlus size={18}/>{editing ? 'Chỉnh sửa khoản dự kiến' : 'Thêm khoản dự kiến'}</summary>
      <form onSubmit={save} className="p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold tracking-wider uppercase text-accent">
              {editing ? 'CHỈNH SỬA' : 'KẾ HOẠCH MỚI'}
            </span>
            <h2 id="planned-form-title" className="text-lg font-bold text-text mt-0.5">
              {editing ? 'Cập nhật khoản dự kiến' : 'Thêm khoản dự kiến'}
            </h2>
          </div>
          {editing && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => { setEditing(null); setForm(emptyForm()) }}
            >
              Hủy sửa
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
            <label className="text-xs font-semibold text-text/80">Nội dung</label>
            <Input
              value={form.note}
              maxLength={240}
              onChange={event => setForm({ ...form, note: event.target.value })}
              placeholder="Ví dụ: Tiền điện tháng này"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-text/80">Số tiền dự kiến (₫)</label>
            <Input
              inputMode="numeric"
              value={form.amount}
              onChange={event => setForm({ ...form, amount: normalizeVndInput(event.target.value) })}
              placeholder="0 ₫"
              required
            />
            <AmountInWords id="planned-amount" value={form.amount} />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-text/80">Ngày dự kiến</label>
            <Input
              type="date"
              value={form.expectedDate}
              onChange={event => setForm({ ...form, expectedDate: event.target.value })}
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-text/80">Nhắc trước</label>
            <Dropdown
              value={form.reminderDays}
              onChange={event => setForm({ ...form, reminderDays: event.target.value })}
            >
              {[0, 1, 3, 7, 14, 30].map(day => (
                <option key={day} value={day}>{day === 0 ? 'Đúng ngày' : `${day} ngày`}</option>
              ))}
            </Dropdown>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-text/80">Danh mục</label>
            <Dropdown
              value={form.categoryId}
              onChange={event => setForm({ ...form, categoryId: event.target.value })}
            >
              <option value="">Khác</option>
              {categories.map(item => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </Dropdown>
          </div>

        </div>

        <div className="flex justify-end pt-2">
          <Button variant="primary" type="submit" disabled={busy} className="w-full sm:w-auto">
            {busy ? <LoaderCircle className="animate-spin" size={18} /> : <CirclePlus size={18} />}
            <span>{editing ? 'Lưu thay đổi' : 'Thêm dự kiến'}</span>
          </Button>
        </div>
      </form>
      </details>

      {/* Tabs + Category Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/60 pb-2">
        <div className="flex items-center gap-2" role="tablist" aria-label="Lọc khoản dự kiến">
          <button
            role="tab"
            aria-selected={tab === 'active'}
            onClick={() => setTab('active')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-xs transition-colors ${
              tab === 'active'
                ? 'bg-accent/15 text-accent'
                : 'text-muted hover:text-text hover:bg-surface'
            }`}
          >
            <CalendarClock size={16} />
            <span>Đang dự kiến</span>
          </button>
          <button
            role="tab"
            aria-selected={tab === 'history'}
            onClick={() => setTab('history')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-xs transition-colors ${
              tab === 'history'
                ? 'bg-accent/15 text-accent'
                : 'text-muted hover:text-text hover:bg-surface'
            }`}
          >
            <History size={16} />
            <span>Lịch sử</span>
          </button>
        </div>
        <div className="w-full sm:w-56">
          <Dropdown
            id="planned-category-filter"
            aria-label="Lọc theo danh mục"
            value={categoryFilter}
            onChange={event => setCategoryFilter(event.target.value)}
          >
            <option value="">Tất cả danh mục</option>
            <option value="__uncategorized__">Khác</option>
            {categories.map(category => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </Dropdown>
        </div>
      </div>

      {/* Content list / Empty State */}
      {!loading && visible.length === 0 ? (
        <div className="text-center py-16 px-4 rounded-2xl border border-dashed border-border/80 bg-surface/50 space-y-3">
          <div className="w-12 h-12 rounded-full bg-accent/10 text-accent flex items-center justify-center mx-auto">
            <CalendarClock size={24} />
          </div>
          <h3 className="text-base font-bold text-text">
            {tab === 'active' ? 'Chưa có khoản chi dự kiến' : 'Chưa có lịch sử'}
          </h3>
          <p className="text-xs text-muted max-w-sm mx-auto">
            {tab === 'active' ? 'Thêm khoản đầu tiên để thấy số tiền sắp cần chi.' : 'Khoản đã chi, bỏ qua hoặc hủy sẽ nằm ở đây.'}
          </p>
        </div>
      ) : (
        byMonth.map(([month, items]) => (
          <section key={month} className="space-y-3">
            <h2 className="flex flex-wrap items-center gap-1 text-sm font-bold">
              <CalendarDays size={18}/>Tháng {month.slice(5)}/{month.slice(0, 4)} · {items.length} khoản
              {tab === 'active' && <span className="ml-auto text-accent-strong">{formatVnd(items.reduce((sum, item) => sum + BigInt(item.amount_bigint), 0n))}</span>}
            </h2>
            <ul className="divide-y divide-border rounded-2xl bg-surface-raised border border-border">
          {items.map(row => {
            const due = dueState(row.expected_date)
            const dueLabel =
              row.status === 'planned'
                ? due === 'overdue'
                  ? 'Quá hạn'
                  : due === 'today'
                  ? 'Hôm nay'
                  : 'Sắp tới'
                : row.status === 'converted'
                ? 'Đã chi'
                : row.status === 'skipped'
                ? 'Đã bỏ qua'
                : 'Đã hủy'

            const badgeStyle =
              row.status === 'planned'
                ? due === 'overdue'
                  ? 'bg-rose-500/10 text-rose-500 border-rose-500/20'
                  : due === 'today'
                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                  : 'bg-accent/10 text-accent border-accent/20'
                : row.status === 'converted'
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                : 'bg-muted/15 text-muted border-border/60'

            return (
              <li
                key={row.id}
                className="p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <span className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badgeStyle}`}>
                      {dueLabel}
                    </span>
                    <h3 className="text-base font-bold text-text truncate">{row.note}</h3>
                    <div className="text-lg font-extrabold text-text tabular-nums">{formatVnd(row.amount_bigint)}</div>
                    <p className="text-xs text-muted">
                      <Tag className="inline mr-1" size={13}/>{categoryName(row.category_id)} · {formatDate(row.expected_date)}
                    </p>
                    {row.pending && (
                      <span className="inline-flex items-center gap-1.5 text-xs text-accent font-semibold pt-1">
                        <CloudOff size={14} /> Chờ đồng bộ
                      </span>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="mm-plan-actions sm:self-center">
                    {row.status === 'planned' ? (
                      <>
                        <Button variant="primary" onClick={() => openConversion(row)} disabled={row.pending || busy}>
                          <CheckCircle2 size={16} /> <span>Đã chi</span>
                        </Button>
                        <Button variant="secondary" onClick={() => edit(row)} disabled={row.pending || busy}>
                          <Pencil size={16} /> <span>Sửa</span>
                        </Button>
                        <Button variant="secondary" onClick={() => void changeStatus(row, 'skipped')} disabled={row.pending || busy}>
                          <SkipForward size={15}/><span>Bỏ qua</span>
                        </Button>
                        <Button variant="danger" onClick={() => void changeStatus(row, 'cancelled')} disabled={row.pending || busy}>
                          <XCircle size={16} /> <span>Hủy</span>
                        </Button>
                      </>
                    ) : (
                      row.status !== 'converted' && (
                        <Button variant="secondary" onClick={() => void changeStatus(row, 'planned')} disabled={busy}>
                          <RotateCcw size={16} /> <span>Khôi phục</span>
                        </Button>
                      )
                    )}
                  </div>
                </div>

                {/* Inline Conversion Form */}
                {converting?.id === row.id && (
                  <form
                    onSubmit={convert}
                    className="p-4 sm:p-5 rounded-xl bg-surface-raised border border-border/80 shadow-inner space-y-4 pt-4 mt-2"
                  >
                    <div className="flex items-center gap-2">
                      <CalendarClock size={18} className="text-accent" />
                      <h4 className="text-sm font-bold text-text">Ghi khoản chi thực tế</h4>
                    </div>
                    <p className="text-xs text-muted">Bạn có thể sửa số tiền, ngày và danh mục trước khi ghi sổ.</p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-text/80">Số tiền thực tế (₫)</label>
                        <Input
                          inputMode="numeric"
                          value={actual.amount}
                          onChange={event => setActual({ ...actual, amount: normalizeVndInput(event.target.value) })}
                          required
                        />
                        <AmountInWords id="planned-actual-amount" value={actual.amount} />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-text/80">Ngày chi</label>
                        <Input
                          type="date"
                          value={actual.expectedDate}
                          onChange={event => setActual({ ...actual, expectedDate: event.target.value })}
                          required
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-text/80">Danh mục</label>
                        <Dropdown
                          value={actual.categoryId}
                          onChange={event => setActual({ ...actual, categoryId: event.target.value })}
                        >
                          <option value="">Khác</option>
                          {categories.map(item => (
                            <option key={item.id} value={item.id}>{item.name}</option>
                          ))}
                        </Dropdown>
                      </div>

                      <div className="sm:col-span-2 space-y-1">
                        <label className="text-xs font-semibold text-text/80">Ghi chú</label>
                        <Textarea
                          value={actual.note}
                          maxLength={240}
                          onChange={event => setActual({ ...actual, note: event.target.value })}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2">
                      <Button type="button" variant="secondary" onClick={() => setConverting(null)}>
                        Đóng
                      </Button>
                      <Button type="submit" variant="primary" disabled={busy}>
                        Xác nhận đã chi
                      </Button>
                    </div>
                  </form>
                )}
              </li>
            )
          })}
            </ul>
          </section>
        ))
      )}
    </section>
  )
}
