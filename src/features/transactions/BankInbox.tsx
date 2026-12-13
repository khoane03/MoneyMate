import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownLeft, ArrowUpRight, Check, ChevronDown, ChevronUp, CircleEllipsis, HandCoins, Inbox, Pencil, X } from 'lucide-react'
import { Button, Input, IconButton } from '../../shared/ui/Controls'
import { formatVnd, normalizeVndInput, parseVnd } from '../../shared/lib/money'
import { formatDateTime, formatDate } from '../../shared/lib/dateFormat'
import { supabase } from '../../shared/lib/supabase'
import { showToast } from '../../shared/ui/toast'
import { LoanSecurityGate } from '../loans/LoanSecurityGate'
import { BankLoanApproval } from '../loans/BankLoanApproval'
import { LoanDialog } from '../loans/LoanDialog'
import { accountingDay } from '../loans/loanLedger'

export type InboundBankTransaction = {
  id: string
  bank_code: string | null
  account_number_hint: string | null
  raw_message: string
  amount_bigint: string
  kind: 'income' | 'expense'
  description: string
  occurred_at: string
  status: 'pending' | 'approved' | 'rejected'
  suggested_wallet_id: string | null
  suggested_category_id: string | null
  matched_transaction_id: string | null
  created_at: string
}

type Category = { id: string; name: string; kind: 'income' | 'expense' }

type BankInboxProps = {
  heading?: string
  items: InboundBankTransaction[]
  categories: Category[]
  onApproved?: () => void
  onRejected?: () => void
  onRefresh?: () => void
}

type Item = InboundBankTransaction
type Edit = { category: string; amount: string; description: string; date: string }
type Review =
  | { mode: 'actions' | 'loan' | 'edit'; item: Item }
  | { mode: 'approve' | 'reject'; targets: Item[] }

function groupDays(items: Item[]) {
  const groups = new Map<string, Item[]>()
  for (const item of items) {
    const day = accountingDay(item.occurred_at)
    const rows = groups.get(day) ?? []
    rows.push(item)
    groups.set(day, rows)
  }
  return [...groups].sort(([a], [b]) => b.localeCompare(a))
}

function BankSummary({ item }: { item: Item }) {
  const incoming = item.kind === 'income'
  const Arrow = incoming ? ArrowDownLeft : ArrowUpRight
  return <span className="block min-w-0 space-y-1">
    <strong className={`flex gap-1 items-center text-base tabular-nums ${incoming ? 'text-income' : 'text-expense'}`}>
      <Arrow size={17} className="shrink-0" />{incoming ? '+' : '−'}{formatVnd(item.amount_bigint)}
    </strong>
    <span className="block text-sm">{item.description || (incoming ? 'Tiền vào' : 'Tiền ra')}</span>
    <small className="block text-xs text-muted">{[item.bank_code, item.account_number_hint, formatDateTime(item.occurred_at)].filter(Boolean).join(' · ')}</small>
  </span>
}

