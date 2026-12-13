import { Button as CommonButton, Input as CommonInput, Dropdown as CommonDropdown } from '../../shared/ui/Controls'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Clipboard,
  HandCoins,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
  X,
  ChevronUp,
  Receipt,
  ArrowRightLeft,
  AlertCircle,
  Send,
  MessageSquare,
  LogOut
} from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../../shared/lib/supabase'
import { formatVnd, normalizeVndInput, parseVnd } from '../../shared/lib/money'
import { formatDate, formatDateTime } from '../../shared/lib/dateFormat'
import { calculateLineTotal, parsePercentBasisPoints, splitAmongMembers, splitByPercentages, validateMemberAllocations } from '../../shared/lib/sharedSplits'
import { fetchAllPages } from '../../shared/lib/pagination'
import { createUuid } from '../../shared/lib/uuid'
import { LoadingModal } from '../../shared/ui/LoadingModal'
import { AmountInWords } from '../../shared/ui/AmountInWords'
import { useConfirm } from '../../shared/ui/useConfirm'
import { ReceiptAutofill } from '../../shared/ui/ReceiptAutofill'
import { getPrivateImageUrl } from '../../shared/lib/privateMedia'

type Connection = { id: string; member_a_id: string; member_b_id: string; created_at: string }
type ConnectionMember = {
  connection_id: string
  user_id: string
  display_name: string
  avatar_storage_path?: string | null
  avatar_url?: string | null
  role: 'owner' | 'member'
  joined_at: string
}
type Balance = { connection_id: string; partner_id: string; amount_owed_by_me_bigint: string }
type Wallet = { id: string; display_name: string }
type Category = { id: string; name: string }
type Expense = {
  id: string
  connection_id: string
  payer_user_id: string
  created_by: string
  description: string
  total_bigint: string
  status: string
  version: number
  created_at: string
  dispute_note: string
  approved_by: string | null
}
type ExpenseItem = {
  id: string
  shared_expense_id: string
  name: string
  quantity: string
  unit_price_bigint: string
  final_total_bigint: string
  position: number
}
type Allocation = {
  shared_expense_id: string
  expense_item_id: string
  participant_id: string
  split_mode: string
  amount_bigint: string
}
type ExpenseApproval = { expense_id: string; participant_id: string }
type Settlement = {
  id: string
  connection_id: string
  payer_id: string
  receiver_id: string
  amount_bigint: string
  status: string
  version: number
  created_at: string
}
type PaymentRequest = {
  id: string
  connection_id: string
  requester_id: string
  payer_id: string
  amount_bigint: string
  note: string
  due_date: string | null
  status: 'pending' | 'accepted' | 'declined' | 'cancelled'
  version: number
  created_at: string
}
type SharedActivityRecord =
  | { type: 'expense'; id: string; created_at: string; record: Expense }
  | { type: 'settlement'; id: string; created_at: string; record: Settlement }
type BillItemDraft = {
  id: string
  name: string
  quantity: string
  unitPrice: string
  mode: 'equal' | 'custom' | 'percent'
  participantIds: string[] | null
  manualShares: Record<string, string>
}
type SharingData = {
  connections: Connection[]
  members: ConnectionMember[]
  balances: Balance[]
  expenses: Expense[]
  items: ExpenseItem[]
  allocations: Allocation[]
  approvals: ExpenseApproval[]
  settlements: Settlement[]
  paymentRequests: PaymentRequest[]
  wallets: Wallet[]
  categories: Category[]
}
const SHARED_ACTIVITY_PAGE_SIZE = 50

const todayHcm = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
const newBillItem = (): BillItemDraft => ({
  id: createUuid(),
  name: '',
  quantity: '1',
  unitPrice: '',
  mode: 'equal',
  participantIds: null,
  manualShares: {}
})
const emptyData: SharingData = {
  connections: [],
  members: [],
  balances: [],
  expenses: [],
  items: [],
  allocations: [],
  approvals: [],
  settlements: [],
  paymentRequests: [],
  wallets: [],
  categories: []
}

function createToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let binary = ''
  bytes.forEach(byte => { binary += String.fromCharCode(byte) })
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}
function readToken(value: string) {
  const trimmed = value.trim()
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try { return new URL(trimmed).searchParams.get('invite') ?? '' } catch { return '' }
  }
  return trimmed
}
function providerError(error: { code?: string; message?: string } | null) {
  if (!error) return ''
  const message = (error.message ?? '').toLowerCase()
  if (message.includes('invite is invalid or expired')) return 'Lời mời không hợp lệ, đã dùng hoặc đã hết hạn.'
  if (message.includes('cannot redeem your own invite')) return 'Bạn không thể chấp nhận lời mời do chính mình tạo.'
  if (message.includes('rate limit')) return 'Bạn đã tạo quá nhiều lời mời trong 24 giờ. Hãy thử lại sau.'
  if (message.includes('idempotency key reused')) return 'Dữ liệu gửi lại khác lần trước. Hãy chỉnh sửa rồi thử lại.'
  if (message.includes('proposal changed')) return 'Khoản chia đã thay đổi. Tải lại danh sách trước khi xác nhận.'
  if (message.includes('settlement exceeds')) return 'Số tiền vượt khoản nợ đã xác nhận còn lại.'
  if (message.includes('shared space member limit')) return 'Nhóm đã đủ 20 thành viên.'
  if (message.includes('already a member')) return 'Tài khoản này đã ở trong nhóm.'
  if (message.includes('payment request member unavailable')) return 'Người nhận đề nghị không thuộc nhóm hiện tại.'
  if (message.includes('no amount is allocated')) return 'Khoản chi này không có phần được chia cho bạn.'
  if (message.includes('only the group owner')) return 'Chỉ người tạo nhóm mới có thể đóng toàn bộ nhóm.'
  if (message.includes('active connection unavailable')) return 'Kết nối này không còn hoạt động. Hãy tải lại trang.'
  return 'Không hoàn tất được thao tác. Kiểm tra kết nối, quyền truy cập và thử lại.'
}

