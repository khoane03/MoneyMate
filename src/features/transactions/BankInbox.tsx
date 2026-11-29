import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  Pencil,
  Sparkles,
  Trash2,
  X,
  AlertCircle
} from 'lucide-react'
import { Button, Input, Dropdown } from '../../shared/ui/Controls'
import { formatVnd, normalizeVndInput, parseVnd } from '../../shared/lib/money'
import { formatDateTime } from '../../shared/lib/dateFormat'
import { createUuid } from '../../shared/lib/uuid'
import { supabase } from '../../shared/lib/supabase'
import { showToast } from '../../shared/ui/toast'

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
  items: InboundBankTransaction[]
  categories: Category[]
  onApproved?: () => void
  onRejected?: () => void
  onRefresh?: () => void
}

export function BankInbox({
  items,
  categories,
  onApproved,
  onRejected,
  onRefresh
}: BankInboxProps) {
  const [expanded, setExpanded] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const [editItem, setEditItem] = useState<InboundBankTransaction | null>(null)

  // Edit form state
  const [editCategoryId, setEditCategoryId] = useState('')
  const [editAmount, setEditAmount] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editDate, setEditDate] = useState('')

  const pendingItems = useMemo(() => items.filter(item => item.status === 'pending'), [items])

  const groupedPending = useMemo(() => {
    const groups = new Map<string, {
      key: string
      kind: 'income' | 'expense'
      bankCode: string | null
      accountHint: string | null
      description: string
      totalAmount: bigint
      items: InboundBankTransaction[]
    }>()
    for (const item of pendingItems) {
      const normDesc = item.description.trim().toLowerCase().replace(/\s+/g, ' ')
      const key = `${item.kind}|${item.bank_code ?? ''}|${item.account_number_hint ?? ''}|${normDesc}`
      const existing = groups.get(key)
      if (existing) {
        existing.items.push(item)
        existing.totalAmount += BigInt(item.amount_bigint)
      } else {
        groups.set(key, {
          key,
          kind: item.kind,
          bankCode: item.bank_code,
          accountHint: item.account_number_hint,
          description: item.description,
          totalAmount: BigInt(item.amount_bigint),
          items: [item],
        })
      }
    }
    return [...groups.values()]
  }, [pendingItems])

  function toggleSelect(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleSelectGroup(groupItems: InboundBankTransaction[]) {
    const allSelected = groupItems.every(i => selectedIds.has(i.id))
    setSelectedIds(prev => {
      const next = new Set(prev)
      for (const item of groupItems) {
        if (allSelected) next.delete(item.id)
        else next.add(item.id)
      }
      return next
    })
  }

  function toggleSelectAll() {
    if (selectedIds.size === pendingItems.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(pendingItems.map(i => i.id)))
    }
  }

  async function handleBulkApprove() {
    if (!supabase || selectedIds.size === 0) return
    const targets = pendingItems.filter(i => selectedIds.has(i.id))
    setBulkBusy(true)
    setError('')
    let okCount = 0
    try {
      for (const item of targets) {
        const accountingDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(item.occurred_at))
        const { error: rpcError } = await supabase.rpc('approve_inbound_bank_transaction', {
          p_inbound_id: item.id,
          p_wallet_id: null,
          p_category_id: item.suggested_category_id || null,
          p_accounting_date: accountingDate,
          p_amount_bigint: BigInt(item.amount_bigint),
          p_note: item.description,
          p_idempotency_key: createUuid(),
        })
        if (rpcError) throw new Error(rpcError.message)
        okCount += 1
      }
      setSelectedIds(new Set())
      window.dispatchEvent(new Event('moneymate:financial-change'))
      showToast(`Đã duyệt ${okCount} giao dịch biến động.`, 'success')
      onApproved?.()
      onRefresh?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không duyệt hết được các giao dịch đã chọn.')
    } finally {
      setBulkBusy(false)
    }
  }

  async function handleBulkReject() {
    if (!supabase || selectedIds.size === 0) return
    const targets = pendingItems.filter(i => selectedIds.has(i.id))
    setBulkBusy(true)
    setError('')
    let okCount = 0
    try {
      for (const item of targets) {
        const { error: rpcError } = await supabase.rpc('reject_inbound_bank_transaction', {
          p_inbound_id: item.id,
          p_reason: 'Người dùng xóa hàng loạt',
        })
        if (rpcError) throw new Error(rpcError.message)
        okCount += 1
      }
      setSelectedIds(new Set())
      showToast(`Đã xóa ${okCount} giao dịch khỏi hộp thư.`, 'success')
      onRejected?.()
      onRefresh?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không xóa hết được các giao dịch đã chọn.')
    } finally {
      setBulkBusy(false)
    }
  }

  if (pendingItems.length === 0) {
    return (
      <div className="p-3.5 sm:p-4 rounded-2xl bg-surface border border-border/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-xs text-xs">
        <div className="flex items-center gap-2.5">
          <span className="p-2 rounded-xl bg-accent/10 text-accent shrink-0">
            <Sparkles size={16} />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-text">Hộp thư biến động số dư</span>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                Tự động hóa sẵn sàng
              </span>
            </div>
            <p className="text-[11px] text-muted mt-0.5">
              Chưa có giao dịch mới nào chờ duyệt từ ngân hàng. Khi iPhone gửi thông báo sang, bạn sẽ thấy danh sách giao dịch ở đây.
            </p>
          </div>
        </div>

        <Link
          to="/settings"
          className="self-start sm:self-center shrink-0 px-3 py-1.5 rounded-xl bg-surface-raised border border-border hover:bg-surface text-accent font-semibold text-[11px] transition-colors"
        >
          Cấu hình Webhook
        </Link>
      </div>
    )
  }

  const handleQuickApprove = async (item: InboundBankTransaction) => {
    if (!supabase) return

    setBusyId(item.id)
    setError('')
    try {
      const accountingDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })
        .format(new Date(item.occurred_at))
      const idempotencyKey = createUuid()

      const { error: rpcError } = await supabase.rpc('approve_inbound_bank_transaction', {
        p_inbound_id: item.id,
        p_wallet_id: null,
        p_category_id: item.suggested_category_id || null,
        p_accounting_date: accountingDate,
        p_amount_bigint: BigInt(item.amount_bigint),
        p_note: item.description,
        p_idempotency_key: idempotencyKey
      })

      if (rpcError) throw new Error(rpcError.message)

      window.dispatchEvent(new Event('moneymate:financial-change'))
      onApproved?.()
      onRefresh?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không duyệt được giao dịch.')
    } finally {
      setBusyId(null)
    }
  }

  const handleReject = async (item: InboundBankTransaction) => {
    if (!supabase) return
    setBusyId(item.id)
    setError('')
    try {
      const { error: rpcError } = await supabase.rpc('reject_inbound_bank_transaction', {
        p_inbound_id: item.id,
        p_reason: 'Người dùng bỏ qua'
      })

      if (rpcError) throw new Error(rpcError.message)

      onRejected?.()
      onRefresh?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không từ chối được giao dịch.')
    } finally {
      setBusyId(null)
    }
  }

  const openEditModal = (item: InboundBankTransaction) => {
    setEditItem(item)
    setEditCategoryId(item.suggested_category_id || '')
    setEditAmount(String(item.amount_bigint ?? ''))
    setEditDescription(item.description)
    setEditDate(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })
      .format(new Date(item.occurred_at)))
  }

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !editItem) return

    let parsedAmt: bigint
    try {
      parsedAmt = parseVnd(String(editAmount ?? ''))
      if (parsedAmt <= 0n) throw new Error()
    } catch {
      setError('Số tiền không hợp lệ.')
      return
    }

    setBusyId(editItem.id)
    setError('')
    try {
      const idempotencyKey = createUuid()
      const { error: rpcError } = await supabase.rpc('approve_inbound_bank_transaction', {
        p_inbound_id: editItem.id,
        p_wallet_id: null,
        p_category_id: editCategoryId || null,
        p_accounting_date: editDate,
        p_amount_bigint: parsedAmt,
        p_note: editDescription,
        p_idempotency_key: idempotencyKey
      })

      if (rpcError) throw new Error(rpcError.message)

      setEditItem(null)
      window.dispatchEvent(new Event('moneymate:financial-change'))
      onApproved?.()
      onRefresh?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được giao dịch.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="bg-surface border border-accent/25 rounded-3xl p-4 sm:p-5 shadow-sm space-y-4 animate-in fade-in slide-in-from-top-2 duration-200">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-xl bg-accent/15 text-accent flex items-center justify-center font-bold">
            <Sparkles size={18} />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-extrabold text-sm sm:text-base text-text">Biến động số dư mới</h3>
              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-accent text-white shadow-2xs">
                {pendingItems.length}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-muted">
              Nhận tự động từ ngân hàng. Có thể chọn 1 hoặc nhiều để duyệt / xóa.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          className="text-muted hover:text-text p-1.5 rounded-xl hover:bg-surface-raised transition-all"
          aria-label={expanded ? 'Thu gọn' : 'Mở rộng'}
        >
          {expanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle size={16} className="shrink-0 text-rose-500" />
          <span>{error}</span>
        </div>
      )}

      {/* List of Pending Inbound Items (Grouped + Multi-select) */}
      {expanded && (
        <div className="space-y-3 pt-1">
          {/* Bulk selection bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 sm:px-3.5 rounded-2xl bg-surface-raised border border-border/70 text-xs">
            <label className="inline-flex items-center gap-2 font-semibold text-text cursor-pointer select-none">
              <input
                type="checkbox"
                checked={pendingItems.length > 0 && selectedIds.size === pendingItems.length}
                onChange={toggleSelectAll}
                className="h-4 w-4 rounded border-border accent-accent cursor-pointer"
              />
              <span>
                {selectedIds.size > 0
                  ? `Đã chọn ${selectedIds.size}/${pendingItems.length}`
                  : `Chọn tất cả (${pendingItems.length})`}
              </span>
            </label>

            {selectedIds.size > 0 && (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkReject()}
                  className="!min-h-[34px] !px-2.5 !py-1 text-xs !text-rose-500"
                >
                  <Trash2 size={13} />
                  <span>Xóa ({selectedIds.size})</span>
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkApprove()}
                  className="!min-h-[34px] !px-3 !py-1 text-xs"
                >
                  <Check size={13} />
                  <span>{bulkBusy ? 'Đang duyệt…' : `Duyệt (${selectedIds.size})`}</span>
                </Button>
              </div>
            )}
          </div>

          {groupedPending.map(group => {
            const firstItem = group.items[0]
            if (group.items.length === 1 && firstItem) {
              const item = firstItem
              const isBusy = busyId === item.id || bulkBusy
              const matchedCategory = categories.find(c => c.id === item.suggested_category_id)
              const isChecked = selectedIds.has(item.id)

              return (
                <div
                  key={item.id}
                  className={`bg-surface-raised border rounded-2xl p-3 sm:p-4 space-y-3 transition-all ${
                    isChecked ? 'border-accent ring-1 ring-accent/30' : 'border-border/80 hover:border-accent/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSelect(item.id)}
                        aria-label={`Chọn giao dịch ${item.description}`}
                        className="mt-2.5 h-4 w-4 shrink-0 rounded border-border accent-accent cursor-pointer"
                      />
                      <span
                        className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          item.kind === 'income'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {item.kind === 'income' ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
                      </span>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {item.bank_code && (
                            <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase tracking-wider bg-surface border border-border text-muted">
                              {item.bank_code} {item.account_number_hint ? `• ${item.account_number_hint}` : ''}
                            </span>
                          )}
                          <span className="text-[11px] text-muted flex items-center gap-1">
                            <Clock size={12} /> {formatDateTime(item.occurred_at)}
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm font-semibold text-text mt-1 break-words">
                          {item.description}
                        </p>
                      </div>
                    </div>

                    <strong
                      className={`text-sm sm:text-lg font-black shrink-0 tabular-nums ${
                        item.kind === 'income' ? 'text-emerald-500' : 'text-rose-500'
                      }`}
                    >
                      {item.kind === 'income' ? '+' : '-'}{formatVnd(item.amount_bigint)}
                    </strong>
                  </div>

                  {/* Suggestions & Action Buttons */}
                  <div className="pt-2 border-t border-border/60 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-muted flex-wrap">
                      {matchedCategory && (
                        <span className="inline-flex items-center gap-1 bg-surface px-2 py-1 rounded-lg border border-border">
                          {matchedCategory.name}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 ml-auto">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => handleReject(item)}
                        className="!min-h-[34px] text-xs !px-2.5 !py-1 !text-muted hover:!text-rose-500"
                        title="Xóa giao dịch này"
                      >
                        <Trash2 size={14} />
                        <span className="hidden sm:inline">Xóa</span>
                      </Button>

                      <Button
                        type="button"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => openEditModal(item)}
                        className="!min-h-[34px] text-xs !px-2.5 !py-1"
                        title="Chỉnh sửa trước khi duyệt"
                      >
                        <Pencil size={14} />
                        <span className="hidden sm:inline">Sửa</span>
                      </Button>

                      <Button
                        type="button"
                        variant="primary"
                        disabled={isBusy}
                        onClick={() => handleQuickApprove(item)}
                        className="!min-h-[34px] text-xs !px-3 !py-1 shadow-xs"
                      >
                        <Check size={14} />
                        <span>{isBusy ? 'Đang duyệt…' : 'Duyệt'}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              )
            }

            const isGroupExpanded = Boolean(expandedGroups[group.key])
            const allGroupSelected = group.items.every(i => selectedIds.has(i.id))
            const someGroupSelected = !allGroupSelected && group.items.some(i => selectedIds.has(i.id))

            return (
              <div
                key={group.key}
                className={`bg-surface-raised border rounded-2xl p-3 sm:p-4 space-y-2.5 transition-all ${
                  allGroupSelected ? 'border-accent ring-1 ring-accent/30' : 'border-border/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={allGroupSelected}
                      ref={el => { if (el) el.indeterminate = someGroupSelected }}
                      onChange={() => toggleSelectGroup(group.items)}
                      aria-label={`Chọn nhóm ${group.description}`}
                      className="mt-2.5 h-4 w-4 shrink-0 rounded border-border accent-accent cursor-pointer"
                    />
                    <span
                      className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        group.kind === 'income'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      <Layers size={18} />
                    </span>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {group.bankCode && (
                          <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase tracking-wider bg-surface border border-border text-muted">
                            {group.bankCode} {group.accountHint ? `• ${group.accountHint}` : ''}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-accent/15 text-accent">
                          ×{group.items.length} khoản giống nhau
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm font-semibold text-text mt-1 break-words">
                        {group.description}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <strong
                      className={`text-sm sm:text-lg font-black block tabular-nums ${
                        group.kind === 'income' ? 'text-emerald-500' : 'text-rose-500'
                      }`}
                    >
                      {group.kind === 'income' ? '+' : '-'}{formatVnd(group.totalAmount.toString())}
                    </strong>
                    <button
                      type="button"
                      onClick={() => setExpandedGroups(prev => ({ ...prev, [group.key]: !prev[group.key] }))}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline mt-0.5 cursor-pointer"
                    >
                      <span>{isGroupExpanded ? 'Thu gọn' : 'Mở chi tiết'}</span>
                      {isGroupExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </button>
                  </div>
                </div>

                {isGroupExpanded && (
                  <div className="pt-2 border-t border-border/60 space-y-2 pl-2 sm:pl-6">
                    {group.items.map(item => {
                      const isBusy = busyId === item.id || bulkBusy
                      const isChecked = selectedIds.has(item.id)
                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-surface border border-border/70 text-xs"
                        >
                          <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelect(item.id)}
                              className="h-4 w-4 shrink-0 rounded border-border accent-accent cursor-pointer"
                            />
                            <span className="text-muted flex items-center gap-1">
                              <Clock size={12} /> {formatDateTime(item.occurred_at)}
                            </span>
                          </label>
                          <div className="flex items-center gap-2 ml-auto">
                            <strong className={`tabular-nums font-bold ${item.kind === 'income' ? 'text-emerald-500' : 'text-rose-500'}`}>
                              {item.kind === 'income' ? '+' : '-'}{formatVnd(item.amount_bigint)}
                            </strong>
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={isBusy}
                              onClick={() => handleReject(item)}
                              className="!min-h-[30px] !px-2 !py-1 text-[11px] !text-muted hover:!text-rose-500"
                              title="Xóa"
                            >
                              <Trash2 size={13} />
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={isBusy}
                              onClick={() => openEditModal(item)}
                              className="!min-h-[30px] !px-2 !py-1 text-[11px]"
                              title="Sửa"
                            >
                              <Pencil size={13} />
                            </Button>
                            <Button
                              type="button"
                              variant="primary"
                              disabled={isBusy}
                              onClick={() => handleQuickApprove(item)}
                              className="!min-h-[30px] !px-2.5 !py-1 text-[11px]"
                            >
                              <Check size={13} />
                              <span>Duyệt</span>
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Edit Before Approve Modal */}
      {editItem && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in"
          onClick={() => setEditItem(null)}
        >
          <div
            className="bg-surface border border-border rounded-3xl p-5 sm:p-6 w-full max-w-md shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[11px] font-bold text-accent uppercase tracking-wider block">PHÊ DUYỆT BIẾN ĐỘNG</span>
                <h4 className="text-base sm:text-lg font-bold text-text">Chỉnh sửa & Duyệt vào sổ</h4>
              </div>
              <button
                type="button"
                onClick={() => setEditItem(null)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-muted hover:text-text hover:bg-surface-raised"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div>
                <label className="text-xs font-semibold text-text block mb-1">Số tiền (₫)</label>
                <Input
                  inputMode="numeric"
                  value={editAmount}
                  onChange={e => setEditAmount(normalizeVndInput(e.target.value))}
                  required
                />
                <span className="text-[11px] text-muted block mt-0.5">{formatVnd(editAmount)}</span>
              </div>

              <div>
                <label className="text-xs font-semibold text-text block mb-1">Nội dung chi / thu</label>
                <Input
                  value={editDescription}
                  onChange={e => setEditDescription(e.target.value)}
                  maxLength={240}
                  required
                />
              </div>

              <div className="grid grid-cols-1 gap-3">

                <div>
                  <label className="text-xs font-semibold text-text block mb-1">Ngày ghi sổ</label>
                  <Input
                    type="date"
                    value={editDate}
                    onChange={e => setEditDate(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-text block mb-1">Danh mục (tùy chọn)</label>
                <Dropdown
                  value={editCategoryId}
                  onChange={e => setEditCategoryId(e.target.value)}
                >
                  <option value="">Chưa phân loại</option>
                  {categories
                    .filter(c => c.kind === editItem.kind)
                    .map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                </Dropdown>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-border">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setEditItem(null)}
                  className="!min-h-[40px] px-4 text-xs"
                >
                  Hủy
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  className="!min-h-[40px] px-5 text-xs shadow-sm"
                >
                  <Check size={15} />
                  <span>Duyệt vào ví</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  )
}
