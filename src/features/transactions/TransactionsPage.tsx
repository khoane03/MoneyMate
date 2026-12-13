import { fetchCashflow } from '../../shared/lib/cashflow'
import { currentMonth, monthBounds, flowTotals, groupDays, suggestions } from './ledgerMonth'
import { MonthControl } from './MonthControl'
import { LenderField } from '../loans/LenderField'
import { CalendarDays, Tags, Wallet, NotebookPen, HandCoins, Landmark, Search } from 'lucide-react'
import { Button, Checkbox, IconButton, Button as CommonButton, Input as CommonInput, Dropdown as CommonDropdown } from '../../shared/ui/Controls'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Pencil, Plus, ReceiptText, Trash2, X } from 'lucide-react'
import { useSearchParams, useLocation } from 'react-router-dom'
import { z } from 'zod'
import { supabase } from '../../shared/lib/supabase'
import { formatVnd, normalizeVndInput, parseVnd } from '../../shared/lib/money'
import { calculateLoanRemaining, groupLoansByLender, loanLenderGroupKey } from '../../shared/lib/loanBalances'
import { isIncomeKind, isSpendingKind } from '../../shared/lib/spending'
import { formatDate } from '../../shared/lib/dateFormat'
import { fetchAllPages } from '../../shared/lib/pagination'
import { createUuid } from '../../shared/lib/uuid'
import { LoadingModal } from '../../shared/ui/LoadingModal'
import { AmountInWords } from '../../shared/ui/AmountInWords'
import { ReceiptAutofill } from '../../shared/ui/ReceiptAutofill'
import { ImageViewer } from '../../shared/ui/ImageViewer'
import { deletePrivateImage, getPrivateImageUrl, uploadPrivateImage } from '../../shared/lib/privateMedia'
import { updatePersonalTransaction, deletePersonalTransaction } from '../../shared/lib/transactionActions'
import { showToast } from '../../shared/ui/toast'
import { BankInbox, type InboundBankTransaction } from './BankInbox'

type Category = { id: string; name: string; kind: 'income' | 'expense' }
type LoanContact = { connection_id: string; user_id: string; display_name: string }
type Transaction = {
  id: string
  kind: string
  amount_bigint: string
  occurred_at: string
  created_at: string
  accounting_date: string
  note: string
  category_id: string | null
  loan_lender_name?: string | null
  loan_purpose?: string | null
  include_in_income?: boolean | null
  transfer_id?: string | null
  bankOutflow?: boolean
  projectedIncome?: boolean
  evidence_url?: string | null
}
type LoanLedgerRow = Pick<Transaction, 'id' | 'kind' | 'amount_bigint' | 'accounting_date' | 'note'> & {
  affects_outstanding: boolean
  affects_wallet: boolean
  loan_lender_name: string | null
  loan_purpose: string | null
  loan_origin_transaction_id: string | null
  loan_connection_id: string | null
  loan_counterparty_id: string | null
}

const schema = z.object({
  kind: z.enum(['income', 'expense', 'borrowed_funds', 'loan_principal_payment']),
  amount: z.string().regex(/^(0|[1-9]\d{0,18})$/),
  date: z.string().date(),
  categoryId: z.string(),
  note: z.string().max(1000)
})

const kindLabels: Record<string, string> = {
  income: 'Thu nhập',
  expense: 'Chi tiêu',
  borrowed_funds: 'Vay',
  loan_principal_payment: 'Trả nợ',
  loan_repayment_received: 'Nhận trả nợ',
  settlement_payment: 'Trả công nợ'
}

type FilterTab = 'all' | 'expense' | 'income'
function AmountHints({ value, choose }: { value: string; choose: (next: string) => void }) {
  const amounts = suggestions(value)
  return amounts.length ? <div className="amount-hints" role="group" aria-label="Gợi ý số tiền">
    {amounts.map(amount => <button key={amount.toString()} type="button" onClick={() => choose(String(amount))}>
      {formatVnd(amount)}
    </button>)}
  </div> : null
}

function FlowFigures({ rows }: { rows: Transaction[] }) {
  const summary = flowTotals(rows)
  return <div className="flow-figures">
    <span>{rows.length} giao dịch</span>
    {summary.incomeCount > 0 && <span className="text-income"><ArrowDownLeft size={15} /> Thu {formatVnd(summary.income)}</span>}
    {summary.expenseCount > 0 && <span className="text-expense"><ArrowUpRight size={15} /> Chi {formatVnd(summary.expense)}</span>}
  </div>
}