export function SharingPage() {
  const confirm = useConfirm()
  const [searchParams, setSearchParams] = useSearchParams()
  const [userId, setUserId] = useState('')
  const [data, setData] = useState<SharingData>(emptyData)
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMoreActivity, setHasMoreActivity] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [inviteInput, setInviteInput] = useState(searchParams.get('invite') ?? '')
  const [inviteUrl, setInviteUrl] = useState('')
  const [copied, setCopied] = useState(false)
  const inviteLinkRef = useRef<HTMLInputElement>(null)
  const [showBillForm, setShowBillForm] = useState(false)
  const [description, setDescription] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [date, setDate] = useState(todayHcm())
  const [billItems, setBillItems] = useState<BillItemDraft[]>([newBillItem()])
  const [scannedBillTotal, setScannedBillTotal] = useState('')
  const [idempotencyKey, setIdempotencyKey] = useState(() => createUuid())
  const [settlementAmount, setSettlementAmount] = useState('')
  const [settlementReceiverId, setSettlementReceiverId] = useState('')
  const [settlementKey, setSettlementKey] = useState(() => createUuid())
  const [showPaymentRequestForm, setShowPaymentRequestForm] = useState(false)
  const [paymentRequestTarget, setPaymentRequestTarget] = useState('')
  const [paymentRequestAmount, setPaymentRequestAmount] = useState('')
  const [paymentRequestNote, setPaymentRequestNote] = useState('')
  const [paymentRequestDueDate, setPaymentRequestDueDate] = useState('')
  const [paymentRequestKey, setPaymentRequestKey] = useState(() => createUuid())

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return }
    setLoading(true); setError('')
    const client = supabase
    const { data: userData, error: authError } = await client.auth.getUser()
    if (authError || !userData.user) { setError('Cần đăng nhập để sử dụng chia tiền.'); setLoading(false); return }
    setUserId(userData.user.id)
    const connectionResult = await fetchAllPages((from, to) => client.from('connections')
      .select('id,member_a_id,member_b_id,created_at').eq('status', 'active')
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to), 50)
    if (connectionResult.error) { setError('Không tải được kết nối. Kiểm tra quyền RLS và thử tải lại.'); setLoading(false); return }
    const connections = (connectionResult.data ?? []) as Connection[]
    const connectionIds = connections.map(connection => connection.id)
    if (connectionIds.length === 0) {
      setData({ ...emptyData, connections })
      setSelectedId('')
      setLoading(false)
      return
    }
    const [memberResult, balanceResult, expenseResult, settlementResult, paymentRequestResult, categoryResult] = await Promise.all([
      fetchAllPages((from, to) => client.from('connection_members').select('connection_id,user_id,display_name,avatar_storage_path,role,joined_at').in('connection_id', connectionIds).order('connection_id').order('joined_at').range(from, to)),
      fetchAllPages((from, to) => client.from('connection_balances')
        .select('connection_id,partner_id,amount_owed_by_me_bigint').in('connection_id', connectionIds)
        .order('connection_id').order('partner_id').range(from, to)),
      client.from('shared_expenses').select('id,connection_id,payer_user_id,created_by,description,total_bigint,status,version,created_at,dispute_note,approved_by').in('connection_id', connectionIds).order('created_at', { ascending: false }).order('id', { ascending: false }).range(0, SHARED_ACTIVITY_PAGE_SIZE - 1),
      client.from('settlements').select('id,connection_id,payer_id,receiver_id,amount_bigint,status,version,created_at').in('connection_id', connectionIds).order('created_at', { ascending: false }).order('id', { ascending: false }).range(0, SHARED_ACTIVITY_PAGE_SIZE - 1),
      fetchAllPages((from, to) => client.from('payment_requests').select('id,connection_id,requester_id,payer_id,amount_bigint,note,due_date,status,version,created_at').in('connection_id', connectionIds).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to), 50),
      fetchAllPages((from, to) => client.from('categories').select('id,name').eq('kind', 'expense')
        .order('name').order('id').range(from, to))
    ])
    const expenses = (expenseResult.data ?? []) as Expense[]
    const expenseIds = expenses.map(expense => expense.id)
    const [itemResult, allocationResult, approvalResult] = expenseIds.length ? await Promise.all([
      fetchAllPages((from, to) => client.from('shared_expense_items')
        .select('id,shared_expense_id,name,quantity,unit_price_bigint,final_total_bigint,position')
        .in('shared_expense_id', expenseIds).order('position').order('id').range(from, to)),
      fetchAllPages((from, to) => client.from('expense_allocations')
        .select('shared_expense_id,expense_item_id,participant_id,split_mode,amount_bigint')
        .in('shared_expense_id', expenseIds).order('shared_expense_id').order('expense_item_id').order('participant_id').range(from, to)),
      fetchAllPages((from, to) => client.from('shared_expense_approvals').select('expense_id,participant_id').in('expense_id', expenseIds).order('expense_id').order('participant_id').range(from, to))
    ]) : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }]
    if (memberResult.error || balanceResult.error || expenseResult.error || settlementResult.error || paymentRequestResult.error || categoryResult.error || itemResult.error || allocationResult.error || approvalResult.error) {
      setError('Không tải đầy đủ được dữ liệu chia tiền. Kiểm tra migration/RLS và thử lại.')
    } else {
      const members = (memberResult.data ?? []) as ConnectionMember[]
      await Promise.all(members.map(async member => {
        if (!member.avatar_storage_path) return
        member.avatar_url = await getPrivateImageUrl(member.avatar_storage_path, 3600).catch(() => null)
      }))
      setData({ connections, members, balances: (balanceResult.data ?? []) as Balance[], expenses, settlements: (settlementResult.data ?? []) as Settlement[], paymentRequests: (paymentRequestResult.data ?? []) as PaymentRequest[], wallets: [], categories: (categoryResult.data ?? []) as Category[], items: (itemResult.data ?? []) as ExpenseItem[], allocations: (allocationResult.data ?? []) as Allocation[], approvals: (approvalResult.data ?? []) as ExpenseApproval[] })
      setHasMoreActivity(expenses.length === SHARED_ACTIVITY_PAGE_SIZE || (settlementResult.data ?? []).length === SHARED_ACTIVITY_PAGE_SIZE)
      setSelectedId(current => connectionIds.includes(current) ? current : connectionIds[0] ?? '')
      setSettlementReceiverId(current => current || ((balanceResult.data ?? []) as Balance[]).find(item => item.connection_id === connections[0]?.id && BigInt(item.amount_owed_by_me_bigint) > 0n)?.partner_id || '')
    }
    setLoading(false)
  }, [])

  const loadMoreActivity = useCallback(async () => {
    if (!supabase || loadingMore || !hasMoreActivity || data.connections.length === 0) return
    setLoadingMore(true)
    const connectionIds = data.connections.map(item => item.id)
    const [expenseResult, settlementResult] = await Promise.all([
      supabase.from('shared_expenses').select('id,connection_id,payer_user_id,created_by,description,total_bigint,status,version,created_at,dispute_note,approved_by')
        .in('connection_id', connectionIds).order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(data.expenses.length, data.expenses.length + SHARED_ACTIVITY_PAGE_SIZE - 1),
      supabase.from('settlements').select('id,connection_id,payer_id,receiver_id,amount_bigint,status,version,created_at')
        .in('connection_id', connectionIds).order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(data.settlements.length, data.settlements.length + SHARED_ACTIVITY_PAGE_SIZE - 1),
    ])
    if (expenseResult.error || settlementResult.error) {
      setError('Không tải thêm được hoạt động chia tiền. Hãy thử lại.')
    } else {
      const expenses = (expenseResult.data ?? []) as Expense[]
      const settlements = (settlementResult.data ?? []) as Settlement[]
      const expenseIds = expenses.map(item => item.id)
      const client = supabase
      const [itemsResult, allocationResult] = expenseIds.length ? await Promise.all([
        fetchAllPages((from, to) => client.from('shared_expense_items')
          .select('id,shared_expense_id,name,quantity,unit_price_bigint,final_total_bigint,position')
          .in('shared_expense_id', expenseIds).order('position').order('id').range(from, to)),
        fetchAllPages((from, to) => client.from('expense_allocations')
          .select('shared_expense_id,expense_item_id,participant_id,split_mode,amount_bigint')
          .in('shared_expense_id', expenseIds).order('shared_expense_id').order('expense_item_id').order('participant_id').range(from, to)),
      ]) : [{ data: [], error: null }, { data: [], error: null }]
      if (itemsResult.error || allocationResult.error) {
        setError('Không tải đầy đủ chi tiết hoạt động chia tiền. Hãy thử lại.')
      } else {
        setData(current => ({
          ...current,
          expenses: [...current.expenses, ...expenses],
          settlements: [...current.settlements, ...settlements],
          items: [...current.items, ...(itemsResult.data ?? []) as ExpenseItem[]],
          allocations: [...current.allocations, ...(allocationResult.data ?? []) as Allocation[]],
        }))
        setHasMoreActivity(expenses.length === SHARED_ACTIVITY_PAGE_SIZE || settlements.length === SHARED_ACTIVITY_PAGE_SIZE)
        setError('')
      }
    }
    setLoadingMore(false)
  }, [data.connections, data.expenses.length, data.settlements.length, hasMoreActivity, loadingMore])

  useEffect(() => {
    const update = () => { void refresh() }
    window.addEventListener('moneymate:financial-change', update)
    return () => window.removeEventListener('moneymate:financial-change', update)
  }, [refresh])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { const token = searchParams.get('invite'); if (token) setInviteInput(token) }, [searchParams])

  const connection = data.connections.find(item => item.id === selectedId)
  const connectionMembers = data.members.filter(member => member.connection_id === selectedId)
  const participantIds = connectionMembers.map(member => member.user_id)
  const balancesForConnection = data.balances.filter(item => item.connection_id === selectedId)
  const payableBalances = balancesForConnection.filter(item => BigInt(item.amount_owed_by_me_bigint) > 0n)
  const totalPayable = payableBalances.reduce((sum, item) => sum + BigInt(item.amount_owed_by_me_bigint), 0n)
  const totalReceivable = balancesForConnection.filter(item => BigInt(item.amount_owed_by_me_bigint) < 0n).reduce((sum, item) => sum - BigInt(item.amount_owed_by_me_bigint), 0n)
  const settlementBalance = payableBalances.find(item => item.partner_id === settlementReceiverId) ?? payableBalances[0]
  const netAmount = settlementBalance ? BigInt(settlementBalance.amount_owed_by_me_bigint) : 0n
  useEffect(() => { setSettlementReceiverId(data.balances.find(item => item.connection_id === selectedId && BigInt(item.amount_owed_by_me_bigint) > 0n)?.partner_id ?? '') }, [selectedId, data.balances])
  const expenses = useMemo(() => data.expenses.filter(expense => expense.connection_id === selectedId), [data.expenses, selectedId])
  const settlements = useMemo(() => data.settlements.filter(settlement => settlement.connection_id === selectedId), [data.settlements, selectedId])
  const activityRecords = useMemo<SharedActivityRecord[]>(() => [
    ...expenses.map(record => ({ type: 'expense' as const, id: record.id, created_at: record.created_at, record })),
    ...settlements.map(record => ({ type: 'settlement' as const, id: record.id, created_at: record.created_at, record })),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)), [expenses, settlements])
  const pendingExpenses = expenses.filter(expense => expense.status === 'pending')
  const pendingSettlements = settlements.filter(settlement => settlement.status === 'pending')
  const pendingForMe = pendingExpenses.filter(expense => data.allocations.some(allocation => allocation.shared_expense_id === expense.id && allocation.participant_id === userId && !data.approvals.some(approval => approval.expense_id === expense.id && approval.participant_id === userId))).length
  const calculatedItems = billItems.map(item => {
    try {
      const total = calculateLineTotal(item.quantity, item.unitPrice)
      const selected = item.participantIds ?? participantIds
      const allocations = item.mode === 'equal'
        ? splitAmongMembers(total, selected)
        : item.mode === 'percent'
          ? splitByPercentages(total, selected.map(id => ({ participantId: id, basisPoints: parsePercentBasisPoints(item.manualShares[id] || '0') })))
          : validateMemberAllocations(total, selected.map(id => ({ participantId: id, amount: parseVnd(item.manualShares[id] || '0') })))
      return { ...item, total, allocations }
    } catch { return { ...item, total: null as bigint | null, allocations: [] as Array<{ participantId: string; amount: bigint }> } }
  })
  const billTotal = calculatedItems.reduce((sum, item) => sum + (item.total ?? 0n), 0n)
  const partnerShareTotal = calculatedItems.reduce((sum, item) => sum + item.allocations.filter(share => share.participantId !== userId).reduce((sub, share) => sub + share.amount, 0n), 0n)

  async function createInvite(targetConnectionId?: string) {
    if (!supabase) return
    setBusy(true); setError(''); setNotice(''); setInviteUrl('')
    const token = createToken()
    const { error: createError } = targetConnectionId
      ? await supabase.rpc('create_connection_member_invite', { p_token: token, p_connection_id: targetConnectionId })
      : await supabase.rpc('create_connection_invite', { p_token: token })
    if (createError) setError(providerError(createError))
    else {
      setInviteUrl(`${window.location.origin}/sharing?invite=${encodeURIComponent(token)}`)
      setCopied(false)
      setNotice(targetConnectionId ? 'Đã tạo lời mời tham gia nhóm. Liên kết dùng một lần và hết hạn sau 48 giờ.' : 'Lời mời có hiệu lực trong 48 giờ và chỉ dùng được một lần. Gửi liên kết này cho đúng người nhận.')
    }
    setBusy(false)
  }

  async function redeemInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!supabase) return
    const token = readToken(inviteInput)
    if (token.length < 40) { setError('Dán liên kết lời mời MoneyMate hợp lệ.'); return }
    setBusy(true); setError(''); setNotice('')
    const { error: redeemError } = await supabase.rpc('redeem_connection_invite', { p_token: token })
    if (redeemError) setError(providerError(redeemError))
    else {
      setInviteInput('')
      setSearchParams({}, { replace: true })
      setNotice('Đã kết nối. Hai tài khoản chỉ thấy sổ chia tiền, không thấy ví và giao dịch riêng của nhau.')
      await refresh()
    }
    setBusy(false)
  }

  async function copyInvite() {
    if (!inviteUrl) return
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setCopied(true)
      setNotice('Đã sao chép liên kết mời.')
    } catch {
      inviteLinkRef.current?.focus()
      inviteLinkRef.current?.select()
      setNotice('Không thể sao chép tự động trên kết nối này. Liên kết đã được chọn để bạn sao chép thủ công.')
    }
  }

  function updateItem(id: string, update: Partial<BillItemDraft>) {
    setIdempotencyKey(createUuid())
    setBillItems(items => items.map(item => item.id === id ? { ...item, ...update } : item))
  }

  async function submitBill(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!supabase || !connection) return
    setError(''); setNotice('')
    if (calculatedItems.some(item => !item.name.trim() || item.total === null || item.allocations.length === 0 || item.total <= 0n)) { setError('Kiểm tra tên món, số lượng, đơn giá và phần chia của từng món.'); return }
    try { parseVnd(billTotal.toString()); if (billTotal <= 0n) throw new Error() } catch { setError('Tổng hóa đơn phải là số nguyên đồng dương hợp lệ.'); return }
    setBusy(true)
    const occurredAt = new Date(`${date}T12:00:00+07:00`).toISOString()
    const rpcItems = calculatedItems.map(item => ({ name: item.name.trim(), quantity: item.quantity.replace(',', '.'), unit_price: item.unitPrice, allocations: item.allocations.map(share => ({ participant_id: share.participantId, amount: share.amount.toString() })) }))
    const { error: saveError } = await supabase.rpc('create_shared_group_expense', { p_connection_id: connection.id, p_wallet_id: null, p_description: description.trim(), p_occurred_at: occurredAt, p_accounting_date: date, p_category_id: categoryId || null, p_items: rpcItems, p_idempotency_key: idempotencyKey })
    if (saveError) setError(providerError(saveError))
    else { setShowBillForm(false); setDescription(''); setBillItems([newBillItem()]); setIdempotencyKey(createUuid()); setNotice('Đã ghi khoản chi chung. Các thành viên được chia tiền sẽ nhận yêu cầu xác nhận.'); await refresh() }
    setBusy(false)
  }

  async function resolveExpense(expense: Expense, action: 'approve' | 'dispute' | 'cancel') {
    if (!supabase) return
    setBusy(true); setError(''); setNotice('')
    const { error: actionError } = action === 'approve'
      ? await supabase.rpc('approve_shared_expense', { p_expense_id: expense.id, p_expected_version: expense.version })
      : action === 'dispute'
        ? await supabase.rpc('dispute_shared_expense', { p_expense_id: expense.id, p_expected_version: expense.version, p_note: '' })
        : await supabase.rpc('cancel_shared_expense', { p_expense_id: expense.id, p_expected_version: expense.version })
    if (actionError) setError(providerError(actionError))
    else { setNotice(action === 'approve' ? 'Đã xác nhận khoản chia. Công nợ đã được cập nhật.' : action === 'dispute' ? 'Đã đánh dấu khoản chia cần trao đổi.' : 'Đã hủy đề nghị chia; giao dịch chi của bạn vẫn được giữ trong ví riêng.'); await refresh() }
    setBusy(false)
  }

  async function createSettlement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!supabase || !connection || !settlementBalance) return
    let amount: bigint
    try { amount = parseVnd(settlementAmount); if (amount <= 0n || amount > netAmount) throw new Error() }
    catch { setError('Số tiền phải lớn hơn 0 và không vượt khoản đang nợ.'); return }
    setBusy(true); setError('')
    const { error: saveError } = await supabase.rpc('create_group_settlement', { p_connection_id: connection.id, p_receiver_id: settlementBalance.partner_id, p_wallet_id: null, p_amount_bigint: amount.toString(), p_occurred_at: new Date().toISOString(), p_accounting_date: todayHcm(), p_idempotency_key: settlementKey })
    if (saveError) setError(providerError(saveError))
    else { setSettlementAmount(''); setSettlementKey(createUuid()); setNotice('Đã gửi đề nghị thanh toán; số dư sẽ cập nhật khi người nhận xác nhận.'); await refresh() }
    setBusy(false)
  }

  async function resolveSettlement(settlement: Settlement, approve: boolean) {
    if (!supabase) return
    setBusy(true); setError('')
    const { error: actionError } = await supabase.rpc('resolve_group_settlement', { p_settlement_id: settlement.id, p_expected_version: settlement.version, p_approve: approve })
    if (actionError) setError(providerError(actionError))
    else { setNotice(approve ? 'Đã xác nhận khoản thanh toán.' : 'Đã từ chối đề nghị thanh toán.'); await refresh() }
    setBusy(false)
  }

  async function createPaymentRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!supabase || !connection) return
    let amount: bigint
    try { amount = parseVnd(paymentRequestAmount); if (amount <= 0n) throw new Error() }
    catch { setError('Số tiền đề nghị phải lớn hơn 0.'); return }
    if (!paymentRequestTarget || !paymentRequestNote.trim()) { setError('Chọn người nhận và ghi nội dung đề nghị.'); return }
    setBusy(true); setError('')
    const { error: saveError } = await supabase.rpc('create_payment_request', { p_connection_id: connection.id, p_payer_id: paymentRequestTarget, p_amount: amount.toString(), p_note: paymentRequestNote.trim(), p_due_date: paymentRequestDueDate || null, p_idempotency_key: paymentRequestKey })
    if (saveError) setError(providerError(saveError))
    else { setPaymentRequestAmount(''); setPaymentRequestNote(''); setPaymentRequestDueDate(''); setPaymentRequestKey(createUuid()); setShowPaymentRequestForm(false); setNotice('Đã gửi đề nghị thanh toán.'); await refresh() }
    setBusy(false)
  }

  async function resolvePaymentRequest(request: PaymentRequest, action: 'accept' | 'decline' | 'cancel') {
    if (!supabase) return
    setBusy(true); setError('')
    const { error: actionError } = await supabase.rpc('resolve_payment_request', { p_request_id: request.id, p_expected_version: request.version, p_action: action })
    if (actionError) setError(providerError(actionError))
    else { setNotice(action === 'accept' ? 'Đã chấp nhận đề nghị.' : action === 'decline' ? 'Đã từ chối đề nghị.' : 'Đã hủy đề nghị.'); await refresh() }
    setBusy(false)
  }

  async function disconnect() {
    if (!supabase || !connection) return
    const isOwner = connectionMembers.find(member => member.user_id === userId)?.role === 'owner'
    const accepted = await confirm({ title: isOwner ? 'Đóng nhóm chia tiền?' : 'Rời nhóm chia tiền?', description: 'Lịch sử đã xác nhận được lưu lại; nhóm và dữ liệu tương lai tuân theo quyền thành viên.', confirmLabel: isOwner ? 'Đóng nhóm' : 'Rời nhóm', tone: 'warning' })
    if (!accepted) return
    setBusy(true); setError('')
    const { error: actionError } = await supabase.rpc('leave_connection', { p_connection_id: connection.id })
    if (actionError) setError(providerError(actionError))
    else { setNotice(isOwner ? 'Đã đóng nhóm.' : 'Đã rời nhóm.'); setSelectedId(''); await refresh() }
    setBusy(false)
  }

  function renderActivity(activity: SharedActivityRecord) {
    if (activity.type === 'expense') {
      const expense = activity.record
      const items = data.items.filter(item => item.shared_expense_id === expense.id)
      const approvedByMe = data.approvals.some(approval => approval.expense_id === expense.id && approval.participant_id === userId)
      const myShare = data.allocations.filter(allocation => allocation.shared_expense_id === expense.id && allocation.participant_id === userId).reduce((sum, allocation) => sum + BigInt(allocation.amount_bigint), 0n)

      return (
        <article key={expense.id} className="bg-surface border border-border rounded-2xl p-4 sm:p-5 shadow-xs transition-all hover:shadow-md space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-white ${expense.status === 'approved' ? 'bg-emerald-500' : expense.status === 'disputed' ? 'bg-amber-500' : 'bg-accent'}`}>
                <HandCoins size={20} />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="font-bold text-base text-text truncate">{expense.description}</h4>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    expense.status === 'approved' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' :
                    expense.status === 'disputed' ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400' :
                    expense.status === 'pending' ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400' :
                    'bg-muted/10 text-muted'
                  }`}>
                    {expense.status === 'pending' ? 'Chờ xác nhận' : expense.status === 'approved' ? 'Đã xác nhận' : expense.status === 'disputed' ? 'Cần trao đổi' : 'Đã hủy'}
                  </span>
                </div>
                <p className="text-xs text-muted mt-0.5">
                  {formatDateTime(expense.created_at)} · {expense.payer_user_id === userId ? 'Bạn đã thanh toán' : `${connectionMembers.find(member => member.user_id === expense.payer_user_id)?.display_name ?? 'Thành viên'} đã thanh toán`} · {items.length} món
                </p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <strong className="text-base sm:text-lg font-bold text-text block">{formatVnd(expense.total_bigint)}</strong>
              {myShare > 0n && <span className="text-[11px] text-accent font-medium">Phần bạn: {formatVnd(myShare)}</span>}
            </div>
          </div>

          {items.length > 0 && (
            <div className="bg-surface-raised/60 rounded-xl p-3 border border-border/60 space-y-2">
              <p className="text-[11px] font-bold text-muted uppercase tracking-wider">Chi tiết các món ({items.length})</p>
              <div className="divide-y divide-border/40">
                {items.map(item => {
                  const shares = data.allocations.filter(allocation => allocation.expense_item_id === item.id)
                  return (
                    <div key={item.id} className="py-1.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-1">
                      <span className="font-medium text-text">{item.name} <span className="text-muted font-normal">({item.quantity} × {formatVnd(item.unit_price_bigint)})</span></span>
                      <span className="text-muted text-[11px] truncate">
                        {shares.map(share => `${connectionMembers.find(m => m.user_id === share.participant_id)?.display_name ?? 'Thành viên'}: ${formatVnd(share.amount_bigint)}`).join(' · ')}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {expense.dispute_note && (
            <div className="bg-amber-500/10 border border-amber-500/20 text-amber-800 dark:text-amber-200 text-xs p-3 rounded-xl flex items-start gap-2">
              <MessageSquare size={16} className="shrink-0 mt-0.5 text-amber-500" />
              <span>Ghi chú trao đổi: {expense.dispute_note}</span>
            </div>
          )}

          {expense.status === 'pending' && (
            <div className="pt-2 border-t border-border flex flex-wrap items-center justify-between gap-2">
              {expense.created_by === userId ? (
                <>
                  <span className="text-xs text-muted">Đang chờ các thành viên xác nhận phần của mình</span>
                  <CommonButton
                    type="button"
                    variant="secondary"
                    className="!min-h-[38px] text-xs !text-rose-500 hover:!bg-rose-500/10"
                    onClick={() => void resolveExpense(expense, 'cancel')}
                    disabled={busy}
                  >
                    Hủy đề nghị
                  </CommonButton>
                </>
              ) : myShare === 0n ? (
                <span className="text-xs text-muted">Bạn không có phần trong khoản chi này.</span>
              ) : approvedByMe ? (
                <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1.5">
                  <Check size={14} /> Bạn đã xác nhận phần {formatVnd(myShare)} · đang chờ thành viên khác
                </span>
              ) : (
                <div className="flex items-center gap-2 w-full sm:w-auto ml-auto">
                  <CommonButton
                    type="button"
                    variant="secondary"
                    className="!min-h-[38px] text-xs flex-1 sm:flex-initial"
                    onClick={() => void resolveExpense(expense, 'dispute')}
                    disabled={busy}
                  >
                    <X size={14} /> Trao đổi
                  </CommonButton>
                  <CommonButton
                    type="button"
                    variant="primary"
                    className="!min-h-[38px] text-xs flex-1 sm:flex-initial"
                    onClick={() => void resolveExpense(expense, 'approve')}
                    disabled={busy}
                  >
                    <Check size={14} /> Xác nhận {formatVnd(myShare)}
                  </CommonButton>
                </div>
              )}
            </div>
          )}

          {expense.status === 'approved' && (
            <p className="text-[11px] text-muted flex items-center gap-1">
              <Check size={12} className="text-emerald-500" /> Các phần đã được xác nhận · công nợ nhóm đã ghi một lần
            </p>
          )}
        </article>
      )
    }

    const settlement = activity.record
    return (
      <article key={settlement.id} className="bg-surface border border-emerald-500/20 rounded-2xl p-4 sm:p-5 shadow-xs transition-all hover:shadow-md space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <ArrowRightLeft size={20} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="font-bold text-base text-text truncate">Thanh toán công nợ</h4>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  settlement.status === 'confirmed' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' :
                  settlement.status === 'rejected' ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400' :
                  settlement.status === 'pending' ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400' :
                  'bg-muted/10 text-muted'
                }`}>
                  {settlement.status === 'pending' ? 'Chờ xác nhận' : settlement.status === 'confirmed' ? 'Đã xác nhận' : settlement.status === 'rejected' ? 'Đã từ chối' : 'Đã hủy'}
                </span>
              </div>
              <p className="text-xs text-muted mt-0.5">
                {settlement.payer_id === userId ? 'Bạn đề nghị trả' : 'Thành viên đề nghị trả'} · {formatDateTime(settlement.created_at)}
              </p>
            </div>
          </div>
          <strong className="text-base sm:text-lg font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
            {formatVnd(settlement.amount_bigint)}
          </strong>
        </div>

        {settlement.status === 'pending' && settlement.receiver_id === userId && (
          <div className="pt-2 border-t border-border flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted">Xác nhận sau khi nhận đủ tiền chuyển khoản</span>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <CommonButton
                variant="secondary"
                type="button"
                className="!min-h-[38px] text-xs flex-1 sm:flex-initial"
                disabled={busy}
                onClick={() => void resolveSettlement(settlement, false)}
              >
                Từ chối
              </CommonButton>
              <CommonButton
                variant="primary"
                type="button"
                className="!min-h-[38px] text-xs flex-1 sm:flex-initial"
                disabled={busy}
                onClick={() => void resolveSettlement(settlement, true)}
              >
                <Check size={14} /> Đã nhận tiền
              </CommonButton>
            </div>
          </div>
        )}

        {settlement.status === 'pending' && settlement.payer_id === userId && (
          <p className="text-[11px] text-muted">Đang chờ người nhận xác nhận. Số dư chưa đổi.</p>
        )}
      </article>
    )
  }

  return (
    <section className="max-w-5xl mx-auto px-4 py-5 sm:py-6 space-y-6" aria-labelledby="sharing-title">
      <LoadingModal message="Đang tải không gian chia tiền…" show={loading} />

      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-accent/10 text-accent mb-1.5">
            <Users size={13} /> SỔ CHIA TIỀN NHÓM
          </div>
          <Link className="flex min-h-11 items-center gap-2 text-sm font-semibold text-accent" to="/loans"><Users size={18} />Khoản vay được chia sẻ</Link>
          <h1 id="sharing-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight">Chia tiền</h1>
          <p className="text-xs sm:text-sm text-muted mt-1">Chia hóa đơn cho 2–20 thành viên; mỗi người xác nhận phần của mình trước khi ghi công nợ.</p>
        </div>
        <CommonButton
          type="button"
          variant="secondary"
          onClick={() => void refresh()}
          disabled={loading}
          aria-label="Làm mới kết nối"
          className="self-start sm:self-center !min-h-[42px] px-3.5"
        >
          <RefreshCw className={loading ? 'animate-spin' : ''} size={16} />
          <span className="text-xs font-semibold">Làm mới</span>
        </CommonButton>
      </header>

      {/* Feedback Messages */}
      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs sm:text-sm flex items-center justify-between gap-3" role="alert">
          <div className="flex items-center gap-2">
            <AlertCircle size={17} className="shrink-0 text-rose-500" />
            <span>{error}</span>
          </div>
          <CommonButton type="button" variant="secondary" className="!min-h-[32px] text-xs px-2.5" onClick={() => void refresh()}>Thử lại</CommonButton>
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm flex items-center gap-2" role="status">
          <Check size={16} className="shrink-0 text-emerald-500" />
          <span>{notice}</span>
        </div>
      )}

      {/* No Connections Empty State */}
      {loading && data.connections.length === 0 ? null : data.connections.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
          {/* Create Group Card */}
          <section className="bg-surface border border-border rounded-3xl p-6 sm:p-7 shadow-sm space-y-4 flex flex-col justify-between">
            <div className="space-y-3">
              <span className="w-12 h-12 rounded-2xl bg-accent/10 text-accent flex items-center justify-center">
                <Users size={24} />
              </span>
              <h2 className="text-xl font-bold text-text">Tạo nhóm chia tiền</h2>
              <p className="text-xs sm:text-sm text-muted leading-relaxed">
                Mời thành viên đầu tiên để bắt đầu nhóm 2–20 người và cùng ghi khoản chi đã chia. Ví riêng, số dư và giao dịch cá nhân vẫn được bảo mật tuyệt đối.
              </p>
            </div>

            <div className="space-y-4 pt-2">
              <CommonButton
                type="button"
                variant="primary"
                onClick={() => void createInvite()}
                disabled={busy}
                className="w-full !min-h-[46px] text-sm shadow-md"
              >
                <Link2 size={17} />
                <span>{busy ? 'Đang tạo…' : 'Tạo liên kết mời nhóm'}</span>
              </CommonButton>

              {inviteUrl && (
                <div className="bg-surface-raised border border-border rounded-2xl p-4 space-y-2">
                  <label htmlFor="invite-link" className="text-xs font-semibold text-text block">Liên kết dùng một lần · hết hạn sau 48 giờ</label>
                  <div className="flex items-center gap-2">
                    <CommonInput id="invite-link" ref={inviteLinkRef} readOnly value={inviteUrl} onFocus={event => event.currentTarget.select()} className="text-xs" />
                    <CommonButton type="button" variant="secondary" onClick={() => void copyInvite()} aria-label="Sao chép liên kết mời" className="shrink-0 !min-h-[42px] px-3">
                      {copied ? <Check size={16} className="text-emerald-500" /> : <Clipboard size={16} />}
                    </CommonButton>
                  </div>
                  <small className="text-[11px] text-muted block">Token chỉ được lưu dạng hash trên máy chủ. Hãy gửi liên kết riêng cho đúng người nhận.</small>
                </div>
              )}
            </div>
          </section>

          {/* Redeem Invite Card */}
          <section className="bg-surface border border-border rounded-3xl p-6 sm:p-7 shadow-sm space-y-4 flex flex-col justify-between">
            <div className="space-y-3">
              <span className="w-12 h-12 rounded-2xl bg-surface-raised text-muted flex items-center justify-center">
                <ShieldCheck size={24} />
              </span>
              <h2 className="text-xl font-bold text-text">Nhận lời mời</h2>
              <p className="text-xs sm:text-sm text-muted leading-relaxed">
                Dán đường dẫn mà người kia gửi. Chỉ liên kết còn hạn và chưa từng sử dụng mới có thể được chấp nhận an toàn.
              </p>
            </div>

            <form onSubmit={redeemInvite} className="space-y-3 pt-2">
              <div>
                <label htmlFor="invite-input" className="text-xs font-semibold text-text block mb-1.5">Liên kết hoặc mã mời</label>
                <CommonInput
                  id="invite-input"
                  value={inviteInput}
                  onChange={event => setInviteInput(event.target.value)}
                  placeholder="https://... hoặc token"
                  autoComplete="off"
                  required
                  className="text-xs"
                />
              </div>
              <CommonButton type="submit" variant="primary" disabled={busy} className="w-full !min-h-[46px] text-sm shadow-md">
                <Check size={17} />
                <span>{busy ? 'Đang kết nối…' : 'Chấp nhận lời mời'}</span>
              </CommonButton>
            </form>
          </section>
        </div>
      ) : connection && (
        <div className="space-y-6">
          {/* Multi-connection selector if > 1 */}
          {data.connections.length > 1 && (
            <div className="bg-surface border border-border rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label htmlFor="connection-select" className="text-xs font-bold text-text flex items-center gap-1.5">
                <Users size={15} className="text-accent" /> Chọn không gian chia tiền:
              </label>
              <CommonDropdown
                id="connection-select"
                value={selectedId}
                onChange={event => setSelectedId(event.target.value)}
                className="text-xs sm:w-64"
              >
                {data.connections.map(item => (
                  <option key={item.id} value={item.id}>Nhóm #{item.id.slice(0, 8).toUpperCase()}</option>
                ))}
              </CommonDropdown>
            </div>
          )}

          {/* Bento Balance Overview Card */}
          <section className="bg-gradient-to-br from-surface via-surface to-surface-raised border border-border rounded-3xl p-5 sm:p-7 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span className="text-xs font-bold text-muted uppercase tracking-wider block">CÔNG NỢ CỦA BẠN TRONG NHÓM</span>
                <strong className={`text-2xl sm:text-3xl font-black mt-1 block ${totalPayable > 0n ? 'text-rose-500' : 'text-emerald-500'}`}>
                  {totalPayable === 0n ? 'Không còn khoản phải trả' : formatVnd(totalPayable)}
                </strong>
                <p className="text-xs text-muted mt-1">
                  {totalReceivable > 0n ? `Bạn được hoàn lại ${formatVnd(totalReceivable)} từ các thành viên` : 'Các khoản công nợ đã được xác nhận'}
                </p>
              </div>

              <div className="flex items-center gap-3 bg-surface-raised px-4 py-3 rounded-2xl border border-border shrink-0">
                <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center">
                  <Users size={20} />
                </div>
                <div>
                  <strong className="text-xs font-bold text-text block">Không gian chia tiền</strong>
                  <span className="text-[11px] text-muted">{connectionMembers.length} thành viên</span>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-border flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-muted">
                {pendingExpenses.length} đề nghị chia · {pendingSettlements.length} đề nghị thanh toán đang chờ
              </span>
              <CommonButton
                type="button"
                variant="secondary"
                onClick={() => void disconnect()}
                disabled={busy}
                className="!min-h-[36px] text-xs !text-rose-500 hover:!bg-rose-500/10 px-3"
              >
                <LogOut size={14} />
                <span>{connectionMembers.find(member => member.user_id === userId)?.role === 'owner' ? 'Đóng nhóm' : 'Rời nhóm'}</span>
              </CommonButton>
            </div>
          </section>

          {/* Group Members Panel */}
          <section className="bg-surface border border-border rounded-3xl p-5 sm:p-6 shadow-xs space-y-4" aria-label="Thành viên nhóm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-accent/10 text-accent mb-1">
                  NHÓM CHIA TIỀN
                </div>
                <h2 className="text-lg font-bold text-text">{connectionMembers.length} thành viên</h2>
                <p className="text-xs text-muted">Không gian riêng cho các khoản đã được chia sẻ.</p>
              </div>
              <CommonButton
                type="button"
                variant="secondary"
                onClick={() => void createInvite(connection?.id)}
                disabled={busy || !connection || connectionMembers.length >= 20}
                className="!min-h-[40px] text-xs px-3.5 self-start sm:self-center"
              >
                <Link2 size={15} />
                <span>{connectionMembers.length >= 20 ? 'Đã đủ 20 người' : 'Mời thành viên'}</span>
              </CommonButton>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {connectionMembers.map(member => {
                const balance = balancesForConnection.find(row => row.partner_id === member.user_id)
                const amount = balance ? BigInt(balance.amount_owed_by_me_bigint) : 0n
                const balanceLabel = member.user_id === userId
                  ? 'Số dư cá nhân'
                  : amount > 0n
                    ? `Bạn nợ ${formatVnd(amount)}`
                    : amount < 0n
                      ? `Được nhận ${formatVnd(-amount)}`
                      : 'Đã cân bằng'

                return (
                  <div key={member.user_id} className="bg-surface-raised border border-border/70 rounded-2xl p-3 flex items-center gap-3">
                    <span className="w-10 h-10 rounded-full bg-accent/15 text-accent font-bold text-sm flex items-center justify-center shrink-0 overflow-hidden">
                      {member.avatar_url ? (
                        <img src={member.avatar_url} alt={member.display_name} className="w-full h-full object-cover" />
                      ) : (
                        member.display_name.slice(0, 1).toLocaleUpperCase('vi-VN')
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <strong className="text-xs font-bold text-text truncate block">
                        {member.display_name}{member.user_id === userId ? ' (Bạn)' : ''}
                      </strong>
                      <span className="text-[11px] text-muted block truncate">
                        {member.role === 'owner' ? 'Chủ nhóm' : 'Thành viên'} · <span className={amount > 0n ? 'text-rose-500 font-semibold' : amount < 0n ? 'text-emerald-500 font-semibold' : ''}>{balanceLabel}</span>
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>

            {inviteUrl && (
              <div className="bg-surface-raised border border-border rounded-2xl p-4 space-y-2 mt-3">
                <label htmlFor="invite-group-link" className="text-xs font-semibold text-text block">Liên kết mời nhóm · hết hạn sau 48 giờ</label>
                <div className="flex items-center gap-2">
                  <CommonInput id="invite-group-link" ref={inviteLinkRef} readOnly value={inviteUrl} onFocus={event => event.currentTarget.select()} className="text-xs" />
                  <CommonButton type="button" variant="secondary" onClick={() => void copyInvite()} aria-label="Sao chép liên kết mời nhóm" className="shrink-0 !min-h-[42px] px-3">
                    {copied ? <Check size={16} className="text-emerald-500" /> : <Clipboard size={16} />}
                  </CommonButton>
                </div>
                <small className="text-[11px] text-muted block">Liên kết dùng một lần. Chỉ chia sẻ với đúng thành viên cần tham gia.</small>
              </div>
            )}
          </section>

          {/* Quick Actions Bar (Add Bill / Request Payment / Settle) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <CommonButton
              type="button"
              variant={showBillForm ? 'secondary' : 'primary'}
              onClick={() => setShowBillForm(v => !v)}
              className="w-full !min-h-[48px] text-sm font-bold shadow-xs justify-between px-5"
            >
              <div className="flex items-center gap-2">
                <Receipt size={18} />
                <span>{showBillForm ? 'Đóng biểu mẫu chia tiền' : 'Thêm khoản chi chung'}</span>
              </div>
              {showBillForm ? <ChevronUp size={18} /> : <Plus size={18} />}
            </CommonButton>

            <CommonButton
              type="button"
              variant={showPaymentRequestForm ? 'secondary' : 'secondary'}
              onClick={() => setShowPaymentRequestForm(v => !v)}
              className="w-full !min-h-[48px] text-sm font-bold shadow-xs justify-between px-5"
            >
              <div className="flex items-center gap-2">
                <Send size={17} />
                <span>{showPaymentRequestForm ? 'Đóng nhắc thanh toán' : 'Gửi nhắc thanh toán'}</span>
              </div>
              {showPaymentRequestForm ? <ChevronUp size={18} /> : <Plus size={18} />}
            </CommonButton>
          </div>

          {/* Shared Bill Composer Form */}
          {showBillForm && (
            <section className="bg-surface border-2 border-accent/20 rounded-3xl p-5 sm:p-7 shadow-md space-y-6 animate-in fade-in slide-in-from-top-2 duration-200">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-bold text-accent uppercase tracking-wider block">KHOẢN CHI CHUNG · KHÔNG TÍNH VÀO CHI TIÊU RIÊNG</span>
                  <h3 className="text-xl font-bold text-text mt-0.5">Tạo hóa đơn chia tiền</h3>
                </div>
                <CommonButton type="button" variant="secondary" className="!w-9 !h-9 !p-0 rounded-full" onClick={() => setShowBillForm(false)} aria-label="Đóng biểu mẫu">
                  <X size={18} />
                </CommonButton>
              </div>

              <ReceiptAutofill onApply={(suggestion) => {
                setIdempotencyKey(createUuid())
                setScannedBillTotal(suggestion.total)
                if (suggestion.merchant) setDescription(suggestion.merchant)
                if (suggestion.accountingDate) setDate(suggestion.accountingDate)
                const suggestions = suggestion.items.length ? suggestion.items : suggestion.total ? [{ name: suggestion.merchant || 'Tổng hóa đơn', quantity: '1', unitPrice: suggestion.total, confidence: null }] : []
                if (suggestions.length) setBillItems(suggestions.map(item => ({ ...newBillItem(), name: item.name, quantity: item.quantity, unitPrice: item.unitPrice })))
              }} />

              <form onSubmit={submitBill} className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="shared-description" className="text-xs font-semibold text-text block mb-1">Tên khoản chi</label>
                    <CommonInput
                      id="shared-description"
                      value={description}
                      onChange={event => { setIdempotencyKey(createUuid()); setDescription(event.target.value) }}
                      placeholder="Ví dụ: Ăn lẩu Haidilao, tiền trọ..."
                      maxLength={200}
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="shared-date" className="text-xs font-semibold text-text block mb-1">Ngày ghi sổ</label>
                    <CommonInput
                      id="shared-date"
                      type="date"
                      value={date}
                      onChange={event => { setIdempotencyKey(createUuid()); setDate(event.target.value) }}
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="shared-category" className="text-xs font-semibold text-text block mb-1">Danh mục cá nhân (tùy chọn)</label>
                    <CommonDropdown
                      id="shared-category"
                      value={categoryId}
                      onChange={event => { setIdempotencyKey(createUuid()); setCategoryId(event.target.value) }}
                    >
                      <option value="">Không chọn</option>
                      {data.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                    </CommonDropdown>
                  </div>
                </div>

                {/* Items in Bill */}
                <div className="space-y-4 pt-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-text">Các món trong hóa đơn</h4>
                      <p className="text-[11px] text-muted">Phần chia được tính theo từng món; dư 1đ làm tròn theo ID ổn định.</p>
                    </div>
                    <CommonButton
                      type="button"
                      variant="secondary"
                      onClick={() => { setIdempotencyKey(createUuid()); setBillItems(items => [...items, newBillItem()]) }}
                      className="!min-h-[36px] text-xs px-3"
                    >
                      <Plus size={15} />
                      <span>Thêm món</span>
                    </CommonButton>
                  </div>

                  <div className="space-y-4">
                    {calculatedItems.map((item, index) => {
                      const selectedMembers = item.participantIds ?? participantIds
                      const allocatedForOthers = item.allocations.filter(share => share.participantId !== userId).reduce((sum, share) => sum + share.amount, 0n)

                      return (
                        <div key={item.id} className="bg-surface-raised border border-border rounded-2xl p-4 sm:p-5 space-y-3 relative">
                          <div className="flex items-center justify-between pb-2 border-b border-border/60">
                            <span className="text-xs font-bold text-accent">Món #{index + 1}</span>
                            {billItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() => { setIdempotencyKey(createUuid()); setBillItems(items => items.filter(c => c.id !== item.id)) }}
                                className="text-muted hover:text-rose-500 p-1 transition-colors"
                                aria-label={`Xóa món ${index + 1}`}
                              >
                                <Trash2 size={16} />
                              </button>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                            <div className="sm:col-span-5">
                              <label htmlFor={`item-name-${item.id}`} className="text-[11px] font-semibold text-muted block mb-1">Tên món</label>
                              <CommonInput
                                id={`item-name-${item.id}`}
                                value={item.name}
                                onChange={event => updateItem(item.id, { name: event.target.value })}
                                placeholder="Tên món ăn, sản phẩm..."
                                maxLength={120}
                                required
                              />
                            </div>

                            <div className="sm:col-span-2">
                              <label htmlFor={`item-qty-${item.id}`} className="text-[11px] font-semibold text-muted block mb-1">Số lượng</label>
                              <CommonInput
                                id={`item-qty-${item.id}`}
                                inputMode="decimal"
                                value={item.quantity}
                                onChange={event => updateItem(item.id, { quantity: event.target.value.replace(/[^0-9.,]/g, '') })}
                                required
                              />
                            </div>

                            <div className="sm:col-span-3">
                              <label htmlFor={`item-price-${item.id}`} className="text-[11px] font-semibold text-muted block mb-1">Đơn giá (₫)</label>
                              <CommonInput
                                id={`item-price-${item.id}`}
                                inputMode="numeric"
                                value={item.unitPrice}
                                onChange={event => updateItem(item.id, { unitPrice: normalizeVndInput(event.target.value) })}
                                placeholder="0"
                                required
                              />
                              <AmountInWords id={`item-price-${item.id}`} value={item.unitPrice} />
                            </div>

                            <div className="sm:col-span-2">
                              <label htmlFor={`item-split-${item.id}`} className="text-[11px] font-semibold text-muted block mb-1">Cách chia</label>
                              <CommonDropdown
                                id={`item-split-${item.id}`}
                                value={item.mode}
                                onChange={event => updateItem(item.id, { mode: event.target.value as 'equal' | 'custom' | 'percent' })}
                              >
                                <option value="equal">Chia đều</option>
                                <option value="percent">Theo %</option>
                                <option value="custom">Nhập tiền</option>
                              </CommonDropdown>
                            </div>
                          </div>

                          {/* Member allocation selector */}
                          <div className="pt-2">
                            <label className="text-[11px] font-bold text-muted uppercase tracking-wider block mb-2">Thành viên chịu món này</label>
                            <div className="flex flex-wrap gap-2">
                              {connectionMembers.map(member => {
                                const checked = selectedMembers.includes(member.user_id)
                                return (
                                  <label
                                    key={member.user_id}
                                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-all ${
                                      checked
                                        ? 'bg-accent/10 border-accent text-accent'
                                        : 'bg-surface border-border text-muted hover:text-text'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={event => {
                                        const next = new Set(selectedMembers)
                                        if (event.target.checked) next.add(member.user_id); else next.delete(member.user_id)
                                        updateItem(item.id, { participantIds: [...next] })
                                      }}
                                      className="rounded text-accent focus:ring-accent"
                                    />
                                    <span>{member.display_name}</span>
                                  </label>
                                )
                              })}
                            </div>
                          </div>

                          {/* Custom / Percent Shares */}
                          {item.mode !== 'equal' && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
                              {selectedMembers.map(memberId => {
                                const member = connectionMembers.find(m => m.user_id === memberId)
                                return (
                                  <div key={memberId}>
                                    <label htmlFor={`item-share-${item.id}-${memberId}`} className="text-[11px] font-semibold text-muted block mb-1">
                                      {member?.display_name ?? 'Thành viên'} ({item.mode === 'percent' ? '%' : '₫'})
                                    </label>
                                    <CommonInput
                                      id={`item-share-${item.id}-${memberId}`}
                                      inputMode={item.mode === 'percent' ? 'decimal' : 'numeric'}
                                      value={item.manualShares[memberId] ?? ''}
                                      onChange={event => updateItem(item.id, {
                                        manualShares: {
                                          ...item.manualShares,
                                          [memberId]: item.mode === 'percent' ? event.target.value.replace(/[^0-9.,]/g, '').replace(',', '.') : normalizeVndInput(event.target.value)
                                        }
                                      })}
                                      required
                                    />
                                  </div>
                                )
                              })}
                            </div>
                          )}

                          <div className="pt-2 flex items-center justify-between text-xs border-t border-border/50">
                            <span className="text-muted">Phần thành viên khác: <strong className="text-text">{formatVnd(allocatedForOthers)}</strong></span>
                            <span className="font-bold text-text">Thành tiền: <strong className="text-accent text-sm">{item.total === null ? '—' : formatVnd(item.total)}</strong></span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Total Summary */}
                <div className="bg-surface-raised border border-border rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <span className="text-xs text-muted block">Tổng hóa đơn:</span>
                    <strong className="text-2xl font-black text-text block">{formatVnd(billTotal)}</strong>
                    <span className="text-xs text-accent font-medium">Phần các thành viên khác chịu: {formatVnd(partnerShareTotal)}</span>
                    {scannedBillTotal && billTotal.toString() !== scannedBillTotal && (
                      <p className="text-xs text-amber-500 font-medium mt-1">
                        Tổng các món đang khác tổng OCR đọc được ({formatVnd(scannedBillTotal)}). Vui lòng kiểm tra lại.
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <CommonButton type="button" variant="secondary" onClick={() => setShowBillForm(false)} className="!min-h-[44px] px-4">
                      Hủy
                    </CommonButton>
                    <CommonButton type="submit" variant="primary" disabled={busy} className="!min-h-[44px] px-6 shadow-md">
                      {busy ? 'Đang ghi…' : 'Gửi xác nhận chia tiền'}
                    </CommonButton>
                  </div>
                </div>
              </form>
            </section>
          )}

          {/* Payment Request Form Drawer */}
          {showPaymentRequestForm && (
            <section className="bg-surface border-2 border-accent/20 rounded-3xl p-5 sm:p-6 shadow-md space-y-4 animate-in fade-in slide-in-from-top-2 duration-200">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-bold text-accent uppercase tracking-wider block">THỎA THUẬN THANH TOÁN</span>
                  <h3 className="text-lg font-bold text-text mt-0.5">Tạo lời nhắc thanh toán</h3>
                </div>
                <CommonButton type="button" variant="secondary" className="!w-9 !h-9 !p-0 rounded-full" onClick={() => setShowPaymentRequestForm(false)} aria-label="Đóng biểu mẫu">
                  <X size={18} />
                </CommonButton>
              </div>

              <form onSubmit={createPaymentRequest} className="space-y-4">
                <ReceiptAutofill onApply={(suggestion) => {
                  setPaymentRequestKey(createUuid())
                  if (suggestion.total) setPaymentRequestAmount(suggestion.total)
                  if (suggestion.merchant || suggestion.items.length) setPaymentRequestNote([suggestion.merchant, suggestion.items.map(item => item.name).join(', ')].filter(Boolean).join(' · '))
                }} />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="payment-request-target" className="text-xs font-semibold text-text block mb-1">Gửi đến thành viên</label>
                    <CommonDropdown
                      id="payment-request-target"
                      value={paymentRequestTarget}
                      onChange={event => { setPaymentRequestTarget(event.target.value); setPaymentRequestKey(createUuid()) }}
                      required
                    >
                      <option value="">Chọn người cần thanh toán</option>
                      {connectionMembers.filter(member => member.user_id !== userId).map(member => (
                        <option key={member.user_id} value={member.user_id}>{member.display_name}</option>
                      ))}
                    </CommonDropdown>
                  </div>

                  <div>
                    <label htmlFor="payment-request-amount" className="text-xs font-semibold text-text block mb-1">Số tiền cần thanh toán (₫)</label>
                    <CommonInput
                      id="payment-request-amount"
                      inputMode="numeric"
                      value={paymentRequestAmount}
                      onChange={event => { setPaymentRequestAmount(normalizeVndInput(event.target.value)); setPaymentRequestKey(createUuid()) }}
                      placeholder="0"
                      required
                    />
                    <AmountInWords id="payment-request-amount" value={paymentRequestAmount} />
                  </div>

                  <div>
                    <label htmlFor="payment-request-note" className="text-xs font-semibold text-text block mb-1">Nội dung</label>
                    <CommonInput
                      id="payment-request-note"
                      value={paymentRequestNote}
                      maxLength={240}
                      onChange={event => { setPaymentRequestNote(event.target.value); setPaymentRequestKey(createUuid()) }}
                      placeholder="Ví dụ: Tiền ăn tối hôm qua..."
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="payment-request-due" className="text-xs font-semibold text-text block mb-1">Hạn thanh toán (tùy chọn)</label>
                    <CommonInput
                      id="payment-request-due"
                      type="date"
                      value={paymentRequestDueDate}
                      onChange={event => { setPaymentRequestDueDate(event.target.value); setPaymentRequestKey(createUuid()) }}
                    />
                  </div>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-border">
                  <small className="text-[11px] text-muted">Lời nhắc chưa ghi nhận tiền đã trả. Sau khi chuyển khoản, dùng mục “Ghi nhận trả tiền” bên dưới.</small>
                  <CommonButton type="submit" variant="primary" disabled={busy} className="!min-h-[44px] px-5 shadow-sm">
                    Gửi lời nhắc
                  </CommonButton>
                </div>
              </form>
            </section>
          )}

          {/* Settle Debt Section (When Payable > 0) */}
          {payableBalances.length > 0 && (
            <section className="bg-gradient-to-r from-emerald-500/10 via-surface to-surface border border-emerald-500/20 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
              <div>
                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block">ĐỐI SOÁT CÔNG NỢ</span>
                <h3 className="text-lg font-bold text-text mt-0.5">Ghi nhận trả tiền</h3>
                <p className="text-xs text-muted">Chọn người nhận và ví của bạn. Tiền chỉ được ghi nhận sau khi người nhận xác nhận.</p>
              </div>

              <ReceiptAutofill onApply={(suggestion) => { setSettlementKey(createUuid()); if (suggestion.total) setSettlementAmount(suggestion.total) }} />

              <form onSubmit={createSettlement} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="settlement-member" className="text-xs font-semibold text-text block mb-1">Thanh toán cho</label>
                  <CommonDropdown
                    id="settlement-member"
                    value={settlementBalance?.partner_id ?? ''}
                    onChange={event => { setSettlementReceiverId(event.target.value); setSettlementKey(createUuid()); setSettlementAmount('') }}
                    required
                  >
                    {payableBalances.map(balance => {
                      const member = connectionMembers.find(item => item.user_id === balance.partner_id)
                      return (
                        <option key={balance.partner_id} value={balance.partner_id}>
                          {member?.display_name ?? 'Thành viên'} · {formatVnd(BigInt(balance.amount_owed_by_me_bigint))}
                        </option>
                      )
                    })}
                  </CommonDropdown>
                </div>

                <div>
                  <label htmlFor="settlement-amount" className="text-xs font-semibold text-text block mb-1">Số tiền (tối đa {formatVnd(netAmount)})</label>
                  <CommonInput
                    id="settlement-amount"
                    inputMode="numeric"
                    value={settlementAmount}
                    onChange={event => { setSettlementKey(createUuid()); setSettlementAmount(normalizeVndInput(event.target.value)) }}
                    placeholder="0"
                    required
                  />
                  <AmountInWords id="settlement-amount" value={settlementAmount} />
                </div>

                <div className="sm:col-span-3 flex justify-end pt-2">
                  <CommonButton type="submit" variant="primary" disabled={busy} className="!min-h-[44px] px-6 shadow-sm">
                    Gửi đề nghị trả tiền
                  </CommonButton>
                </div>
              </form>
            </section>
          )}

          {/* Payment Requests List */}
          {data.paymentRequests.filter(request => request.connection_id === selectedId).length > 0 && (
            <section className="bg-surface border border-border rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
              <div>
                <span className="text-[11px] font-bold text-muted uppercase tracking-wider block">THỎA THUẬN THANH TOÁN</span>
                <h3 className="text-lg font-bold text-text mt-0.5">Các lời nhắc thanh toán</h3>
              </div>

              <div className="space-y-3">
                {data.paymentRequests.filter(request => request.connection_id === selectedId).map(request => {
                  const requester = connectionMembers.find(m => m.user_id === request.requester_id)?.display_name ?? 'Thành viên'
                  const payer = connectionMembers.find(m => m.user_id === request.payer_id)?.display_name ?? 'Thành viên'
                  const pending = request.status === 'pending'
                  const statusLabel = request.status === 'pending' ? 'Đang chờ' : request.status === 'accepted' ? 'Đã chấp nhận' : request.status === 'declined' ? 'Đã từ chối' : 'Đã hủy'

                  return (
                    <article key={request.id} className="bg-surface-raised border border-border rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <span className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center shrink-0">
                          <HandCoins size={20} />
                        </span>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <strong className="text-base font-bold text-text">{formatVnd(BigInt(request.amount_bigint))}</strong>
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              pending ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400' :
                              request.status === 'accepted' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' :
                              'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            }`}>
                              {statusLabel}
                            </span>
                          </div>
                          <p className="text-xs text-text font-medium mt-0.5">{request.note}</p>
                          <small className="text-[11px] text-muted">
                            {requester} đề nghị {payer}{request.due_date ? ` · Hạn ${formatDate(request.due_date)}` : ''}
                          </small>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-center">
                        {pending && request.payer_id === userId && (
                          <>
                            <CommonButton type="button" variant="primary" disabled={busy} onClick={() => void resolvePaymentRequest(request, 'accept')} className="!min-h-[36px] text-xs px-3">
                              Chấp nhận
                            </CommonButton>
                            <CommonButton type="button" variant="secondary" disabled={busy} onClick={() => void resolvePaymentRequest(request, 'decline')} className="!min-h-[36px] text-xs px-3 !text-rose-500">
                              Từ chối
                            </CommonButton>
                          </>
                        )}
                        {pending && request.requester_id === userId && (
                          <CommonButton type="button" variant="secondary" disabled={busy} onClick={() => void resolvePaymentRequest(request, 'cancel')} className="!min-h-[36px] text-xs px-3 !text-rose-500">
                            Hủy lời nhắc
                          </CommonButton>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            </section>
          )}

          {/* Shared Activity Feed */}
          <section className="bg-surface border border-border rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
            <div>
              <span className="text-[11px] font-bold text-muted uppercase tracking-wider block">NHẬT KÝ CHIA TIỀN</span>
              <h3 className="text-lg font-bold text-text mt-0.5">Hoạt động gần đây</h3>
              <p className="text-xs text-muted">Đề nghị đang chờ không làm thay đổi số dư công nợ cho đến khi xác nhận.</p>
            </div>

            {pendingForMe > 0 && (
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-800 dark:text-amber-200 text-xs sm:text-sm flex items-center gap-2.5">
                <HandCoins size={18} className="text-amber-500 shrink-0" />
                <span className="font-semibold">{pendingForMe} khoản chia đang chờ bạn xác nhận</span>
              </div>
            )}

            {activityRecords.length === 0 ? (
              <div className="text-center py-12 px-4 space-y-3 bg-surface-raised/40 rounded-2xl border border-dashed border-border">
                <div className="w-14 h-14 rounded-2xl bg-surface-raised text-muted mx-auto flex items-center justify-center">
                  <HandCoins size={28} />
                </div>
                <h4 className="text-base font-bold text-text">Chưa có hoạt động chia tiền</h4>
                <p className="text-xs text-muted max-w-sm mx-auto">
                  Ghi hóa đơn đầu tiên từ nút “Thêm khoản chi chung” để bắt đầu sổ chung với các thành viên.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {activityRecords.map(renderActivity)}
              </div>
            )}

            {hasMoreActivity && (
              <div className="pt-3 text-center">
                <CommonButton
                  type="button"
                  variant="secondary"
                  onClick={() => void loadMoreActivity()}
                  disabled={loadingMore}
                  className="!min-h-[42px] px-6 text-xs font-semibold"
                >
                  {loadingMore ? 'Đang tải thêm…' : 'Tải thêm hoạt động'}
                </CommonButton>
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  )
}