function EditForm({ item, categories, submit, busy }: { item: Item; categories: Category[]; submit: (edit: Edit) => void; busy: boolean }) {
  const [category, setCategory] = useState(item.suggested_category_id ?? '')
  const [amount, setAmount] = useState(String(item.amount_bigint))
  const [date, setDate] = useState(accountingDay(item.occurred_at))
  const [description, setDescription] = useState(item.description)
  let valid = false
  try { valid = parseVnd(amount) > 0n } catch { /* Inline validation below. */ }
  function save(event: FormEvent) {
    event.preventDefault()
    if (!busy && valid) submit({ category, amount, description, date })
  }
  return <form onSubmit={save}>
    <fieldset disabled={busy} className="space-y-3">
      <label className="grid gap-1">Số tiền (₫)
        <Input required inputMode="numeric" maxLength={19} value={amount} onChange={event => setAmount(normalizeVndInput(event.target.value))} />
        <small>{valid ? formatVnd(amount) : 'Nhập số tiền hợp lệ.'}</small>
      </label>
      <label className="grid gap-1">Nội dung
        <Input required maxLength={500} value={description} onChange={event => setDescription(event.target.value)} />
      </label>
      <label className="grid gap-1">Ngày ghi sổ
        <Input required type="date" value={date} onChange={event => setDate(event.target.value)} />
      </label>
      <label className="grid gap-1">Danh mục
        <select className="min-h-11 rounded-xl border border-border bg-surface px-3" value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">Khác</option>
          {categories.filter(c => c.kind === item.kind).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <Button variant="primary" type="submit" disabled={!valid || busy} className="w-full"><Check size={17} />Duyệt vào sổ</Button>
    </fieldset>
  </form>
}

export function BankInbox({ heading = 'Biến động ngân hàng', items, categories, onApproved, onRejected, onRefresh }: BankInboxProps) {
  const [expanded, setExpanded] = useState(true)
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [review, setReview] = useState<Review | null>(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState<Set<string>>(new Set())
  const pending = useMemo(() => items.filter(item => item.status === 'pending' && !done.has(item.id)), [items, done])
  const days = useMemo(() => groupDays(pending), [pending])
  const targets = pending.filter(item => selected.has(item.id))
  const item = review && 'item' in review ? review.item : null
  const decision = review && 'targets' in review ? review : null

  function toggle(rows: Item[]) {
    setSelected(previous => {
      const all = rows.every(row => previous.has(row.id))
      const next = new Set(previous)
      for (const row of rows) {
        if (all) next.delete(row.id)
        else next.add(row.id)
      }
      return next
    })
  }

  function open(next: Review | null) {
    setError('')
    setReview(next)
  }

  async function process(rows: Item[], mode: 'approve' | 'reject' | 'loan', changes?: Edit, loan?: { lender: string; purpose: string; origin: string | null }) {
    if (busy || !rows.length) return
    if (!navigator.onLine || !supabase) { setError('Cần kết nối mạng để xử lý biến động.'); return }
    setBusy(true)
    setError('')
    const completed = new Set<string>()
    try {
      for (const row of rows) {
        const result = mode === 'reject'
          ? await supabase.rpc('reject_inbound_bank_transaction', { p_inbound_id: row.id, p_reason: 'Người dùng bỏ qua' })
          : mode === 'loan'
          ? await supabase.rpc('approve_bank_loan_cashflow', {
            p_inbound: row.id, p_origin: loan?.origin ?? null, p_lender: loan?.lender ?? '', p_purpose: loan?.purpose ?? ''
          })
          : await supabase.rpc('approve_inbound_bank_transaction', {
            p_inbound_id: row.id, p_wallet_id: null, p_accounting_date: changes?.date ?? accountingDay(row.occurred_at),
            p_amount_bigint: parseVnd(changes?.amount ?? String(row.amount_bigint)).toString(),
            p_note: changes?.description ?? row.description, p_idempotency_key: row.id,
            p_category_id: changes ? changes.category || null : row.suggested_category_id
          })
        if (result.error) throw result.error
        completed.add(row.id)
      }
      open(null)
      showToast(`Đã ${mode === 'reject' ? 'bỏ qua' : 'duyệt'} ${rows.length} biến động.`, 'success')
    } catch {
      if (completed.size) {
        setReview(null)
        showToast(`Đã xử lý ${completed.size}/${rows.length} mục. Kiểm tra các mục còn lại.`, 'error')
      }
      setError((completed.size ? `Đã xử lý ${completed.size}/${rows.length} mục. ` : '') +
        (mode === 'loan' ? 'Chưa ghi được khoản vay. Kiểm tra kết nối, quyền mở sổ và dư nợ rồi thử lại.' : 'Chưa xử lý xong. Kiểm tra kết nối rồi thử lại.'))
    } finally {
      setBusy(false)
      if (completed.size) {
        setDone(previous => new Set([...previous, ...completed]))
        setSelected(previous => new Set([...previous].filter(id => !completed.has(id))))
        if (mode === 'reject') onRejected?.()
        else {
          onApproved?.()
          window.dispatchEvent(new Event('moneymate:financial-change'))
        }
        onRefresh?.()
      }
    }
  }

  return <section className="mm-bank space-y-3 rounded-3xl bg-surface border border-border p-3 sm:p-5" aria-label="Biến động ngân hàng">
    <header className="flex items-center gap-3">
      <span className="p-2.5 rounded-2xl bg-accent/10 text-accent"><Inbox size={20} /></span>
      <div className="flex-1">
        <h2 className="font-bold">{heading}</h2>
        <p className="text-xs text-muted">{pending.length ? `${pending.length} mục chờ duyệt` : 'Không có biến động chờ duyệt.'}</p>
      </div>
      {!!pending.length && <IconButton label={expanded ? 'Thu gọn' : 'Mở rộng'} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
      </IconButton>}
    </header>
    {!review && error && <p className="text-sm text-expense" role="alert">{error}</p>}
    {expanded && !!pending.length && <>
      <label className="text-sm font-semibold">
        <input type="checkbox" checked={targets.length === pending.length} onChange={() => toggle(pending)}
          ref={el => { if (el) el.indeterminate = !!targets.length && targets.length < pending.length }} />
        Chọn tất cả
      </label>
      {days.map(([day, rows]) => {
        const all = rows.every(row => selected.has(row.id))
        return <div key={day}>
          <label className="text-sm font-semibold">
            <input type="checkbox" checked={all} onChange={() => toggle(rows)} aria-label={`Chọn ngày ${formatDate(day)}`}
              ref={el => { if (el) el.indeterminate = !all && rows.some(row => selected.has(row.id)) }} />
            {day === accountingDay(new Date()) ? 'Hôm nay' : formatDate(day)}
            <small className="text-muted ml-auto">{rows.length} mục</small>
          </label>
          <div className="divide-y divide-border rounded-2xl overflow-hidden bg-surface-raised">
            {rows.map(row => <div key={row.id} className={`flex items-center gap-1 p-3 transition-colors ${selected.has(row.id) ? 'bg-accent/10' : ''}`}>
              <label className="flex-1 min-w-0">
                <input type="checkbox" checked={selected.has(row.id)} onChange={() => toggle([row])} />
                <BankSummary item={row} />
              </label>
              <IconButton className="shrink-0" label={`Xử lý biến động ${row.description}`} onClick={() => open({ mode: 'actions', item: row })}>
                <CircleEllipsis size={20} />
              </IconButton>
            </div>)}
          </div>
        </div>
      })}
      {!!targets.length && <div className="sticky bottom-[calc(138px+env(safe-area-inset-bottom))] lg:bottom-20 z-10 flex flex-wrap justify-between gap-2 rounded-2xl bg-surface/95 p-2 border border-border shadow-md">
        <Button onClick={() => open({ mode: 'reject', targets })}>Bỏ qua</Button>
        <Button variant="primary" onClick={() => open({ mode: 'approve', targets })}><Check size={16} />Duyệt {targets.length} mục</Button>
      </div>}
    </>}
    <Link to="/settings" className="inline-flex items-center min-h-11 text-sm font-semibold text-accent">Cấu hình Webhook</Link>
    {review && <LoanDialog busy={busy} title={{
      loan: item?.kind === 'income' ? 'Nhận tiền vay' : 'Thanh toán nợ gốc',
      actions: 'Xử lý biến động', edit: 'Sửa rồi duyệt', reject: 'Bỏ qua biến động?', approve: 'Duyệt vào sổ?'
    }[review.mode]} onClose={() => open(null)}>
      {error && <p className="text-sm text-expense mb-3" role="alert">{error}</p>}
      {item && <div className="p-3 rounded-xl bg-surface-raised mb-3"><BankSummary item={item} /></div>}
      {item && review.mode === 'actions' && <div className="grid gap-2">
        <Button onClick={() => open({ mode: 'loan', item })}><HandCoins size={18} />{item.kind === 'income' ? 'Ghi khoản vay mới' : 'Trả nợ theo khoản vay'}</Button>
        <Button onClick={() => open({ mode: 'edit', item })}><Pencil size={18} />Sửa rồi duyệt</Button>
        <Button onClick={() => open({ mode: 'reject', targets: [item] })}><X size={18} />Bỏ qua</Button>
        <Button variant="primary" onClick={() => open({ mode: 'approve', targets: [item] })}><Check size={18} />Duyệt</Button>
      </div>}
      {item && review.mode === 'edit' && <EditForm busy={busy} categories={categories} item={item} submit={changes => void process([item], 'approve', changes)} />}
      {item && review.mode === 'loan' && <LoanSecurityGate>
        <BankLoanApproval busy={busy} item={item} approve={(lender, purpose, origin) => void process([item], 'loan', undefined, { lender, purpose, origin })} />
      </LoanSecurityGate>}
      {decision && <div className="space-y-4">
        {decision.targets.map(row => <BankSummary key={row.id} item={row} />)}
        <Button className="w-full" variant={decision.mode === 'reject' ? 'danger' : 'primary'} disabled={busy}
          onClick={() => void process(decision.targets, decision.mode)}>
          {busy ? 'Đang xử lý…' : `${decision.mode === 'reject' ? 'Bỏ qua' : 'Duyệt vào sổ'} · ${decision.targets.length} mục`}
        </Button>
      </div>}
    </LoanDialog>}
  </section>
}