export function TransactionsPage({ composerOnly = false, onClose, onSaved }: { composerOnly?: boolean; onClose?: () => void; onSaved?: (message: string) => void } = {}) {
  const sheetRef = useRef<HTMLDivElement>(null)
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [idempotencyKey, setIdempotencyKey] = useState(() => createUuid())
  const [rows, setRows] = useState<Transaction[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loanContacts, setLoanContacts] = useState<LoanContact[]>([])
  const [loanRows, setLoanRows] = useState<LoanLedgerRow[]>([])
  const [loading, setLoading] = useState(true)
  const request = useRef(0)
  const [query, setQuery] = useState('')
  const [month, setMonth] = useState(() => {
    const param = searchParams.get('month')
    return param && /^\d{4}-(0[1-9]|1[0-2])$/.test(param) && param >= '0001-01' && param <= currentMonth() ? param : currentMonth()
  })
  const [showForm, setShowForm] = useState(false)
  const [filterTab, setFilterTab] = useState<FilterTab>(() => searchParams.get('filter') === 'expense' ? 'expense' : searchParams.get('filter') === 'income' ? 'income' : 'all')
  const [categoryFilter, setCategoryFilter] = useState('')

  const [kind, setKind] = useState<'income' | 'expense' | 'borrowed_funds' | 'loan_principal_payment'>('expense')
  const [affectsOutstanding, setAffectsOutstanding] = useState(true)
  const [includeInIncome, setIncludeInIncome] = useState(false)
  const [loanContact, setLoanContact] = useState('')
  const [loanOriginId, setLoanOriginId] = useState('')
  const [loanLenderChoice, setLoanLenderChoice] = useState('')
  const [loanLender, setLoanLender] = useState('')
  const [loanPurpose, setLoanPurpose] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
  )
  const [categoryId, setCategoryId] = useState('')
  const [note, setNote] = useState('')
  const [evidenceImage, setEvidenceImage] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editingRow, setEditingRow] = useState<Transaction | null>(null)
  const [editKind, setEditKind] = useState('expense')
  const [editAmount, setEditAmount] = useState('')
  const [editDate, setEditDate] = useState('')
  const [editCategoryId, setEditCategoryId] = useState('')
  const [editNote, setEditNote] = useState('')
  const [editLender, setEditLender] = useState('')
  const [editPurpose, setEditPurpose] = useState('')
  const [editIncludeInIncome, setEditIncludeInIncome] = useState(false)
  const [editBusy, setEditBusy] = useState(false)
  const [editError, setEditError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [inboundItems, setInboundItems] = useState<InboundBankTransaction[]>([])

  function openEdit(row: Transaction) {
    setEditingRow(row)
    setEditKind(row.kind)
    setEditAmount(String(row.amount_bigint ?? ''))
    setEditDate(row.accounting_date)
    setEditCategoryId(row.category_id ?? '')
    setEditNote(row.note ?? '')
    setEditLender(row.loan_lender_name ?? '')
    setEditPurpose(row.loan_purpose ?? '')
    setEditIncludeInIncome(Boolean(row.include_in_income))
    setEditError('')
    setConfirmDelete(false)
  }

  async function handleUpdateTransaction(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingRow) return
    setEditError('')
    let parsedAmount: string
    try {
      const value = parseVnd(String(editAmount ?? ''))
      if (value <= 0n) throw new Error()
      parsedAmount = value.toString()
    } catch {
      setEditError('Số tiền không hợp lệ.')
      return
    }
    const targetRow = editingRow
    const nextKind = ['income', 'expense'].includes(targetRow.kind) ? editKind : targetRow.kind
    const nextCategoryId = ['income', 'expense'].includes(nextKind) ? (editCategoryId || null) : null
    const nextNote = editNote.trim()
    const nextIncludeInIncome = nextKind === 'borrowed_funds' ? editIncludeInIncome : false

    setEditBusy(true)
    try {
      await updatePersonalTransaction({
        id: targetRow.id,
        kind: nextKind,
        amount: parsedAmount,
        date: editDate,
        categoryId: nextCategoryId,
        clearCategory: !nextCategoryId,
        note: nextNote,
        loanLenderName: editLender.trim() || null,
        loanPurpose: editPurpose.trim() || null,
        includeInIncome: nextKind === 'borrowed_funds' ? editIncludeInIncome : undefined,
      })
      // Optimistic update without page reload
      setRows(current => current.map(row => row.id === targetRow.id ? {
        ...row,
        kind: nextKind,
        amount_bigint: parsedAmount,
        accounting_date: editDate,
        category_id: nextCategoryId,
        note: nextNote,
        loan_lender_name: editLender.trim() || null,
        loan_purpose: editPurpose.trim() || null,
        include_in_income: nextIncludeInIncome,
      } : row))
      setEditingRow(null)
      showToast('Đã cập nhật giao dịch thành công.', 'success')
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Không thể cập nhật giao dịch.')
    } finally {
      setEditBusy(false)
    }
  }

  async function handleDeleteTransaction() {
    if (!editingRow) return
    const targetId = editingRow.id
    const snapshot = rows
    setEditBusy(true)
    setEditError('')
    // Optimistic removal without page reload
    setRows(current => current.filter(row => row.id !== targetId))
    setEditingRow(null)
    try {
      await deletePersonalTransaction(targetId)
      showToast('Đã xóa giao dịch thành công.', 'success')
    } catch (err) {
      setRows(snapshot)
      showToast(err instanceof Error ? err.message : 'Không thể xóa giao dịch.', 'error')
    } finally {
      setEditBusy(false)
    }
  }
  useEffect(() => {
    if (!showForm && !editingRow) return
    const previous = document.activeElement as HTMLElement | null
    const sheet = sheetRef.current
    const focusable = () => Array.from(sheet?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled):not([type="file"]), select:not(:disabled), a[href], textarea:not(:disabled)') ?? []).filter(node => node.tabIndex >= 0 && node.getClientRects().length > 0)
    focusable()[0]?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy && !editBusy) {
        if (editingRow) setEditingRow(null)
        else { setShowForm(false); onClose?.() }
      }
      if (event.key === 'Tab') {
        const nodes = focusable()
        const first = nodes[0], last = nodes.at(-1)
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    sheet?.addEventListener('keydown', onKey)
    return () => { sheet?.removeEventListener('keydown', onKey); if (previous?.isConnected) previous.focus() }
  }, [showForm, editingRow, busy, editBusy, onClose])

  const selectedRepaymentLoan = loanRows.find(row => row.id === loanOriginId && row.kind === 'borrowed_funds')
  const repaymentChoices = useMemo(() => loanRows
    .filter(row => row.kind === 'borrowed_funds' && row.affects_outstanding && row.loan_lender_name && row.loan_purpose)
    .map(loan => {
      return { ...loan, remaining: calculateLoanRemaining(loan.id, loan.amount_bigint, loanRows) }
    })
    .filter(loan => loan.remaining > 0n), [loanRows])
  const repaymentGroups = useMemo(() => groupLoansByLender(repaymentChoices), [repaymentChoices])
  const selectedRepaymentGroup = repaymentGroups.find(group => group.key === loanLenderChoice)
  useEffect(() => {
    const selectedLoan = repaymentChoices.find(row => row.id === loanOriginId)
    if (selectedLoan) setLoanLenderChoice(loanLenderGroupKey(selectedLoan.loan_lender_name, selectedLoan.id))
    else if (!loading && loanOriginId) setLoanOriginId('')
  }, [loanOriginId, loading, repaymentChoices])

  const refresh = useCallback(async () => {
    if (!supabase) {
      setLoading(false)
      return
    }
    const client = supabase
    const id = ++request.current
    setLoading(true)
    setError('')
    const [tx, c, contacts, loanTransactions, inbound] = await Promise.all([
      composerOnly ? Promise.resolve({ data: [], error: null }) : fetchCashflow(...monthBounds(month)),
      fetchAllPages((from, to) => client.from('categories').select('id,name,kind')
        .order('kind').order('name').order('id').range(from, to)),
      fetchAllPages((from, to) => client.from('connection_members').select('connection_id,user_id,display_name')
        .order('display_name').order('user_id').range(from, to)),
      fetchAllPages((from, to) => client.from('transactions')
        .select('id,kind,amount_bigint::text,accounting_date,note,affects_outstanding,affects_wallet,loan_lender_name,loan_purpose,loan_origin_transaction_id,loan_connection_id,loan_counterparty_id')
        .in('kind', ['borrowed_funds', 'loan_principal_payment'])
        .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
      fetchAllPages((from, to) => client.from('inbound_bank_transactions')
        .select('id,bank_code,account_number_hint,raw_message,amount_bigint::text,kind,description,occurred_at,status,suggested_wallet_id,suggested_category_id,matched_transaction_id,created_at')
        .eq('status', 'pending')
        .order('occurred_at', { ascending: false }).range(from, to))
    ])
    if (id !== request.current) return
    if (tx.error || c.error || loanTransactions.error) {
      setRows([])
      setError('Không tải được dữ liệu. Kiểm tra kết nối và thử lại.')
    } else {
      const transactionRows = (tx.data ?? []) as Transaction[]
      const attachable = transactionRows.filter(row => !row.bankOutflow && !row.projectedIncome)
      for (let i = 0; i < attachable.length; i += 50) {
        const batch = attachable.slice(i, i + 50)
        const evidence = await client.from('transaction_evidence').select('transaction_id,storage_path').in('transaction_id', batch.map(row => row.id))
        if (id !== request.current) return
        if (!evidence.error) await Promise.all((evidence.data ?? []).map(async item => {
          const row = batch.find(entry => entry.id === item.transaction_id)
          if (row) row.evidence_url = await getPrivateImageUrl(item.storage_path, 1800).catch(() => null)
        }))
      }
      if (id !== request.current) return
      setRows(transactionRows)
      setCategories((c.data ?? []) as Category[])
      setLoanRows((loanTransactions.data ?? []) as LoanLedgerRow[])
      setInboundItems((inbound.data ?? []) as InboundBankTransaction[])
      const ownId = (await client.auth.getUser()).data.user?.id
      if (id !== request.current) return
      setLoanContacts(((contacts.data ?? []) as LoanContact[]).filter(contact => contact.user_id !== ownId))
    }
    setLoading(false)
  }, [month, composerOnly])

  useEffect(() => {
    const update = () => { void refresh() }
    update()
    window.addEventListener('moneymate:financial-change', update)
    return () => {
      window.removeEventListener('moneymate:financial-change', update)
    }
  }, [refresh])

  const openForm = useCallback(() => {
    setError('')
    setIdempotencyKey(createUuid())
    setAffectsOutstanding(true)
    setLoanOriginId('')
    setLoanLenderChoice('')
    setLoanLender('')
    setLoanPurpose('')
    setEvidenceImage(null)
    setShowForm(true)
  }, [])

  useEffect(() => {
    if (!showForm) setError('')
  }, [showForm])

  // Handle URL query trigger (?action=new)
  useEffect(() => {
    const action = searchParams.get('action')
    const requestedKind = searchParams.get('kind')
    if (action === 'new') {
      openForm()
      if (requestedKind === 'income' || requestedKind === 'expense' || requestedKind === 'borrowed_funds' || requestedKind === 'loan_principal_payment') setKind(requestedKind)
      const requestedLoanId = searchParams.get('loanId')
      if (requestedLoanId) setLoanOriginId(requestedLoanId)
      const state = location.state as { loanLenderPrefill?: unknown } | null
      if (requestedKind === 'borrowed_funds' && typeof state?.loanLenderPrefill === 'string') {
        setLoanLender(state.loanLenderPrefill)
      }
      searchParams.delete('action')
      searchParams.delete('kind')
      searchParams.delete('historical')
      searchParams.delete('loanId')
      setSearchParams(searchParams, { replace: true, state: location.state })
    }
  }, [searchParams, openForm, setSearchParams, location.state])

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const isLoan = ['borrowed_funds', 'loan_principal_payment'].includes(kind)
    const originLoan = loanRows.find(row => row.id === loanOriginId && row.kind === 'borrowed_funds')
    const normalizedLender = kind === 'loan_principal_payment' ? (originLoan?.loan_lender_name ?? '') : loanLender.trim()
    const normalizedPurpose = kind === 'loan_principal_payment' ? (originLoan?.loan_purpose ?? '') : loanPurpose.trim()
    const parsed = schema.safeParse({ kind, amount, date, categoryId, note })
    if (!parsed.success) {
      setError('Kiểm tra ngày và số tiền. Số tiền phải là số nguyên đồng dương.')
      return
    }
    try {
      if (parseVnd(parsed.data.amount) <= 0n) throw new Error()
    } catch {
      setError('Số tiền phải lớn hơn 0 và nằm trong giới hạn lưu trữ.')
      return
    }
    if (!supabase) {
      setError('Cần cấu hình dịch vụ để lưu giao dịch.')
      return
    }
    if (isLoan && (!normalizedLender || !normalizedPurpose)) {
      setError('Nhập người cho vay và khoản vay để dễ theo dõi.');
      return
    }
    if (kind === 'loan_principal_payment' && !originLoan) {
      setError('Chọn khoản vay cần thanh toán.');
      return
    }
    if (kind === 'loan_principal_payment' && affectsOutstanding && originLoan) {
      const remaining = calculateLoanRemaining(originLoan.id, originLoan.amount_bigint, loanRows)
      if (parseVnd(parsed.data.amount) > remaining) {
        setError('Số tiền trả vượt quá số dư còn lại của khoản vay này.')
        return
      }
    }
    if (evidenceImage && (!['image/jpeg', 'image/png', 'image/webp'].includes(evidenceImage.type) || evidenceImage.size > 15 * 1024 * 1024)) {
      setError('Ảnh minh chứng cần là JPG, PNG hoặc WebP và không quá 15 MB.')
      return
    }
    setBusy(true)
    const [loanConnectionId, loanCounterpartyId] = kind === 'loan_principal_payment'
      ? [originLoan?.loan_connection_id ?? null, originLoan?.loan_counterparty_id ?? null]
      : loanContact ? loanContact.split(':') : [null, null]
    const occurredAt = new Date(`${parsed.data.date}T12:00:00+07:00`).toISOString()
    const { data: savedEntry, error: saveError } = await supabase.rpc('create_personal_transaction', {
      p_wallet_id: null,
      p_kind: parsed.data.kind,
      p_amount_bigint: parsed.data.amount,
      p_occurred_at: occurredAt,
      p_accounting_date: parsed.data.date,
      p_category_id: isLoan ? null : parsed.data.categoryId || null,
      p_note: parsed.data.note,
      p_idempotency_key: idempotencyKey,
      p_affects_outstanding: ['borrowed_funds', 'loan_principal_payment'].includes(parsed.data.kind) ? affectsOutstanding : false,
      p_loan_connection_id: isLoan ? loanConnectionId : null,
      p_loan_counterparty_id: isLoan ? loanCounterpartyId : null,
      p_loan_lender_name: isLoan ? normalizedLender : null,
      p_loan_purpose: isLoan ? normalizedPurpose : null,
      p_affects_wallet: false,
      p_loan_origin_transaction_id: kind === 'loan_principal_payment' ? loanOriginId : null,
      p_share_with_counterparty: isLoan && (kind === 'borrowed_funds' ? Boolean(loanContact) : Boolean(originLoan?.loan_connection_id)),
      p_include_in_income: kind === 'borrowed_funds' ? includeInIncome : false
    })
    if (saveError) {
      setError(saveError.message.includes('repayment exceeds remaining loan balance')
        ? 'Số tiền trả vượt dư nợ còn lại. Tải lại sổ vay để cập nhật số mới nhất.'
        : saveError.message.includes('loan unavailable for repayment')
          ? 'Khoản vay này không còn trong danh sách trả nợ. Tải lại rồi chọn khoản khác.'
          : 'Không thể lưu giao dịch. Kiểm tra danh mục và quyền truy cập.')
    } else {
      let savedMessage = 'Đã lưu giao dịch.'
      const result = savedEntry as { id?: string; status?: string } | null
      if (evidenceImage && result?.id) {
        const userId = (await supabase.auth.getUser()).data.user?.id
        if (userId) {
          let path: string | null = null
          try {
            path = await uploadPrivateImage(evidenceImage, result.status === 'pending' ? 'loan-evidence' : 'transaction-evidence')
            const evidenceResult = result.status === 'pending'
              ? await supabase.from('shared_loan_payment_evidence').insert({ shared_payment_id: result.id, owner_id: userId, storage_path: path })
              : await supabase.from('transaction_evidence').insert({ transaction_id: result.id, owner_id: userId, storage_path: path })
            if (evidenceResult.error) throw evidenceResult.error
          } catch {
            if (path) await deletePrivateImage(path).catch(() => undefined)
            savedMessage = 'Đã lưu giao dịch, nhưng ảnh minh chứng chưa tải lên được.'
          }
        }
      }
      if (kind === 'loan_principal_payment' && result?.status === 'pending') {
        savedMessage = `Đã gửi yêu cầu trả nợ. Dư nợ sẽ cập nhật sau khi bên cho vay xác nhận.${savedMessage.includes('ảnh minh chứng') ? ' Ảnh minh chứng chưa tải lên được.' : ''}`
      }
      setIdempotencyKey(createUuid())
      setShowForm(false)
      setAmount('')
      setNote('')
      setEvidenceImage(null)
      setLoanLender('')
      setLoanPurpose('')
      setLoanOriginId('')
      setIncludeInIncome(false)
      if (onSaved) onSaved(savedMessage)
      else {
        showToast(savedMessage, 'success')
        await refresh()
      }
    }
    setBusy(false)
  }

  const filteredRows = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('vi')
    let list = rows.filter(row => row.accounting_date.startsWith(month) && (!term ||
      [row.note, row.loan_lender_name, row.loan_purpose, kindLabels[row.kind], row.amount_bigint,
        formatVnd(row.amount_bigint), categories.find(c => c.id === row.category_id)?.name]
        .some(value => value?.toLocaleLowerCase('vi').includes(term))))
    if (filterTab === 'expense') list = list.filter(r => isSpendingKind(r.kind))
    else if (filterTab === 'income') list = list.filter(r => isIncomeKind(r.kind, r.include_in_income))
    if (categoryFilter === '__uncategorized__') {
      list = list.filter(r => !r.category_id && !['borrowed_funds', 'loan_principal_payment'].includes(r.kind))
    } else if (categoryFilter) {
      list = list.filter(r => r.category_id === categoryFilter)
    }
    return list
  }, [rows, filterTab, categoryFilter, query, month, categories])
  const days = useMemo(() => groupDays(filteredRows), [filteredRows])

  const filterCategories = useMemo(() => {
    if (filterTab === 'expense') return categories.filter(c => c.kind === 'expense')
    if (filterTab === 'income') return categories.filter(c => c.kind === 'income')
    return categories
  }, [categories, filterTab])

  return (
    <section className={`ledger-page space-y-6 max-w-5xl mx-auto pb-12${composerOnly ? " transaction-composer-only" : ""}`} aria-labelledby="tx-page-title">
      <LoadingModal message="Đang tải dữ liệu giao dịch…" show={loading} />
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-border/40">
        <div>
          <p className="text-[11px] font-bold tracking-widest uppercase text-accent">SỔ TAY TÀI CHÍNH</p>
          <h1 id="tx-page-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight mt-0.5">
            Giao dịch
          </h1>
          <p className="text-sm text-muted mt-1">Ghi chép, tìm kiếm và chỉnh sửa các khoản thu chi của bạn.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          <Button
            type="button"
            variant="primary"
            onClick={() => openForm()}
            aria-label="Thêm giao dịch"
            title="Thêm giao dịch"
          >
            <Plus size={18} />
            <span>Thêm giao dịch</span>
          </Button>
        </div>
      </header>

      {error && !showForm && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm flex items-center justify-between gap-3" role="alert">
          <span>{error}</span>
          <Button variant="secondary" type="button" onClick={() => void refresh()}>
            Thử lại
          </Button>
        </div>
      )}

      {composerOnly && !showForm && <Button type="button" variant="secondary" onClick={onClose}>Đóng biểu mẫu</Button>}

      {/* Inbound Bank Notification Inbox */}
      {!composerOnly && (
        <BankInbox
          items={inboundItems}
          categories={categories}
          onRefresh={refresh}
        />
      )}

      {!composerOnly && <div className="ledger-controls">
        <MonthControl value={month} onChange={setMonth} />
        <label className="ledger-search">
          <Search size={18} />
          <input type="search" aria-label="Tìm giao dịch" placeholder="Tìm nội dung hoặc số tiền" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
      </div>}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="segmented-filter-bar flex-1 p-1.5 rounded-2xl bg-surface border border-border/80 shadow-xs flex items-center gap-1.5 overflow-x-auto" role="tablist" aria-label="Bộ lọc loại giao dịch">
          <button
            type="button"
            role="tab"
            aria-selected={filterTab === 'all'}
            className={`flex-1 min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-200 text-center whitespace-nowrap cursor-pointer active:scale-[0.98] ${
              filterTab === 'all'
                ? 'bg-accent text-white shadow-sm font-bold'
                : 'text-muted hover:text-text hover:bg-surface-raised'
            }`}
            onClick={() => setFilterTab('all')}
          >
            Tất cả
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterTab === 'expense'}
            className={`flex-1 min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-200 text-center whitespace-nowrap cursor-pointer active:scale-[0.98] ${
              filterTab === 'expense'
                ? 'bg-expense text-white shadow-sm font-bold'
                : 'text-muted hover:text-text hover:bg-surface-raised'
            }`}
            onClick={() => { setFilterTab('expense'); setCategoryFilter('') }}
          >
            Chi tiêu
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterTab === 'income'}
            className={`flex-1 min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-200 text-center whitespace-nowrap cursor-pointer active:scale-[0.98] ${
              filterTab === 'income'
                ? 'bg-income text-white shadow-sm font-bold'
                : 'text-muted hover:text-text hover:bg-surface-raised'
            }`}
            onClick={() => { setFilterTab('income'); setCategoryFilter('') }}
          >
            Thu nhập
          </button>
        </div>

        <div className="w-full sm:w-56 shrink-0">
          <CommonDropdown
            id="tx-category-filter"
            aria-label="Lọc theo danh mục"
            value={categoryFilter}
            onChange={event => setCategoryFilter(event.target.value)}
          >
            <option value="">Tất cả danh mục</option>
            <option value="__uncategorized__">Khác</option>
            {filterCategories.map(category => (
              <option key={category.id} value={category.id}>
                {filterTab === 'all'
                  ? `${category.name} (${category.kind === 'income' ? 'Thu' : 'Chi'})`
                  : category.name}
              </option>
            ))}
          </CommonDropdown>
        </div>
      </div>

      {!composerOnly && !loading && !error && <section className="ledger-totals" aria-live="polite">
        <h2>Tổng theo bộ lọc</h2>
        <FlowFigures rows={filteredRows} />
      </section>}
      {showForm && (
        <div className="modal-backdrop fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => { if (!busy) { setShowForm(false); onClose?.() } }}>
          <div
            ref={sheetRef}
            className="bottom-sheet-modal w-full sm:max-w-lg bg-surface rounded-t-3xl sm:rounded-3xl border border-border/80 shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="form-sheet-title"
          >
            <div className="flex items-center justify-between pb-2 border-b border-border/40">
              <h2 id="form-sheet-title" className="text-lg font-bold text-text">
                Giao dịch mới
              </h2>
              <IconButton
                type="button"
                label="Đóng biểu mẫu"
                onClick={() => { if (!busy) { setShowForm(false); onClose?.() } }}
              >
                <X size={18} />
              </IconButton>
            </div>

              <form className="space-y-4" onSubmit={save}>
                <ReceiptAutofill label="Chụp ảnh để tự điền và đính kèm" onImageSelected={setEvidenceImage} onApply={(suggestion) => {
                  setIdempotencyKey(createUuid())
                  if (suggestion.merchant) {
                    if (kind === 'borrowed_funds') setLoanPurpose(suggestion.merchant)
                    else setNote(suggestion.merchant)
                  }
                  if (suggestion.total) setAmount(suggestion.total)
                  if (suggestion.accountingDate) setDate(suggestion.accountingDate)
                }} />
                <div className="kind-selector-grid grid grid-cols-2 sm:grid-cols-4 gap-2 p-1.5 rounded-2xl bg-surface-raised border border-border/80">
                  <button type="button" className={`kind-option min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer active:scale-[0.97] ${kind === 'expense' ? 'bg-expense text-white shadow-sm' : 'text-muted hover:text-text hover:bg-surface'}`} onClick={() => { setIdempotencyKey(createUuid()); setKind('expense'); setCategoryId(''); setIncludeInIncome(false); setLoanOriginId(''); setLoanLender(''); setLoanPurpose('') }}><ArrowUpRight size={16} />Chi tiêu</button>
                  <button type="button" className={`kind-option min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer active:scale-[0.97] ${kind === 'income' ? 'bg-income text-white shadow-sm' : 'text-muted hover:text-text hover:bg-surface'}`} onClick={() => { setIdempotencyKey(createUuid()); setKind('income'); setCategoryId(''); setIncludeInIncome(false); setLoanOriginId(''); setLoanLender(''); setLoanPurpose('') }}><ArrowDownLeft size={16} />Thu nhập</button>
                  <button type="button" className={`kind-option min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer active:scale-[0.97] ${kind === 'borrowed_funds' ? 'bg-accent text-white shadow-sm' : 'text-muted hover:text-text hover:bg-surface'}`} onClick={() => { setIdempotencyKey(createUuid()); setAffectsOutstanding(true); setIncludeInIncome(false); setCategoryId(''); setKind('borrowed_funds'); setLoanContact(''); setLoanOriginId(''); setLoanLenderChoice(''); setLoanLender(''); setLoanPurpose('') }}><HandCoins size={16} />Vay</button>
                  <button type="button" className={`kind-option min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer active:scale-[0.97] ${kind === 'loan_principal_payment' ? 'bg-accent text-white shadow-sm' : 'text-muted hover:text-text hover:bg-surface'}`} onClick={() => { setIdempotencyKey(createUuid()); setAffectsOutstanding(true); setIncludeInIncome(false); setCategoryId(''); setKind('loan_principal_payment'); setLoanContact(''); setLoanOriginId(''); setLoanLenderChoice(''); setLoanLender(''); setLoanPurpose('') }}><Landmark size={16} />Trả nợ</button>
                </div>

                {kind === 'borrowed_funds' && (
                  <div className="space-y-2.5">
                    <Checkbox
                      checked={affectsOutstanding}
                      disabled={Boolean(loanContact)}
                      onChange={event => { setIdempotencyKey(createUuid()); setAffectsOutstanding(event.target.checked) }}
                      label="Cộng khoản này vào tổng dư nợ"
                      description="Ghi nhận số tiền này vào tổng nợ đang theo dõi."
                    />
                    <Checkbox
                      checked={includeInIncome}
                      onChange={event => { setIdempotencyKey(createUuid()); setIncludeInIncome(event.target.checked) }}
                      label="Cộng khoản này vào khoản thu"
                      description="Bật nếu muốn tính số tiền vay này vào tổng thu nhập."
                    />
                  </div>
                )}
                {kind === 'loan_principal_payment' && (
                  <Checkbox
                    checked={affectsOutstanding}
                    onChange={event => { setIdempotencyKey(createUuid()); setAffectsOutstanding(event.target.checked) }}
                    label="Trừ khoản này khỏi tổng dư nợ"
                    description="Khoản trả nợ này luôn được tính vào tổng chi tiêu."
                  />
                )}
                {kind === 'borrowed_funds' && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <LenderField value={loanLender} names={loanRows.map(row => row.loan_lender_name ?? '')}
                    onChange={name => { setIdempotencyKey(createUuid()); setLoanLender(name) }} />
                  <div className="space-y-1"><label htmlFor="tx-loan-purpose" className="text-xs font-semibold text-text/80">Vay khoản gì?</label><CommonInput id="tx-loan-purpose" value={loanPurpose} onChange={event => { setIdempotencyKey(createUuid()); setLoanPurpose(event.target.value) }} placeholder="Ví dụ: Mua xe máy" maxLength={240} required /></div>
                </div>}
                {kind === 'loan_principal_payment' && <div className="space-y-3">
                  <div className="space-y-1"><label htmlFor="tx-loan-lender-group" className="text-xs font-semibold text-text/80">Người cho vay</label><CommonDropdown id="tx-loan-lender-group" value={loanLenderChoice} onChange={event => { setIdempotencyKey(createUuid()); setLoanLenderChoice(event.target.value); setLoanOriginId('') }} required><option value="">Chọn người cho vay</option>{repaymentGroups.map(group => {
                    const remaining = group.loans.reduce((sum, loan) => sum + loan.remaining, 0n)
                    return <option key={group.key} value={group.key}>{group.lenderName} · {group.loans.length} khoản · còn {formatVnd(remaining.toString())}</option>
                  })}</CommonDropdown></div>
                  <div className="space-y-1"><label htmlFor="tx-loan-origin" className="text-xs font-semibold text-text/80">Khoản vay chi tiết</label><CommonDropdown id="tx-loan-origin" value={loanOriginId} onChange={event => { setIdempotencyKey(createUuid()); setLoanOriginId(event.target.value) }} required disabled={!selectedRepaymentGroup}><option value="">Chọn khoản vay cần trả</option>{selectedRepaymentGroup?.loans.map(loan => <option key={loan.id} value={loan.id}>{loan.loan_purpose} · {formatDate(loan.accounting_date)} · còn {formatVnd(loan.remaining.toString())}</option>)}</CommonDropdown>{repaymentChoices.length === 0 ? <small className="text-[11px] text-muted">Chưa có khoản vay còn dư nợ. Thêm khoản vay trước để ghi nhận thanh toán.</small> : <small className="text-[11px] text-muted">Chọn đúng khoản vay chi tiết; khoản trả sẽ được ghi vào dư nợ của khoản đó.</small>}</div>
                </div>}
                {kind === 'borrowed_funds' && loanContacts.length > 0 && <div className="space-y-1"><label htmlFor="tx-loan-contact" className="text-xs font-semibold text-text/80">Chia sẻ khoản vay với</label><CommonDropdown id="tx-loan-contact" value={loanContact} onChange={event => { setIdempotencyKey(createUuid()); setLoanContact(event.target.value); if (event.target.value) setAffectsOutstanding(true) }}><option value="">Chỉ mình tôi</option>{loanContacts.map(contact => <option key={`${contact.connection_id}:${contact.user_id}`} value={`${contact.connection_id}:${contact.user_id}`}>{contact.display_name}</option>)}</CommonDropdown><small className="text-[11px] text-muted">{loanContact ? 'Người này sẽ thấy người cho vay, mục đích, số tiền và các lần trả của khoản vay. Ví và giao dịch riêng không được chia sẻ.' : 'Chọn một người để cùng theo dõi khoản vay và các lần trả.'}</small></div>}
                {kind === 'loan_principal_payment' && selectedRepaymentLoan?.loan_connection_id && <p className="text-xs text-muted" role="status">Khoản trả này sẽ tiếp tục được chia sẻ với {loanContacts.find(contact => contact.connection_id === selectedRepaymentLoan.loan_connection_id && contact.user_id === selectedRepaymentLoan.loan_counterparty_id)?.display_name ?? 'người kết nối'}.</p>}

                <div className="field-group">
                  <label htmlFor="tx-amount"><Wallet size={16} /> Số tiền (₫)</label>
                  <CommonInput
                    id="tx-amount" aria-describedby="tx-amount-words" maxLength={19}
                    className="big-amount-input"
                    inputMode="numeric"
                    placeholder="0 ₫"
                    value={amount}
                    onChange={event => {
                      setIdempotencyKey(createUuid())
                      setAmount(normalizeVndInput(event.target.value))
                    }}
                    required
                    autoFocus
                  />
                  {amount && (
                    <small className="amount-preview-label">{formatVnd(amount)}</small>
                  )}
                  <AmountInWords id="tx-amount" value={amount} />
                  <AmountHints value={amount} choose={value => { setIdempotencyKey(createUuid()); setAmount(value) }} />
                </div>

                <div className="field-group">
                  <label htmlFor="tx-date"><CalendarDays size={16} /> Ngày ghi sổ</label>
                  <CommonInput
                    id="tx-date"
                    type="date"
                    value={date}
                    onChange={event => {
                      setIdempotencyKey(createUuid())
                      setDate(event.target.value)
                    }}
                    required
                  />
                </div>

                {!['borrowed_funds', 'loan_principal_payment'].includes(kind) && <div className="field-group">
                  <label htmlFor="tx-category"><Tags size={16} /> Danh mục</label>
                  <CommonDropdown
                    id="tx-category"
                    value={categoryId}
                    onChange={event => {
                      setIdempotencyKey(createUuid())
                      setCategoryId(event.target.value)
                    }}
                  >
                    <option value="">Khác</option>
                    {categories
                      .filter(category => category.kind === kind)
                      .map(category => (
                        <option key={category.id} value={category.id}>
                          {category.name}
                        </option>
                      ))}
                  </CommonDropdown>
                </div>}

                <div className="field-group">
                  <label htmlFor="tx-note"><NotebookPen size={16} /> Ghi chú hoặc tên món</label>
                  <CommonInput
                    id="tx-note"
                    placeholder="Ví dụ: Ăn trưa, Đổ xăng, Tiền lương..."
                    value={note}
                    onChange={event => {
                      setIdempotencyKey(createUuid())
                      setNote(event.target.value)
                    }}
                    maxLength={1000}
                  />
                </div>

                {error && <div className="form-error" role="alert">{error}</div>}
                <div className="sheet-form-actions">
                  <CommonButton
                    className="secondary-button"
                    type="button"
                    onClick={() => { if (!busy) { setShowForm(false); onClose?.() } }}
                  >
                    Hủy
                  </CommonButton>
                  <CommonButton className="primary-button" disabled={busy}>
                    Lưu giao dịch
                  </CommonButton>
                </div>
              </form>
          </div>
        </div>
      )}

      {/* Transaction List */}
      {loading || composerOnly || error ? null : filteredRows.length === 0 ? (
        <div className="text-center py-16 px-4 rounded-3xl border border-dashed border-border/80 bg-surface/50 space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-accent/10 text-accent flex items-center justify-center mx-auto">
            <ReceiptText size={32} />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-text">Chưa có giao dịch phù hợp</h2>
            <p className="text-xs text-muted max-w-sm mx-auto">
              {rows.length === 0
                ? 'Mọi thu chi sẽ được bảo vệ riêng tư theo tài khoản của bạn.'
                : 'Không có giao dịch nào trong bộ lọc này.'}
            </p>
          </div>
          <Button
            type="button"
            variant="primary"
            onClick={() => openForm()}
            aria-label="Ghi giao dịch ngay"
            title="Ghi giao dịch ngay"
          >
            <Plus size={18} />
            <span>Ghi giao dịch ngay</span>
          </Button>
        </div>
      ) : (
        <div className="ledger-days">
          {days.map(day => <section className="ledger-day" key={day.date}>
            <header><h2><CalendarDays size={16} /> {formatDate(day.date)}</h2><FlowFigures rows={day.items} /></header>
            <ul>
          {day.items.map(row => {
            const isPositive = isIncomeKind(row.kind, row.include_in_income)
            const neutral = !isPositive && !isSpendingKind(row.kind)
            const categoryName = categories.find(c => c.id === row.category_id)?.name ?? (kindLabels[row.kind] || 'Khác')

            return (
              <li
                key={row.id}
                data-neutral={neutral} className="tx-list-item p-4 sm:p-5 rounded-2xl bg-surface border border-border/80 shadow-xs hover:shadow-md hover:border-accent/40 transition-all duration-200 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <span
                    className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                      isPositive
                        ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                        : 'bg-rose-500/10 text-rose-500 border-rose-500/20'
                    }`}
                  >
                    {neutral ? <HandCoins size={19} /> : isPositive ? (
                      <ArrowDownLeft size={19} />
                    ) : (
                      <ArrowUpRight size={19} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <strong className="text-sm sm:text-base font-bold text-text block truncate">
                      {row.note.trim() || kindLabels[row.kind] || row.kind}
                    </strong>
                    <p className="text-xs text-muted truncate">
                      {formatDate(row.accounting_date)} · {categoryName}
                    </p>
                    {row.evidence_url && (
                      <div className="pt-0.5">
                        <ImageViewer src={row.evidence_url} alt={`Ảnh minh chứng: ${row.note.trim() || kindLabels[row.kind] || 'giao dịch'}`} label="Xem ảnh minh chứng" className="text-xs text-accent font-medium hover:underline inline-flex items-center gap-1" />
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <b className={`text-sm sm:text-base font-extrabold tabular-nums ${isPositive ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {neutral ? '' : isPositive ? '+' : '−'}
                    {formatVnd(row.amount_bigint)}
                  </b>
                  {!row.bankOutflow && ['income','expense'].includes(row.kind) && <Button
                    type="button"
                    variant="secondary"
                    className="!min-h-[36px] !px-3 !py-1 !text-xs"
                    onClick={(e: React.MouseEvent) => { e.stopPropagation(); openEdit(row) }}
                    aria-label={`Sửa giao dịch ${row.note || kindLabels[row.kind] || ''}`}
                    title="Sửa giao dịch"
                  >
                    <Pencil size={13} aria-hidden="true" />
                    <span>Sửa</span>
                  </Button>}
                </div>
              </li>
            )
          })}
            </ul>
          </section>)}
        </div>
      )}

      {/* Bottom Sheet Modal for Editing Transaction */}
      {editingRow && (
        <div className="modal-backdrop" onClick={() => { if (!editBusy) setEditingRow(null) }}>
          <div
            ref={sheetRef}
            className="bottom-sheet-modal"
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-tx-sheet-title"
          >
            <div className="ledger-detail">
              <ReceiptText size={22} />
              <div><span>{kindLabels[editingRow.kind] ?? 'Giao dịch'} · {formatDate(editingRow.accounting_date)}</span>
              <strong>{formatVnd(editingRow.amount_bigint)}</strong></div>
            </div>
            <div className="sheet-header">
              <h2 id="edit-tx-sheet-title">Chỉnh sửa giao dịch</h2>
              <CommonButton
                type="button"
                className="sheet-close-btn"
                onClick={() => { if (!editBusy) setEditingRow(null) }}
                aria-label="Đóng biểu mẫu"
              >
                <X size={20} />
              </CommonButton>
            </div>

            {confirmDelete ? (
              <div className="confirm-delete-box" style={{ padding: '16px 0', textAlign: 'center' }}>
                <p style={{ fontSize: '15px', fontWeight: 600, color: 'var(--expense)' }}>
                  Xác nhận xóa giao dịch này?
                </p>
                <p style={{ fontSize: '13px', color: 'var(--muted)', margin: '8px 0 16px' }}>
                  Giao dịch {formatVnd(editingRow.amount_bigint)} sẽ bị xóa khỏi sổ thu chi. Hành động này không thể hoàn tác.
                </p>
                {editError && <div className="form-error" role="alert" style={{ marginBottom: '12px' }}>{editError}</div>}
                <div className="sheet-form-actions" style={{ justifyContent: 'center' }}>
                  <CommonButton
                    type="button"
                    className="secondary-button"
                    onClick={() => setConfirmDelete(false)}
                    disabled={editBusy}
                  >
                    Không xóa
                  </CommonButton>
                  <CommonButton
                    type="button"
                    className="modal-danger-btn primary-button"
                    onClick={() => void handleDeleteTransaction()}
                    disabled={editBusy}
                  >
                    {editBusy ? 'Đang xóa…' : 'Xóa vĩnh viễn'}
                  </CommonButton>
                </div>
              </div>
            ) : (
              <form className="sheet-form" onSubmit={event => void handleUpdateTransaction(event)}>
                {['income', 'expense'].includes(editingRow.kind) ? (
                  <div className="kind-selector-grid grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-surface-raised border border-border/80 mb-2">
                    <button
                      type="button"
                      className={`kind-option min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${editKind === 'expense' ? 'bg-expense text-white shadow-xs' : 'text-muted hover:text-text'}`}
                      onClick={() => { setEditKind('expense'); setEditCategoryId('') }}
                    >
                      Chi tiêu
                    </button>
                    <button
                      type="button"
                      className={`kind-option min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${editKind === 'income' ? 'bg-income text-white shadow-xs' : 'text-muted hover:text-text'}`}
                      onClick={() => { setEditKind('income'); setEditCategoryId('') }}
                    >
                      Thu nhập
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                    <span className={`kind-pill ${editingRow.kind.includes('income') ? 'income' : editingRow.kind.includes('loan') || editingRow.kind.includes('borrowed') ? 'loan' : 'expense'} selected`}>
                      {kindLabels[editingRow.kind] ?? editingRow.kind}
                    </span>
                  </div>
                )}

                <div className="field-group">
                  <label htmlFor="edit-tx-note"><NotebookPen size={16} /> Tiêu đề / Ghi chú</label>
                  <CommonInput
                    id="edit-tx-note"
                    value={editNote}
                    onChange={event => setEditNote(event.target.value)}
                    placeholder="Tên khoản thu chi hoặc ghi chú..."
                    maxLength={240}
                  />
                </div>

                <div className="field-group">
                  <label htmlFor="edit-tx-amount"><Wallet size={16} /> Số tiền (₫)</label>
                  <CommonInput
                    id="edit-tx-amount" aria-describedby="edit-tx-amount-words" maxLength={19}
                    className="big-amount-input"
                    inputMode="numeric"
                    placeholder="0 ₫"
                    value={editAmount}
                    onChange={event => setEditAmount(normalizeVndInput(event.target.value))}
                    required
                  />
                  {editAmount && <small className="amount-preview-label">{formatVnd(editAmount)}</small>}
                  <AmountInWords id="edit-tx-amount" value={editAmount} />
                  <AmountHints value={editAmount} choose={setEditAmount} />
                </div>

                <div className="field-group">
                  <label htmlFor="edit-tx-date"><CalendarDays size={16} /> Ngày ghi nhận</label>
                  <CommonInput
                    id="edit-tx-date"
                    type="date"
                    value={editDate}
                    onChange={event => setEditDate(event.target.value)}
                    required
                  />
                </div>

                {['expense', 'income'].includes(editKind) && (
                  <div className="field-group">
                    <label htmlFor="edit-tx-category"><Tags size={16} /> Danh mục</label>
                    <CommonDropdown
                      id="edit-tx-category"
                      value={editCategoryId}
                      onChange={event => setEditCategoryId(event.target.value)}
                    >
                      <option value="">Khác</option>
                      {categories
                        .filter(c => c.kind === (editKind === 'income' ? 'income' : 'expense'))
                        .map(category => (
                          <option key={category.id} value={category.id}>{category.name}</option>
                        ))}
                    </CommonDropdown>
                  </div>
                )}

                {editingRow.kind === 'borrowed_funds' && (
                  <div className="space-y-3">
                    <div className="form-grid-2">
                      <div className="field-group">
                        <label htmlFor="edit-tx-lender">Vay từ ai?</label>
                        <CommonInput
                          id="edit-tx-lender"
                          value={editLender}
                          onChange={event => setEditLender(event.target.value)}
                          placeholder="Ví dụ: Anh Minh"
                          maxLength={120}
                        />
                      </div>
                      <div className="field-group">
                        <label htmlFor="edit-tx-purpose">Mục đích vay</label>
                        <CommonInput
                          id="edit-tx-purpose"
                          value={editPurpose}
                          onChange={event => setEditPurpose(event.target.value)}
                          placeholder="Ví dụ: Mua laptop"
                          maxLength={240}
                        />
                      </div>
                    </div>
                    <Checkbox
                      checked={editIncludeInIncome}
                      onChange={event => setEditIncludeInIncome(event.target.checked)}
                      label="Cộng khoản này vào khoản thu"
                      description="Bật nếu muốn tính số tiền vay này vào tổng thu nhập."
                    />
                  </div>
                )}

                {editError && <div className="form-error" role="alert">{editError}</div>}

                <div className="sheet-form-actions" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <CommonButton
                    type="button"
                    className="secondary-button"
                    style={{ color: 'var(--expense)' }}
                    onClick={() => setConfirmDelete(true)}
                    disabled={editBusy}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    <span>Xóa</span>
                  </CommonButton>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <CommonButton
                      type="button"
                      className="secondary-button"
                      onClick={() => setEditingRow(null)}
                      disabled={editBusy}
                    >
                      Hủy
                    </CommonButton>
                    <CommonButton className="primary-button" disabled={editBusy}>
                      {editBusy ? 'Đang lưu…' : 'Lưu thay đổi'}
                    </CommonButton>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
