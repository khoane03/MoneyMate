import { Button as CommonButton, Checkbox, Input as CommonInput, Dropdown as CommonDropdown, Textarea as CommonTextarea } from '../../shared/ui/Controls'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Bell,
  Check,
  Clipboard,
  LoaderCircle,
  Megaphone,
  RotateCw,
  Save,
  ShieldCheck,
  Tags,
  Users,
  LockKeyhole,
  WifiOff,
  UnlockKeyhole,
  CircleCheck,
  UserRound,
  Activity,
  Network,
  Ban,
  UserRoundCheck,
  Plus,
  ShieldAlert,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Layers,
  Terminal,
  X
} from 'lucide-react'
import { supabase } from '../../shared/lib/supabase'
import { parsePublicNoticeInput, parseSystemCategoryInput, type SystemCategoryInput } from '../../shared/lib/adminValidation'
import { formatDate, formatDateTime } from '../../shared/lib/dateFormat'
import { useConfirm } from '../../shared/ui/useConfirm'

type UserRecord = {
  id: string
  email: string
  created_at: string
  last_sign_in_at: string | null
  email_confirmed_at: string | null
  banned_until: string | null
  is_admin?: boolean
}
type LockedUserRecord = Omit<UserRecord, 'banned_until'> & { banned_until: string }
type CategoryRecord = { id: string; kind: 'income' | 'expense'; name: string; icon: string | null; color: string | null }
type PublicSettings = { notice_active: boolean; notice_title: string; notice_body: string; updated_at: string }
type UsageMetrics = { total_accounts: number; total_visits: number; visits_30d: number; total_requests: number; active_accounts_30d: number }
type ApiLogRecord = {
  id: string
  created_at: string
  user_id: string | null
  method: string
  url: string
  ip_address: string | null
  status_code: number
  duration_ms: number | null
  request_headers: Record<string, unknown> | null
  query_params: Record<string, unknown> | null
  request_body: unknown
  response_body: unknown
  user_agent: string | null
  source: string
}
type AdminAction =
  | 'status'
  | 'list_users'
  | 'list_accounts'
  | 'list_locked_users'
  | 'get_usage_metrics'
  | 'ban_user'
  | 'unban_user'
  | 'list_categories'
  | 'save_category'
  | 'delete_category'
  | 'get_public_settings'
  | 'save_public_settings'
  | 'list_api_logs'
type AdminResponse<T> = T & { error?: string }
type AdminError = Error & { code?: string }

const emptyCategory: Omit<SystemCategoryInput, 'id'> = { kind: 'expense', name: '', icon: '', color: '#5D7B6F' }
const emptySettings: PublicSettings = { notice_active: false, notice_title: '', notice_body: '', updated_at: '' }

async function callAdmin<T>(action: AdminAction, fields: Record<string, unknown> = {}): Promise<AdminResponse<T>> {
  if (!supabase) throw Object.assign(new Error('Supabase chưa được cấu hình.'), { code: 'not_configured' })
  const { data, error } = await supabase.functions.invoke('admin', { body: { action, ...fields } })
  if (error) {
    let payload: { error?: string; code?: string; message?: string } | null = null
    if ('context' in error && error.context && typeof error.context === 'object' && 'clone' in error.context) {
      try { payload = await (error.context as Response).clone().json() } catch { payload = null }
    }
    const code = payload?.error ?? payload?.code ?? error.message
    throw Object.assign(new Error(code), { code }) as AdminError
  }
  if (!data) throw Object.assign(new Error('Máy chủ không trả dữ liệu.'), { code: 'empty_response' })
  return data as AdminResponse<T>
}

function friendlyAdminError(error: unknown) {
  const code = (error as AdminError)?.code ?? ''
  if (code === 'admin_access_required') return 'Tài khoản này chưa được cấp quyền quản trị.'
  if (code === 'admin_schema_unavailable') return 'Chưa áp dụng migration 202611070005_admin_console trên Supabase.'
  if (code === 'category_name_exists') return 'Đã có danh mục hệ thống cùng tên và loại.'
  if (code === 'category_in_use_or_delete_failed') return 'Danh mục đang được giao dịch hoặc ngân sách sử dụng nên không thể xóa.'
  if (code === 'cannot_ban_admin') return 'Không thể khóa một tài khoản quản trị.'
  if (code === 'cannot_modify_admin_account') return 'Không thể khóa hoặc mở khóa tài khoản quản trị.'
  if (code === 'accounts_unavailable') return 'Không tải được toàn bộ tài khoản. Hãy thử lại sau.'
  if (code === 'usage_metrics_unavailable') return 'Chưa tải được số liệu truy cập và requests.'
  if (code === 'admins_unavailable' || code === 'admin_account_details_unavailable') return 'Không tải được danh sách tài khoản quản trị. Hãy thử lại sau.'
  if (code === 'locked_users_unavailable') return 'Không tải được danh sách tài khoản đang bị khóa. Hãy thử tải lại.'
  if (code === 'invalid_locked_user_cursor') return 'Danh sách tài khoản bị khóa đã thay đổi. Hãy tải lại để làm mới.'
  if (code === 'function_not_found' || code.includes('not found') || code.includes('Failed to send a request')) return 'Edge Function admin chưa được triển khai hoặc chưa cấu hình đúng.'
  if (code === 'invalid_public_notice') return 'Thông báo đang bật cần có tiêu đề và nội dung; tiêu đề tối đa 100 ký tự, nội dung tối đa 500 ký tự.'
  if (code === 'settings_unavailable') return 'Chưa tải được cấu hình thông báo hệ thống. Kiểm tra bảng app_public_settings và các migration quản trị.'
  if (code === 'settings_update_failed') return 'Không lưu được thông báo hệ thống. Kiểm tra migration 202611070007_admin_notice_notifications.'
  if (code === 'admin_function_not_configured') return 'Thiếu cấu hình máy chủ cho Edge Function admin.'
  if (code === 'api_logs_unavailable') return 'Chưa tải được nhật ký API. Kiểm tra migration 202611290004_api_request_logs.'
  if (code === 'unknown_admin_action') return 'Edge Function admin trên Supabase chưa được deploy bản mới nhất.'
  if (code === 'NOT_FOUND') return 'Edge Function admin chưa được triển khai trên Supabase.'
  return 'Không hoàn tất được thao tác quản trị. Tải lại dữ liệu và thử lại.'
}

export function AdminPage() {
  const confirm = useConfirm()
  const [userId, setUserId] = useState('')
  const [access, setAccess] = useState<'checking' | 'admin' | 'denied' | 'setup' | 'error'>('checking')
  const [tab, setTab] = useState<'users' | 'categories' | 'settings' | 'apis'>('users')
  const [accountView, setAccountView] = useState<'all' | 'admins' | 'locked'>('all')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [dataLoading, setDataLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [users, setUsers] = useState<UserRecord[]>([])
  const [allAccounts, setAllAccounts] = useState<UserRecord[]>([])
  const [allAccountsPage, setAllAccountsPage] = useState(1)
  const [hasMoreAccounts, setHasMoreAccounts] = useState(false)
  const [userPage, setUserPage] = useState(1)
  const [hasMoreUsers, setHasMoreUsers] = useState(false)
  const [lockedUsers, setLockedUsers] = useState<LockedUserRecord[]>([])
  const [lockedCursor, setLockedCursor] = useState<number | null>(null)
  const [hasMoreLocked, setHasMoreLocked] = useState(false)
  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [categoryPage, setCategoryPage] = useState(1)
  const [hasMoreCategories, setHasMoreCategories] = useState(false)
  const [categoryForm, setCategoryForm] = useState<SystemCategoryInput>({ id: null, ...emptyCategory })
  const [settings, setSettings] = useState<PublicSettings>(emptySettings)
  const [metrics, setMetrics] = useState<UsageMetrics | null>(null)
  const [metricsLoading, setMetricsLoading] = useState(true)
  const [apiLogs, setApiLogs] = useState<ApiLogRecord[]>([])
  const [apiLogsPage, setApiLogsPage] = useState(1)
  const [apiLogsTotal, setApiLogsTotal] = useState(0)
  const [hasMoreApiLogs, setHasMoreApiLogs] = useState(false)
  const [apiMethodFilter, setApiMethodFilter] = useState('ALL')
  const [apiSourceFilter, setApiSourceFilter] = useState('all')
  const [apiStatusFilter, setApiStatusFilter] = useState('all')
  const [apiDateFrom, setApiDateFrom] = useState('')
  const [apiDateTo, setApiDateTo] = useState('')
  const [apiSearch, setApiSearch] = useState('')
  const [groupSimilarApis, setGroupSimilarApis] = useState(true)
  const [expandedApiGroups, setExpandedApiGroups] = useState<Record<string, boolean>>({})
  const [selectedApiLog, setSelectedApiLog] = useState<ApiLogRecord | null>(null)

  const refreshUsers = useCallback(async (page: number) => {
    const result = await callAdmin<{ users: UserRecord[]; page: number; has_more: boolean }>('list_users', { page })
    setUsers(result.users ?? []); setUserPage(page); setHasMoreUsers(Boolean(result.has_more))
  }, [])
  const refreshAllAccounts = useCallback(async (page: number) => {
    const result = await callAdmin<{ users: UserRecord[]; page: number; has_more: boolean }>('list_accounts', { page })
    setAllAccounts(result.users ?? []); setAllAccountsPage(page); setHasMoreAccounts(Boolean(result.has_more))
  }, [])
  const refreshMetrics = useCallback(async () => {
    setMetricsLoading(true)
    try {
      const result = await callAdmin<{ metrics: UsageMetrics }>('get_usage_metrics')
      setMetrics(result.metrics)
    } finally { setMetricsLoading(false) }
  }, [])
  const refreshLockedUsers = useCallback(async (append = false) => {
    const result = await callAdmin<{ users: LockedUserRecord[]; next_cursor: number | null; has_more: boolean }>('list_locked_users', append && lockedCursor ? { cursor: lockedCursor } : {})
    setLockedUsers(current => append ? [...current, ...(result.users ?? [])] : result.users ?? [])
    setLockedCursor(result.next_cursor ?? null); setHasMoreLocked(Boolean(result.has_more))
  }, [lockedCursor])
  const refreshCategories = useCallback(async (page = 1, append = false) => {
    const result = await callAdmin<{ categories: CategoryRecord[]; page: number; has_more: boolean }>('list_categories', { page })
    setCategories(current => append ? [...current, ...(result.categories ?? [])] : result.categories ?? [])
    setCategoryPage(page); setHasMoreCategories(Boolean(result.has_more))
  }, [])
  const refreshSettings = useCallback(async () => {
    const result = await callAdmin<{ settings: PublicSettings }>('get_public_settings')
    setSettings(result.settings ?? emptySettings)
  }, [])
  const refreshApiLogs = useCallback(async (
    page = 1,
    method = apiMethodFilter,
    source = apiSourceFilter,
    statusGroup = apiStatusFilter,
    dateFrom = apiDateFrom,
    dateTo = apiDateTo,
    search = apiSearch,
  ) => {
    const result = await callAdmin<{ logs: ApiLogRecord[]; page: number; total: number; has_more: boolean }>('list_api_logs', {
      page,
      method,
      source,
      status_group: statusGroup,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      search,
    })
    setApiLogs(result.logs ?? [])
    setApiLogsPage(page)
    setApiLogsTotal(result.total ?? 0)
    setHasMoreApiLogs(Boolean(result.has_more))
  }, [apiMethodFilter, apiSourceFilter, apiStatusFilter, apiDateFrom, apiDateTo, apiSearch])

  const groupedApiLogs = useMemo(() => {
    const groups = new Map<string, {
      key: string
      method: string
      baseUrl: string
      source: string
      items: ApiLogRecord[]
      latest: ApiLogRecord
    }>()
    for (const log of apiLogs) {
      const baseUrl = log.url.split('?')[0] || log.url
      const key = `${log.method}|${baseUrl}`
      const existing = groups.get(key)
      if (existing) {
        existing.items.push(log)
      } else {
        groups.set(key, {
          key,
          method: log.method,
          baseUrl,
          source: log.source,
          items: [log],
          latest: log,
        })
      }
    }
    return [...groups.values()]
  }, [apiLogs])

  useEffect(() => {
    let mounted = true
    void (async () => {
      const { data } = await supabase?.auth.getUser() ?? { data: { user: null } }
      if (!mounted) return
      if (data.user) setUserId(data.user.id)
      try {
        await callAdmin<{ is_admin: boolean }>('status')
        if (!mounted) return
        setAccess('admin')
      } catch (cause) {
        if (!mounted) return
        const code = (cause as AdminError)?.code
        if (code === 'admin_access_required') { setAccess('denied'); return }
        if (code === 'admin_schema_unavailable') { setAccess('setup'); setError(friendlyAdminError(cause)); return }
        setAccess('error'); setError(friendlyAdminError(cause))
      }
    })()
    return () => { mounted = false }
  }, [])

  useEffect(() => {
    if (access !== 'admin') return
    setError(''); setDataLoading(true)
    const loader =
      tab === 'users'
        ? (accountView === 'all' ? refreshAllAccounts(1) : accountView === 'admins' ? refreshUsers(1) : refreshLockedUsers())
        : tab === 'categories'
          ? refreshCategories()
          : tab === 'apis'
            ? refreshApiLogs(1)
            : refreshSettings()
    void loader.catch(cause => setError(friendlyAdminError(cause))).finally(() => setDataLoading(false))
  }, [access, tab, accountView, refreshAllAccounts, refreshUsers, refreshLockedUsers, refreshCategories, refreshSettings, refreshApiLogs])

  useEffect(() => {
    if (access !== 'admin') return
    void refreshMetrics().catch(cause => setError(friendlyAdminError(cause)))
  }, [access, refreshMetrics])

  async function reload() {
    setBusy(true); setError('')
    try {
      if (tab === 'users') {
        if (accountView === 'all') await refreshAllAccounts(allAccountsPage)
        else if (accountView === 'admins') await refreshUsers(userPage)
        else await refreshLockedUsers()
      } else if (tab === 'categories') {
        await refreshCategories()
      } else if (tab === 'apis') {
        await refreshApiLogs(apiLogsPage)
      } else {
        await refreshSettings()
      }
      if (access === 'admin') await refreshMetrics()
      setNotice('Đã tải dữ liệu mới.')
    } catch (cause) {
      setError(friendlyAdminError(cause))
    } finally { setBusy(false) }
  }

  async function loadAdminPage(page: number) {
    setDataLoading(true); setError('')
    try { await refreshUsers(page) } catch (cause) { setError(friendlyAdminError(cause)) } finally { setDataLoading(false) }
  }

  async function loadMoreLockedUsers() {
    setDataLoading(true); setError('')
    try { await refreshLockedUsers(true) } catch (cause) { setError(friendlyAdminError(cause)) } finally { setDataLoading(false) }
  }

  async function unlockUser(user: UserRecord) {
    const accepted = await confirm({
      title: 'Mở khóa tài khoản?',
      description: `${user.email || user.id} sẽ có thể đăng nhập lại vào hệ thống.`,
      confirmLabel: 'Mở khóa',
      tone: 'warning'
    })
    if (!accepted) return
    setBusy(true); setError(''); setNotice('')
    try {
      await callAdmin('unban_user', { user_id: user.id })
      await refreshLockedUsers()
      setNotice('Đã mở khóa tài khoản thành công.')
    } catch (cause) {
      setError(friendlyAdminError(cause))
    } finally { setBusy(false) }
  }

  async function changeAccountAccess(user: UserRecord) {
    if (user.is_admin) return
    const banned = Boolean(user.banned_until && Date.parse(user.banned_until) > Date.now())
    const accepted = await confirm({
      title: banned ? 'Mở khóa tài khoản?' : 'Khóa tài khoản trong 30 ngày?',
      description: banned
        ? `${user.email || user.id} sẽ có thể đăng nhập lại.`
        : `${user.email || user.id} sẽ không thể đăng nhập trong 30 ngày. Thao tác được ghi vào nhật ký quản trị.`,
      confirmLabel: banned ? 'Mở khóa' : 'Khóa tài khoản',
      tone: banned ? 'warning' : 'danger',
    })
    if (!accepted) return
    setBusy(true); setError(''); setNotice('')
    try {
      await callAdmin(banned ? 'unban_user' : 'ban_user', { user_id: user.id })
      await refreshAllAccounts(allAccountsPage)
      setNotice(banned ? 'Đã mở khóa tài khoản.' : 'Đã khóa tài khoản trong 30 ngày.')
    } catch (cause) {
      setError(friendlyAdminError(cause))
    } finally { setBusy(false) }
  }

  async function copyBootstrap() {
    if (!userId) return
    const sql = `insert into public.admin_users(user_id,granted_by) values ('${userId}','${userId}') on conflict (user_id) do nothing;`
    try {
      await navigator.clipboard.writeText(sql)
      setCopied(true)
      setNotice('Đã sao chép câu lệnh cấp admin. Chỉ chạy trong SQL Editor của Supabase nếu đây là tài khoản quản trị bạn chọn.')
    } catch {
      setNotice(sql)
    }
  }

  async function saveCategory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setNotice('')
    const input = parseSystemCategoryInput(categoryForm)
    if (!input) { setError('Kiểm tra tên danh mục, loại và mã màu dạng #RRGGBB.'); return }
    setBusy(true)
    try {
      await callAdmin('save_category', { category: input })
      setCategoryForm({ id: null, ...emptyCategory })
      await refreshCategories()
      setNotice(input.id ? 'Đã cập nhật danh mục hệ thống.' : 'Đã thêm danh mục hệ thống.')
    } catch (cause) {
      setError(friendlyAdminError(cause))
    } finally { setBusy(false) }
  }

  async function deleteCategory(category: CategoryRecord) {
    const accepted = await confirm({
      title: 'Xóa danh mục hệ thống?',
      description: `Danh mục “${category.name}” sẽ bị xóa. Nếu đang được giao dịch hoặc ngân sách sử dụng, máy chủ sẽ từ chối thao tác.`,
      confirmLabel: 'Xóa danh mục',
      tone: 'danger'
    })
    if (!accepted) return
    setBusy(true); setError(''); setNotice('')
    try {
      await callAdmin('delete_category', { category_id: category.id })
      await refreshCategories()
      setNotice('Đã xóa danh mục hệ thống.')
    } catch (cause) {
      setError(friendlyAdminError(cause))
    } finally { setBusy(false) }
  }

  async function saveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setNotice('')
    const input = parsePublicNoticeInput({ active: settings.notice_active, title: settings.notice_title, body: settings.notice_body })
    if (!input) { setError(friendlyAdminError({ code: 'invalid_public_notice' })); return }
    setBusy(true)
    try {
      const result = await callAdmin<{ settings: PublicSettings }>('save_public_settings', { settings: input })
      setSettings(result.settings)
      setNotice('Đã cập nhật thông báo ứng dụng.')
    } catch (cause) {
      setError(friendlyAdminError(cause))
    } finally { setBusy(false) }
  }

  // State: Checking Access
  if (access === 'checking') {
    return (
      <section className="max-w-4xl mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-16 h-16 rounded-3xl bg-accent/10 text-accent mx-auto flex items-center justify-center animate-pulse">
          <LoaderCircle className="animate-spin" size={32} />
        </div>
        <div>
          <span className="text-xs font-bold text-accent uppercase tracking-wider">KHU VỰC QUẢN TRỊ</span>
          <h1 className="text-2xl font-bold text-text mt-1">Đang kiểm tra quyền truy cập</h1>
          <p className="text-xs sm:text-sm text-muted mt-1">Đang xác thực tài khoản với máy chủ bảo mật…</p>
        </div>
      </section>
    )
  }

  // State: Denied or Setup Required
  if (access === 'denied' || access === 'setup') {
    return (
      <section className="max-w-xl mx-auto px-4 py-12" aria-labelledby="admin-title">
        <div className="bg-surface border border-border rounded-3xl p-6 sm:p-8 shadow-sm space-y-5 text-center">
          <div className="w-16 h-16 rounded-3xl bg-rose-500/10 text-rose-500 mx-auto flex items-center justify-center">
            <LockKeyhole size={30} />
          </div>
          <div>
            <span className="text-xs font-bold text-rose-500 uppercase tracking-wider">KHU VỰC GIỚI HẠN</span>
            <h1 id="admin-title" className="text-2xl font-extrabold text-text mt-1">
              {access === 'denied' ? 'Tài khoản chưa có quyền quản trị' : 'Hệ thống chưa sẵn sàng'}
            </h1>
            <p className="text-xs sm:text-sm text-muted mt-2 leading-relaxed">
              {access === 'denied'
                ? 'Tài khoản hiện tại không có quyền xem hoặc sửa đổi cấu hình quản trị hệ thống.'
                : 'Máy chủ quản trị chưa được cấu hình đầy đủ. Hãy kiểm tra migration và Edge Function trên Supabase.'}
            </p>
          </div>

          {access === 'denied' && userId && (
            <div className="bg-surface-raised border border-border rounded-2xl p-4 text-left space-y-3">
              <span className="text-xs font-bold text-text block">Cấp quyền ban đầu qua SQL Supabase:</span>
              <div className="bg-background rounded-xl p-3 border border-border overflow-x-auto text-[11px] font-mono text-text">
                <code>{`insert into public.admin_users(user_id,granted_by) values ('${userId}','${userId}') on conflict (user_id) do nothing;`}</code>
              </div>
              <CommonButton
                type="button"
                variant="secondary"
                onClick={() => void copyBootstrap()}
                className="w-full !min-h-[42px] text-xs font-semibold"
              >
                {copied ? <Check size={15} className="text-emerald-500" /> : <Clipboard size={15} />}
                <span>{copied ? 'Đã sao chép câu lệnh' : 'Sao chép câu lệnh SQL'}</span>
              </CommonButton>
              <small className="text-[11px] text-muted block text-center">Chỉ người có quyền quản trị Supabase mới thực thi được lệnh này.</small>
            </div>
          )}
        </div>
      </section>
    )
  }

  // State: Connection Error
  if (access === 'error') {
    return (
      <section className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-16 h-16 rounded-3xl bg-amber-500/10 text-amber-500 mx-auto flex items-center justify-center">
          <WifiOff size={30} />
        </div>
        <div>
          <span className="text-xs font-bold text-amber-500 uppercase tracking-wider">LỖI KẾT NỐI</span>
          <h1 className="text-2xl font-bold text-text mt-1">Chưa thể mở khu vực quản trị</h1>
          <p className="text-xs sm:text-sm text-muted mt-2">{error}</p>
        </div>
        <CommonButton type="button" variant="primary" onClick={() => window.location.reload()} className="!min-h-[44px] px-6">
          <RotateCw size={16} />
          <span>Thử kết nối lại</span>
        </CommonButton>
      </section>
    )
  }

  // Main Admin Dashboard
  return (
    <section className="max-w-5xl mx-auto px-4 py-5 sm:py-6 space-y-6" aria-labelledby="admin-title">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-accent/10 text-accent mb-1.5">
            <ShieldAlert size={13} /> MONEYMATE · QUẢN TRỊ HỆ THỐNG
          </div>
          <h1 id="admin-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight">Trung tâm quản trị</h1>
          <p className="text-xs sm:text-sm text-muted mt-1">Quản lý tài khoản, danh mục mặc định và thông báo toàn hệ thống.</p>
        </div>
        <CommonButton
          type="button"
          variant="secondary"
          onClick={() => void reload()}
          disabled={busy}
          className="self-start sm:self-center !min-h-[42px] px-3.5"
        >
          <RotateCw className={busy ? 'animate-spin' : ''} size={16} />
          <span className="text-xs font-semibold">Tải lại dữ liệu</span>
        </CommonButton>
      </header>

      {/* Security Note */}
      <div className="p-3 rounded-2xl bg-surface-raised border border-border text-xs text-muted flex items-center gap-2.5">
        <ShieldCheck size={18} className="text-emerald-500 shrink-0" />
        <span>Quyền được bảo vệ chặt chẽ tại máy chủ. Số dư, ví, giao dịch và hóa đơn cá nhân hoàn toàn bảo mật và không hiển thị tại đây.</span>
      </div>

      {/* KPI Metrics Bento Grid */}
      <section className="space-y-3" aria-label="Số liệu sử dụng">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {/* Total Accounts */}
          <article className="bg-surface border border-border rounded-2xl p-4 sm:p-5 shadow-xs space-y-2">
            <div className="w-9 h-9 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center">
              <UserRound size={18} />
            </div>
            <div>
              <span className="text-[11px] font-semibold text-muted block uppercase tracking-wider">Tổng tài khoản</span>
              <strong className="text-xl sm:text-2xl font-black text-text block mt-0.5">
                {metricsLoading ? '…' : metrics?.total_accounts.toLocaleString('vi-VN') ?? '—'}
              </strong>
              <small className="text-[11px] text-muted">đã đăng ký trong Auth</small>
            </div>
          </article>

          {/* Visits */}
          <article className="bg-surface border border-border rounded-2xl p-4 sm:p-5 shadow-xs space-y-2">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
              <Activity size={18} />
            </div>
            <div>
              <span className="text-[11px] font-semibold text-muted block uppercase tracking-wider">Lượt truy cập</span>
              <strong className="text-xl sm:text-2xl font-black text-emerald-600 dark:text-emerald-400 block mt-0.5">
                {metricsLoading ? '…' : metrics?.total_visits.toLocaleString('vi-VN') ?? '—'}
              </strong>
              <small className="text-[11px] text-muted truncate block">
                {metrics ? `${metrics.visits_30d.toLocaleString('vi-VN')} trong 30 ngày` : 'phiên đã ghi nhận'}
              </small>
            </div>
          </article>

          {/* Requests */}
          <article className="bg-surface border border-border rounded-2xl p-4 sm:p-5 shadow-xs space-y-2">
            <div className="w-9 h-9 rounded-xl bg-purple-500/10 text-purple-500 flex items-center justify-center">
              <Network size={18} />
            </div>
            <div>
              <span className="text-[11px] font-semibold text-muted block uppercase tracking-wider">Yêu cầu (Requests)</span>
              <strong className="text-xl sm:text-2xl font-black text-purple-600 dark:text-purple-400 block mt-0.5">
                {metricsLoading ? '…' : metrics?.total_requests.toLocaleString('vi-VN') ?? '—'}
              </strong>
              <small className="text-[11px] text-muted">yêu cầu qua client</small>
            </div>
          </article>

          {/* Active 30d */}
          <article className="bg-surface border border-border rounded-2xl p-4 sm:p-5 shadow-xs space-y-2">
            <div className="w-9 h-9 rounded-xl bg-accent/10 text-accent flex items-center justify-center">
              <Users size={18} />
            </div>
            <div>
              <span className="text-[11px] font-semibold text-muted block uppercase tracking-wider">Tài khoản 30 ngày</span>
              <strong className="text-xl sm:text-2xl font-black text-accent block mt-0.5">
                {metricsLoading ? '…' : metrics?.active_accounts_30d.toLocaleString('vi-VN') ?? '—'}
              </strong>
              <small className="text-[11px] text-muted">có hoạt động gần đây</small>
            </div>
          </article>
        </div>
      </section>

      {/* Inline Feedback Alerts */}
      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs sm:text-sm flex items-center justify-between gap-3" role="alert">
          <div className="flex items-center gap-2">
            <AlertTriangle size={17} className="shrink-0 text-rose-500" />
            <span>{error}</span>
          </div>
          <CommonButton type="button" variant="secondary" className="!min-h-[32px] text-xs px-2.5" onClick={() => void reload()}>Thử lại</CommonButton>
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm flex items-center gap-2" role="status">
          <Check size={16} className="shrink-0 text-emerald-500" />
          <span>{notice}</span>
        </div>
      )}

      {/* Main Feature Tabs */}
      <nav className="flex p-1 bg-surface-raised border border-border rounded-2xl gap-1 overflow-x-auto" aria-label="Các mục quản trị">
        <button
          type="button"
          onClick={() => setTab('users')}
          className={`flex-1 min-w-[96px] py-2 sm:py-3 px-2.5 sm:px-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer ${
            tab === 'users'
              ? 'bg-accent text-white shadow-xs'
              : 'text-text hover:bg-surface'
          }`}
        >
          <Users size={16} />
          <span>Tài khoản</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('categories')}
          className={`flex-1 py-2.5 sm:py-3 px-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer ${
            tab === 'categories'
              ? 'bg-accent text-white shadow-xs'
              : 'text-text hover:bg-surface'
          }`}
        >
          <Tags size={16} />
          <span>Danh mục</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('settings')}
          className={`flex-1 py-2.5 sm:py-3 px-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer ${
            tab === 'settings'
              ? 'bg-accent text-white shadow-xs'
              : 'text-text hover:bg-surface'
          }`}
        >
          <Megaphone size={16} />
          <span>Thông báo</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('apis')}
          className={`flex-1 py-2.5 sm:py-3 px-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer ${
            tab === 'apis'
              ? 'bg-accent text-white shadow-xs'
              : 'text-text hover:bg-surface'
          }`}
        >
          <Terminal size={16} />
          <span>API & Logs</span>
        </button>
      </nav>

      {/* TAB 1: ACCOUNTS */}
      {tab === 'users' && (
        <section className="bg-surface border border-border rounded-3xl p-5 sm:p-6 shadow-xs space-y-5">
          {/* Sub-tabs for account views */}
          <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-border">
            <button
              type="button"
              onClick={() => setAccountView('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                accountView === 'all'
                  ? 'bg-accent/15 text-accent font-bold border border-accent/30'
                  : 'bg-surface-raised text-muted hover:text-text border border-border'
              }`}
            >
              <Users size={14} /> Tất cả tài khoản
            </button>
            <button
              type="button"
              onClick={() => setAccountView('admins')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                accountView === 'admins'
                  ? 'bg-accent/15 text-accent font-bold border border-accent/30'
                  : 'bg-surface-raised text-muted hover:text-text border border-border'
              }`}
            >
              <ShieldCheck size={14} /> Quản trị viên
            </button>
            <button
              type="button"
              onClick={() => setAccountView('locked')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                accountView === 'locked'
                  ? 'bg-accent/15 text-accent font-bold border border-accent/30'
                  : 'bg-surface-raised text-muted hover:text-text border border-border'
              }`}
            >
              <LockKeyhole size={14} /> Đang bị khóa
            </button>
          </div>

          {/* Sub-view: All Accounts */}
          {accountView === 'all' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-text">Tất cả tài khoản hệ thống</h3>
                  <p className="text-xs text-muted">Sắp xếp theo thời gian mới nhất. Dữ liệu tài chính hoàn toàn bảo mật.</p>
                </div>
              </div>

              {dataLoading ? (
                <div className="text-center py-10 text-xs text-muted flex items-center justify-center gap-2">
                  <LoaderCircle className="animate-spin text-accent" size={18} />
                  <span>Đang tải danh sách tài khoản…</span>
                </div>
              ) : allAccounts.length === 0 ? (
                <div className="text-center py-10 space-y-2">
                  <Users size={28} className="mx-auto text-muted" />
                  <p className="text-xs text-muted">Không tìm thấy tài khoản nào trong hệ thống.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Desktop Table View */}
                  <div className="hidden md:block overflow-x-auto rounded-2xl border border-border">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-raised text-muted font-bold uppercase tracking-wider text-[11px] border-b border-border">
                        <tr>
                          <th className="px-4 py-3">Tài khoản</th>
                          <th className="px-4 py-3">Vai trò</th>
                          <th className="px-4 py-3">Trạng thái</th>
                          <th className="px-4 py-3">Đăng nhập cuối</th>
                          <th className="px-4 py-3 text-right">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {allAccounts.map(user => {
                          const banned = Boolean(user.banned_until && Date.parse(user.banned_until) > Date.now())
                          return (
                            <tr key={user.id} className="hover:bg-surface-raised/40 transition-colors">
                              <td className="px-4 py-3">
                                <strong className="font-bold text-text block">{user.email || 'Không có email'}</strong>
                                <small className="text-[11px] text-muted font-mono">{user.id.slice(0, 16)}…</small>
                                <small className="text-[11px] text-muted block">Tham gia: {formatDate(user.created_at)}</small>
                              </td>
                              <td className="px-4 py-3">
                                {user.is_admin ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-accent/15 text-accent">
                                    <ShieldCheck size={13} /> Quản trị viên
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-surface-raised text-muted border border-border">
                                    Người dùng
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3">
                                <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                                  banned
                                    ? 'bg-rose-500/15 text-rose-500'
                                    : user.email_confirmed_at
                                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                }`}>
                                  {banned ? 'Đang khóa' : user.email_confirmed_at ? 'Hoạt động' : 'Chưa xác thực'}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-muted">
                                {user.last_sign_in_at ? formatDateTime(user.last_sign_in_at) : 'Chưa đăng nhập'}
                              </td>
                              <td className="px-4 py-3 text-right">
                                {user.is_admin ? (
                                  <span className="text-[11px] font-medium text-muted inline-flex items-center gap-1">
                                    <ShieldCheck size={13} /> Được bảo vệ
                                  </span>
                                ) : (
                                  <CommonButton
                                    type="button"
                                    variant={banned ? 'secondary' : 'secondary'}
                                    disabled={busy}
                                    onClick={() => void changeAccountAccess(user)}
                                    className={`!min-h-[34px] text-xs px-3 ${
                                      banned
                                        ? '!text-emerald-600 hover:!bg-emerald-500/10'
                                        : '!text-rose-500 hover:!bg-rose-500/10'
                                    }`}
                                  >
                                    {banned ? <><UserRoundCheck size={14} /> Mở khóa</> : <><Ban size={14} /> Khóa 30 ngày</>}
                                  </CommonButton>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Card View (Prevents Overflow & Table Clipping) */}
                  <div className="md:hidden space-y-3">
                    {allAccounts.map(user => {
                      const banned = Boolean(user.banned_until && Date.parse(user.banned_until) > Date.now())
                      return (
                        <div key={user.id} className="bg-surface-raised border border-border rounded-2xl p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <strong className="text-sm font-bold text-text block">{user.email || 'Không có email'}</strong>
                              <small className="text-[11px] text-muted font-mono">{user.id.slice(0, 16)}…</small>
                            </div>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                              banned ? 'bg-rose-500/15 text-rose-500' : 'bg-emerald-500/15 text-emerald-500'
                            }`}>
                              {banned ? 'Đang khóa' : 'Hoạt động'}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-[11px] text-muted pt-1 border-t border-border/50">
                            <div>Tham gia: <span className="text-text font-medium">{formatDate(user.created_at)}</span></div>
                            <div>Đăng nhập: <span className="text-text font-medium">{user.last_sign_in_at ? formatDate(user.last_sign_in_at) : 'Chưa'}</span></div>
                          </div>

                          <div className="pt-2 border-t border-border/50 flex items-center justify-between">
                            {user.is_admin ? (
                              <span className="text-xs font-bold text-accent inline-flex items-center gap-1">
                                <ShieldCheck size={14} /> Quản trị viên
                              </span>
                            ) : (
                              <span className="text-xs text-muted">Người dùng</span>
                            )}

                            {!user.is_admin && (
                              <CommonButton
                                type="button"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => void changeAccountAccess(user)}
                                className={`!min-h-[34px] text-xs px-3 ${
                                  banned ? '!text-emerald-500' : '!text-rose-500'
                                }`}
                              >
                                {banned ? <><UserRoundCheck size={14} /> Mở khóa</> : <><Ban size={14} /> Khóa 30 ngày</>}
                              </CommonButton>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* Pagination */}
                  <div className="flex items-center justify-between pt-2">
                    <span className="text-xs text-muted">Trang {allAccountsPage} · tối đa 50 tài khoản/trang</span>
                    <div className="flex items-center gap-2">
                      <CommonButton
                        type="button"
                        variant="secondary"
                        disabled={busy || dataLoading || allAccountsPage <= 1}
                        onClick={() => {
                          setDataLoading(true)
                          void refreshAllAccounts(allAccountsPage - 1)
                            .catch(cause => setError(friendlyAdminError(cause)))
                            .finally(() => setDataLoading(false))
                        }}
                        className="!min-h-[36px] text-xs px-3"
                      >
                        <ChevronLeft size={15} /> Trước
                      </CommonButton>
                      <CommonButton
                        type="button"
                        variant="secondary"
                        disabled={busy || dataLoading || !hasMoreAccounts}
                        onClick={() => {
                          setDataLoading(true)
                          void refreshAllAccounts(allAccountsPage + 1)
                            .catch(cause => setError(friendlyAdminError(cause)))
                            .finally(() => setDataLoading(false))
                        }}
                        className="!min-h-[36px] text-xs px-3"
                      >
                        Sau <ChevronRight size={15} />
                      </CommonButton>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Sub-view: Admins Only */}
          {accountView === 'admins' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-bold text-text">Danh sách quản trị viên</h3>
                <p className="text-xs text-muted">Chỉ hiển thị các tài khoản đã được cấp quyền admin trong bảng `admin_users`.</p>
              </div>

              {dataLoading ? (
                <div className="text-center py-10 text-xs text-muted flex items-center justify-center gap-2">
                  <LoaderCircle className="animate-spin text-accent" size={18} />
                  <span>Đang tải danh sách quản trị viên…</span>
                </div>
              ) : users.length === 0 ? (
                <div className="text-center py-10 space-y-2">
                  <ShieldCheck size={28} className="mx-auto text-muted" />
                  <p className="text-xs text-muted">Chưa có tài khoản quản trị nào khác.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="overflow-x-auto rounded-2xl border border-border">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-raised text-muted font-bold uppercase tracking-wider text-[11px] border-b border-border">
                        <tr>
                          <th className="px-4 py-3">Quản trị viên</th>
                          <th className="px-4 py-3">Vai trò</th>
                          <th className="px-4 py-3">Trạng thái</th>
                          <th className="px-4 py-3">Đăng nhập cuối</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {users.map(user => (
                          <tr key={user.id} className="hover:bg-surface-raised/40 transition-colors">
                            <td className="px-4 py-3">
                              <strong className="font-bold text-text block">{user.email || 'Không có email'}</strong>
                              <small className="text-[11px] text-muted font-mono">{user.id}</small>
                            </td>
                            <td className="px-4 py-3">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-accent/15 text-accent">
                                <ShieldCheck size={13} /> Quản trị viên
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                                Hoạt động
                              </span>
                            </td>
                            <td className="px-4 py-3 text-muted">
                              {user.last_sign_in_at ? formatDateTime(user.last_sign_in_at) : 'Chưa đăng nhập'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <span className="text-xs text-muted">Trang {userPage}</span>
                    <div className="flex items-center gap-2">
                      <CommonButton
                        type="button"
                        variant="secondary"
                        disabled={busy || dataLoading || userPage <= 1}
                        onClick={() => void loadAdminPage(userPage - 1)}
                        className="!min-h-[36px] text-xs px-3"
                      >
                        Trước
                      </CommonButton>
                      <CommonButton
                        type="button"
                        variant="secondary"
                        disabled={busy || dataLoading || !hasMoreUsers}
                        onClick={() => void loadAdminPage(userPage + 1)}
                        className="!min-h-[36px] text-xs px-3"
                      >
                        Sau
                      </CommonButton>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Sub-view: Locked Users */}
          {accountView === 'locked' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-bold text-text">Tài khoản đang bị khóa</h3>
                <p className="text-xs text-muted">Danh sách tài khoản bị khóa tạm thời. Quản trị viên có thể mở khóa bất cứ lúc nào.</p>
              </div>

              {dataLoading && lockedUsers.length === 0 ? (
                <div className="text-center py-10 text-xs text-muted flex items-center justify-center gap-2">
                  <LoaderCircle className="animate-spin text-accent" size={18} />
                  <span>Đang kiểm tra tài khoản bị khóa…</span>
                </div>
              ) : lockedUsers.length === 0 ? (
                <div className="text-center py-10 space-y-2 bg-surface-raised/40 rounded-2xl border border-dashed border-border">
                  <CircleCheck size={28} className="mx-auto text-emerald-500" />
                  <strong className="text-sm font-bold text-text block">Không có tài khoản nào bị khóa</strong>
                  <p className="text-xs text-muted">Tất cả tài khoản hệ thống đang hoạt động bình thường.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {lockedUsers.map(user => (
                    <article key={user.id} className="bg-surface-raised border border-rose-500/20 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
                          <LockKeyhole size={18} />
                        </span>
                        <div>
                          <strong className="text-sm font-bold text-text block">{user.email || 'Không có email'}</strong>
                          <span className="text-xs text-rose-500 font-medium">Khóa đến: {formatDateTime(user.banned_until)}</span>
                          <small className="text-[11px] text-muted block font-mono">{user.id}</small>
                        </div>
                      </div>

                      <CommonButton
                        type="button"
                        variant="primary"
                        disabled={busy}
                        onClick={() => void unlockUser(user)}
                        className="!min-h-[38px] text-xs px-4"
                      >
                        <UnlockKeyhole size={14} />
                        <span>Mở khóa tài khoản</span>
                      </CommonButton>
                    </article>
                  ))}

                  {hasMoreLocked && (
                    <div className="text-center pt-2">
                      <CommonButton
                        type="button"
                        variant="secondary"
                        disabled={busy || dataLoading}
                        onClick={() => void loadMoreLockedUsers()}
                        className="!min-h-[38px] text-xs px-4"
                      >
                        {dataLoading ? <LoaderCircle size={15} className="animate-spin" /> : <RotateCw size={15} />}
                        <span>Tải thêm tài khoản bị khóa</span>
                      </CommonButton>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: SYSTEM CATEGORIES */}
      {tab === 'categories' && (
        <section className="bg-surface border border-border rounded-3xl p-5 sm:p-6 shadow-xs space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-text">Danh mục hệ thống</h2>
              <p className="text-xs text-muted">Danh mục mặc định dùng chung cho mọi tài khoản người dùng mới.</p>
            </div>
          </div>

          {/* Category Form */}
          <form onSubmit={saveCategory} className="bg-surface-raised border border-border rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-text">
                {categoryForm.id ? 'Chỉnh sửa danh mục' : 'Thêm danh mục mới'}
              </h3>
              {categoryForm.id && (
                <button
                  type="button"
                  onClick={() => setCategoryForm({ id: null, ...emptyCategory })}
                  className="text-xs text-accent font-semibold hover:underline"
                >
                  Hủy chỉnh sửa
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label htmlFor="admin-category-name" className="text-xs font-semibold text-text block mb-1">Tên danh mục</label>
                <CommonInput
                  id="admin-category-name"
                  value={categoryForm.name}
                  maxLength={80}
                  onChange={event => setCategoryForm(current => ({ ...current, name: event.target.value }))}
                  placeholder="Ví dụ: Mua sắm, Lương..."
                  required
                />
              </div>

              <div>
                <label htmlFor="admin-category-kind" className="text-xs font-semibold text-text block mb-1">Loại</label>
                <CommonDropdown
                  id="admin-category-kind"
                  value={categoryForm.kind}
                  disabled={Boolean(categoryForm.id)}
                  onChange={event => setCategoryForm(current => ({ ...current, kind: event.target.value as 'income' | 'expense' }))}
                >
                  <option value="expense">Chi tiêu</option>
                  <option value="income">Thu nhập</option>
                </CommonDropdown>
              </div>

              <div>
                <label htmlFor="admin-category-icon" className="text-xs font-semibold text-text block mb-1">Tên biểu tượng (tùy chọn)</label>
                <CommonInput
                  id="admin-category-icon"
                  value={categoryForm.icon ?? ''}
                  maxLength={48}
                  onChange={event => setCategoryForm(current => ({ ...current, icon: event.target.value }))}
                  placeholder="shopping, coffee..."
                />
              </div>

              <div>
                <label htmlFor="admin-category-color" className="text-xs font-semibold text-text block mb-1">Màu nhận diện</label>
                <div className="flex items-center gap-2">
                  <input
                    id="admin-category-color"
                    type="color"
                    value={categoryForm.color ?? '#5D7B6F'}
                    onChange={event => setCategoryForm(current => ({ ...current, color: event.target.value }))}
                    className="w-10 h-10 rounded-xl cursor-pointer bg-transparent border-0 p-0"
                  />
                  <code className="text-xs font-mono font-semibold text-text uppercase">{categoryForm.color ?? '#5D7B6F'}</code>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <CommonButton
                type="submit"
                variant="primary"
                disabled={busy}
                className="!min-h-[42px] px-5 shadow-xs"
              >
                {categoryForm.id ? <><Save size={15} /> Lưu thay đổi</> : <><Plus size={15} /> Thêm danh mục</>}
              </CommonButton>
            </div>
          </form>

          {/* Category List */}
          {dataLoading ? (
            <div className="text-center py-10 text-xs text-muted flex items-center justify-center gap-2">
              <LoaderCircle className="animate-spin text-accent" size={18} />
              <span>Đang tải danh mục hệ thống…</span>
            </div>
          ) : categories.length === 0 ? (
            <div className="text-center py-10 space-y-2">
              <Tags size={28} className="mx-auto text-muted" />
              <p className="text-xs text-muted">Chưa có danh mục mặc định.</p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {categories.map(category => (
                  <div key={category.id} className="bg-surface-raised border border-border rounded-2xl p-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-8 h-8 rounded-xl shrink-0" style={{ backgroundColor: category.color ?? 'var(--accent)' }} />
                      <div>
                        <strong className="text-sm font-bold text-text block">{category.name}</strong>
                        <div className="flex items-center gap-2 text-[11px] text-muted">
                          <span className={`px-1.5 py-0.2 rounded font-semibold ${category.kind === 'income' ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {category.kind === 'income' ? 'Thu nhập' : 'Chi tiêu'}
                          </span>
                          {category.icon && <span>· icon: {category.icon}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <CommonButton
                        type="button"
                        variant="secondary"
                        onClick={() => setCategoryForm({ id: category.id, kind: category.kind, name: category.name, icon: category.icon, color: category.color })}
                        className="!min-h-[34px] text-xs px-2.5"
                      >
                        Sửa
                      </CommonButton>
                      <CommonButton
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void deleteCategory(category)}
                        className="!min-h-[34px] text-xs px-2.5 !text-rose-500 hover:!bg-rose-500/10"
                      >
                        Xóa
                      </CommonButton>
                    </div>
                  </div>
                ))}
              </div>

              {hasMoreCategories && (
                <div className="text-center pt-3">
                  <CommonButton
                    type="button"
                    variant="secondary"
                    disabled={busy || dataLoading}
                    onClick={() => void refreshCategories(categoryPage + 1, true)}
                    className="!min-h-[38px] text-xs px-4"
                  >
                    Tải thêm danh mục
                  </CommonButton>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: PUBLIC SETTINGS & NOTICE */}
      {tab === 'settings' && (
        <section className="bg-surface border border-border rounded-3xl p-5 sm:p-6 shadow-xs space-y-6">
          <div>
            <h2 className="text-lg font-bold text-text">Thông báo ứng dụng toàn hệ thống</h2>
            <p className="text-xs text-muted">Nội dung thông báo phát sóng trực tiếp tới trang thông báo của toàn bộ người dùng.</p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Form */}
            <form onSubmit={saveSettings} className="lg:col-span-7 space-y-4">
              {/* Notice Active Toggle */}
              <label className="flex items-center gap-3 p-4 rounded-2xl bg-surface-raised border border-border cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={settings.notice_active}
                  onChange={event => setSettings(current => ({ ...current, notice_active: event.target.checked }))}
                  className="w-5 h-5 rounded text-accent focus:ring-accent cursor-pointer"
                />
                <div>
                  <strong className="text-sm font-bold text-text block">
                    {settings.notice_active ? 'Thông báo đang BẬT' : 'Thông báo đang TẮT'}
                  </strong>
                  <span className="text-xs text-muted">
                    {settings.notice_active
                      ? 'Người dùng sẽ thấy thông báo này trong app.'
                      : 'Bật tùy chọn này để phát thông báo tới tất cả người dùng.'}
                  </span>
                </div>
              </label>

              <div>
                <label htmlFor="admin-notice-title" className="text-xs font-semibold text-text block mb-1">Tiêu đề thông báo</label>
                <CommonInput
                  id="admin-notice-title"
                  value={settings.notice_title}
                  maxLength={100}
                  onChange={event => setSettings(current => ({ ...current, notice_title: event.target.value }))}
                  placeholder="Ví dụ: Bảo trì hệ thống đêm nay"
                  required={settings.notice_active}
                />
                <div className="text-right text-[11px] text-muted mt-1">{settings.notice_title.length}/100 ký tự</div>
              </div>

              <div>
                <label htmlFor="admin-notice-body" className="text-xs font-semibold text-text block mb-1">Nội dung thông báo</label>
                <CommonTextarea
                  id="admin-notice-body"
                  value={settings.notice_body}
                  maxLength={500}
                  rows={4}
                  onChange={event => setSettings(current => ({ ...current, notice_body: event.target.value }))}
                  placeholder="Mô tả chi tiết nội dung muốn gửi tới người dùng..."
                  required={settings.notice_active}
                />
                <div className="text-right text-[11px] text-muted mt-1">{settings.notice_body.length}/500 ký tự</div>
              </div>

              <div className="flex items-center justify-between pt-2">
                {settings.updated_at ? (
                  <small className="text-[11px] text-muted">Cập nhật: {formatDateTime(settings.updated_at)}</small>
                ) : <span />}
                <CommonButton type="submit" variant="primary" disabled={busy} className="!min-h-[44px] px-6 shadow-sm">
                  <Check size={16} />
                  <span>{settings.notice_active ? 'Lưu và phát thông báo' : 'Lưu cài đặt'}</span>
                </CommonButton>
              </div>
            </form>

            {/* Live Preview Card */}
            <aside className="lg:col-span-5 bg-surface-raised border border-border rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2 pb-2 border-b border-border text-xs font-bold text-muted uppercase tracking-wider">
                <Bell size={15} className="text-accent" />
                <span>Xem trước trong ứng dụng</span>
              </div>

              <article className="bg-surface border border-accent/20 rounded-2xl p-4 shadow-sm space-y-2">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
                    <Megaphone size={16} />
                  </span>
                  <div className="min-w-0">
                    <strong className="text-sm font-bold text-text block truncate">
                      {settings.notice_title || 'Tiêu đề thông báo mẫu'}
                    </strong>
                    <span className="text-[10px] text-muted">Vừa xong</span>
                  </div>
                </div>
                <p className="text-xs text-muted leading-relaxed">
                  {settings.notice_body || 'Nội dung thông báo của bạn sẽ hiển thị ở đây như người dùng nhìn thấy.'}
                </p>
                <div className="pt-2 flex justify-end">
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                    settings.notice_active
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'bg-muted/10 text-muted'
                  }`}>
                    {settings.notice_active ? 'Đang phát sóng' : 'Bản nháp'}
                  </span>
                </div>
              </article>
            </aside>
          </div>
        </section>
      )}

      {/* TAB 4: API INSPECTOR & LOGS */}
      {tab === 'apis' && (
        <section className="bg-surface border border-border rounded-3xl p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border">
            <div>
              <h2 className="text-base font-bold text-text">Giám sát API & Request Logs</h2>
              <p className="text-xs text-muted">
                Theo dõi các lượt gọi API (URL, IP, Method, Status, Headers, Request/Response Body). Tổng: {apiLogsTotal} bản ghi.
              </p>
            </div>
            <CommonButton
              type="button"
              variant="secondary"
              disabled={dataLoading}
              onClick={() => {
                setDataLoading(true)
                void refreshApiLogs(1).catch(cause => setError(friendlyAdminError(cause))).finally(() => setDataLoading(false))
              }}
            >
              <RotateCw size={15} className={dataLoading ? 'animate-spin' : ''} />
              <span>Làm mới</span>
            </CommonButton>
          </div>

          {/* Filters */}
          <form
            onSubmit={event => {
              event.preventDefault()
              setDataLoading(true)
              void refreshApiLogs(1, apiMethodFilter, apiSourceFilter, apiStatusFilter, apiDateFrom, apiDateTo, apiSearch).catch(cause => setError(friendlyAdminError(cause))).finally(() => setDataLoading(false))
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-4">
                <CommonInput
                  value={apiSearch}
                  onChange={event => setApiSearch(event.target.value)}
                  placeholder="Tìm theo URL hoặc IP..."
                  aria-label="Tìm theo URL hoặc IP"
                />
              </div>
              <div className="sm:col-span-3">
                <CommonDropdown
                  aria-label="Lọc theo nguồn API"
                  value={apiSourceFilter}
                  onChange={event => {
                    const next = event.target.value
                    setApiSourceFilter(next)
                    setDataLoading(true)
                    void refreshApiLogs(1, apiMethodFilter, next, apiStatusFilter, apiDateFrom, apiDateTo, apiSearch).catch(cause => setError(friendlyAdminError(cause))).finally(() => setDataLoading(false))
                  }}
                >
                  <option value="all">Tất cả nguồn</option>
                  <option value="client_api">Client API (REST / RPC)</option>
                  <option value="edge_function">Edge Function</option>
                  <option value="webhook">Webhook ngân hàng</option>
                </CommonDropdown>
              </div>
              <div className="sm:col-span-2">
                <CommonDropdown
                  aria-label="Lọc theo Method"
                  value={apiMethodFilter}
                  onChange={event => {
                    const next = event.target.value
                    setApiMethodFilter(next)
                    setDataLoading(true)
                    void refreshApiLogs(1, next, apiSourceFilter, apiStatusFilter, apiDateFrom, apiDateTo, apiSearch).catch(cause => setError(friendlyAdminError(cause))).finally(() => setDataLoading(false))
                  }}
                >
                  <option value="ALL">Method</option>
                  <option value="POST">POST</option>
                  <option value="GET">GET</option>
                  <option value="PUT">PUT</option>
                  <option value="PATCH">PATCH</option>
                  <option value="DELETE">DELETE</option>
                </CommonDropdown>
              </div>
              <div className="sm:col-span-3">
                <CommonDropdown
                  aria-label="Lọc theo Status"
                  value={apiStatusFilter}
                  onChange={event => {
                    const next = event.target.value
                    setApiStatusFilter(next)
                    setDataLoading(true)
                    void refreshApiLogs(1, apiMethodFilter, apiSourceFilter, next, apiDateFrom, apiDateTo, apiSearch).catch(cause => setError(friendlyAdminError(cause))).finally(() => setDataLoading(false))
                  }}
                >
                  <option value="all">Mọi Status</option>
                  <option value="2xx">2xx Thành công</option>
                  <option value="4xx">4xx Lỗi client</option>
                  <option value="5xx">5xx Lỗi server</option>
                </CommonDropdown>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
              <div className="sm:col-span-3">
                <CommonInput
                  type="date"
                  value={apiDateFrom}
                  aria-label="Từ ngày"
                  onChange={event => setApiDateFrom(event.target.value)}
                />
              </div>
              <div className="sm:col-span-3">
                <CommonInput
                  type="date"
                  value={apiDateTo}
                  aria-label="Đến ngày"
                  onChange={event => setApiDateTo(event.target.value)}
                />
              </div>
              <div className="sm:col-span-4">
                <Checkbox
                  checked={groupSimilarApis}
                  onChange={event => setGroupSimilarApis(event.target.checked)}
                  label="Gộp các API giống nhau"
                  className="!p-2.5"
                />
              </div>
              <div className="sm:col-span-2">
                <CommonButton type="submit" variant="primary" className="w-full" disabled={dataLoading}>
                  Lọc
                </CommonButton>
              </div>
            </div>
          </form>

          {/* Logs List */}
          {apiLogs.length === 0 && !dataLoading ? (
            <div className="text-center py-12 px-4 rounded-2xl border border-dashed border-border bg-surface-raised/40 space-y-2">
              <Terminal size={28} className="mx-auto text-muted" />
              <p className="text-sm font-semibold text-text">Chưa có nhật ký API nào phù hợp</p>
              <p className="text-xs text-muted">Các request gọi tới hệ thống sẽ tự động được ghi lại tại đây.</p>
            </div>
          ) : groupSimilarApis ? (
            <div className="space-y-2.5">
              {groupedApiLogs.map(group => {
                const isOpen = Boolean(expandedApiGroups[group.key])
                const statusTone =
                  group.latest.status_code >= 500
                    ? 'bg-rose-500/15 text-rose-500'
                    : group.latest.status_code >= 400
                      ? 'bg-amber-500/15 text-amber-500'
                      : 'bg-emerald-500/15 text-emerald-500'
                return (
                  <div key={group.key} className="rounded-2xl border border-border bg-surface-raised/50 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setExpandedApiGroups(prev => ({ ...prev, [group.key]: !prev[group.key] }))}
                      className="w-full p-3.5 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-surface-raised transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span className="font-mono font-bold text-xs text-accent shrink-0">{group.method}</span>
                        <span className={`px-2 py-0.5 rounded-full font-mono font-bold text-[11px] shrink-0 ${statusTone}`}>
                          {group.latest.status_code}
                        </span>
                        <span className="font-mono text-xs text-text truncate" title={group.baseUrl}>
                          {group.baseUrl}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-xs">
                        <span className="px-2 py-0.5 rounded-full bg-accent/15 text-accent font-bold text-[11px] inline-flex items-center gap-1">
                          <Layers size={12} /> ×{group.items.length}
                        </span>
                        <span className="text-muted text-[11px] hidden sm:inline">
                          {formatDateTime(group.latest.created_at)}
                        </span>
                        {isOpen ? <ChevronUp size={16} className="text-muted" /> : <ChevronDown size={16} className="text-muted" />}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-border/70 divide-y divide-border/50 bg-surface">
                        {group.items.map(log => {
                          const itemTone =
                            log.status_code >= 500
                              ? 'bg-rose-500/15 text-rose-500'
                              : log.status_code >= 400
                                ? 'bg-amber-500/15 text-amber-500'
                                : 'bg-emerald-500/15 text-emerald-500'
                          return (
                            <div
                              key={log.id}
                              onClick={() => setSelectedApiLog(log)}
                              className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-surface-raised/70 cursor-pointer transition-colors"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <span className={`px-2 py-0.5 rounded-full font-mono font-bold text-[10px] shrink-0 ${itemTone}`}>
                                  {log.status_code}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-surface-raised border border-border text-[10px] text-muted shrink-0">
                                  {log.source}
                                </span>
                                <span className="font-mono text-[11px] text-text truncate" title={log.url}>
                                  {log.url}
                                </span>
                              </div>
                              <div className="flex items-center gap-3 text-[11px] text-muted shrink-0">
                                <span className="font-mono">{log.ip_address || '—'}</span>
                                <span>{formatDateTime(log.created_at)}</span>
                                {typeof log.duration_ms === 'number' && <span>{log.duration_ms}ms</span>}
                                <span className="text-accent font-semibold">Xem</span>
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
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-border">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-raised text-muted uppercase text-[10px] tracking-wider border-b border-border">
                  <tr>
                    <th className="py-3 px-3">Method</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Nguồn</th>
                    <th className="py-3 px-3">URL</th>
                    <th className="py-3 px-3">IP</th>
                    <th className="py-3 px-3">Thời gian</th>
                    <th className="py-3 px-3 text-right">Chi tiết</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {apiLogs.map(log => {
                    const statusTone =
                      log.status_code >= 500
                        ? 'bg-rose-500/15 text-rose-500'
                        : log.status_code >= 400
                          ? 'bg-amber-500/15 text-amber-500'
                          : 'bg-emerald-500/15 text-emerald-500'
                    return (
                      <tr
                        key={log.id}
                        className="hover:bg-surface-raised/60 transition-colors cursor-pointer"
                        onClick={() => setSelectedApiLog(log)}
                      >
                        <td className="py-3 px-3 font-mono font-bold text-accent whitespace-nowrap">{log.method}</td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full font-mono font-bold text-[11px] ${statusTone}`}>
                            {log.status_code}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-muted whitespace-nowrap">{log.source}</td>
                        <td className="py-3 px-3 font-mono text-text max-w-[240px] truncate" title={log.url}>
                          {log.url}
                        </td>
                        <td className="py-3 px-3 font-mono text-muted whitespace-nowrap">{log.ip_address || '—'}</td>
                        <td className="py-3 px-3 text-muted whitespace-nowrap">
                          {formatDateTime(log.created_at)}
                          {typeof log.duration_ms === 'number' ? ` · ${log.duration_ms}ms` : ''}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <CommonButton
                            type="button"
                            variant="secondary"
                            className="!min-h-[30px] !px-2.5 !py-1 text-xs"
                            onClick={event => {
                              event.stopPropagation()
                              setSelectedApiLog(log)
                            }}
                          >
                            Xem
                          </CommonButton>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {(apiLogsPage > 1 || hasMoreApiLogs) && (
            <div className="flex items-center justify-between pt-2">
              <CommonButton
                type="button"
                variant="secondary"
                disabled={apiLogsPage <= 1 || dataLoading}
                onClick={() => {
                  const prev = apiLogsPage - 1
                  setDataLoading(true)
                  void refreshApiLogs(prev).catch(cause => setError(friendlyAdminError(cause))).finally(() => setDataLoading(false))
                }}
              >
                <ChevronLeft size={15} />
                <span>Trang trước</span>
              </CommonButton>
              <span className="text-xs font-semibold text-muted">Trang {apiLogsPage}</span>
              <CommonButton
                type="button"
                variant="secondary"
                disabled={!hasMoreApiLogs || dataLoading}
                onClick={() => {
                  const next = apiLogsPage + 1
                  setDataLoading(true)
                  void refreshApiLogs(next).catch(cause => setError(friendlyAdminError(cause))).finally(() => setDataLoading(false))
                }}
              >
                <span>Trang sau</span>
                <ChevronRight size={15} />
              </CommonButton>
            </div>
          )}
        </section>
      )}

      {/* API Detail Modal */}
      {selectedApiLog && (
        <div
          className="modal-backdrop fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSelectedApiLog(null)}
        >
          <div
            className="bottom-sheet-modal w-full sm:max-w-2xl bg-surface rounded-t-3xl sm:rounded-3xl border border-border shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={event => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="api-detail-title"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-border">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-accent">CHI TIẾT API REQUEST</p>
                <h3 id="api-detail-title" className="text-base font-bold text-text font-mono break-all mt-0.5">
                  {selectedApiLog.method} {selectedApiLog.url}
                </h3>
              </div>
              <CommonButton
                type="button"
                variant="icon"
                aria-label="Đóng chi tiết API"
                onClick={() => setSelectedApiLog(null)}
              >
                <X size={18} />
              </CommonButton>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-surface-raised border border-border">
                <span className="text-muted block text-[10px] uppercase font-bold">Status</span>
                <strong className="font-mono text-sm text-text">{selectedApiLog.status_code}</strong>
              </div>
              <div className="p-3 rounded-xl bg-surface-raised border border-border">
                <span className="text-muted block text-[10px] uppercase font-bold">IP Address</span>
                <strong className="font-mono text-xs text-text break-all">{selectedApiLog.ip_address || '—'}</strong>
              </div>
              <div className="p-3 rounded-xl bg-surface-raised border border-border">
                <span className="text-muted block text-[10px] uppercase font-bold">Duration</span>
                <strong className="font-mono text-xs text-text">
                  {typeof selectedApiLog.duration_ms === 'number' ? `${selectedApiLog.duration_ms} ms` : '—'}
                </strong>
              </div>
              <div className="p-3 rounded-xl bg-surface-raised border border-border">
                <span className="text-muted block text-[10px] uppercase font-bold">Thời điểm</span>
                <strong className="text-xs text-text">{formatDateTime(selectedApiLog.created_at)}</strong>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-surface-raised border border-border">
                <span className="text-muted block text-[10px] uppercase font-bold">User ID</span>
                <code className="font-mono text-[11px] text-text break-all">{selectedApiLog.user_id || 'Anonymous'}</code>
              </div>
              <div className="p-3 rounded-xl bg-surface-raised border border-border">
                <span className="text-muted block text-[10px] uppercase font-bold">User-Agent</span>
                <span className="text-[11px] text-text break-all">{selectedApiLog.user_agent || '—'}</span>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted block mb-1">Request Body</span>
                <pre className="p-3 rounded-xl bg-surface-raised border border-border font-mono text-[11px] text-text overflow-x-auto max-h-48">
                  {JSON.stringify(selectedApiLog.request_body ?? {}, null, 2)}
                </pre>
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted block mb-1">Query Params</span>
                <pre className="p-3 rounded-xl bg-surface-raised border border-border font-mono text-[11px] text-text overflow-x-auto max-h-32">
                  {JSON.stringify(selectedApiLog.query_params ?? {}, null, 2)}
                </pre>
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted block mb-1">Request Headers</span>
                <pre className="p-3 rounded-xl bg-surface-raised border border-border font-mono text-[11px] text-text overflow-x-auto max-h-40">
                  {JSON.stringify(selectedApiLog.request_headers ?? {}, null, 2)}
                </pre>
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted block mb-1">Response Body</span>
                <pre className="p-3 rounded-xl bg-surface-raised border border-border font-mono text-[11px] text-text overflow-x-auto max-h-48">
                  {JSON.stringify(selectedApiLog.response_body ?? {}, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
