import { Navigate, NavLink, Route, Routes, useLocation, useNavigate, type Location } from 'react-router-dom'
import { lazy, Suspense, useEffect, useState } from 'react'
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  HandCoins,
  Home,
  Info,
  Menu,
  Plus,
  ReceiptText,
  Settings2,
  X,
} from 'lucide-react'
import { TransactionLink } from '../shared/ui/TransactionLink'
import { NotificationLink } from '../features/notifications/NotificationLink'
import { GlassSurface } from '../shared/ui/GlassSurface'
import { PageContainer } from '../shared/ui/PageContainer'
import { ErrorScreen } from '../shared/ui/ErrorScreen'
import { UsageTracker } from '../shared/lib/UsageTracker'
import { hasAdminAccess } from '../shared/lib/adminAccess'
import { showToast, type ToastPayload } from '../shared/ui/toast'

const DashboardPage = lazy(() => import('../features/dashboard/DashboardPage').then(module => ({ default: module.DashboardPage })))
const TransactionsPage = lazy(() => import('../features/transactions/TransactionsPage').then(module => ({ default: module.TransactionsPage })))
const SharingPage = lazy(() => import('../features/sharing/SharingPage').then(module => ({ default: module.SharingPage })))
const ReceiptsPage = lazy(() => import('../features/receipts/ReceiptsPage').then(module => ({ default: module.ReceiptsPage })))
const BankInboxPage = lazy(() => import('../features/transactions/BankInboxPage'))
const BillCheckinPage = lazy(() => import('../features/receipts/BillCheckinPage').then(module => ({ default: module.BillCheckinPage })))
const AdminPage = lazy(() => import('../features/admin/AdminPage').then(module => ({ default: module.AdminPage })))
const ReportsPage = lazy(() => import('../features/reports/ReportsPage').then(module => ({ default: module.ReportsPage })))
const LoansPage = lazy(() => import('../features/loans/LoansPage').then(module => ({ default: module.LoansPage })))
const LoanSecurityGate = lazy(() => import('../features/loans/LoanSecurityGate').then(module => ({ default: module.LoanSecurityGate })))
const BudgetsPage = lazy(() => import('../features/budgets/BudgetsPage').then(module => ({ default: module.BudgetsPage })))
const PlannedExpensesPage = lazy(() => import('../features/planned/PlannedExpensesPage').then(module => ({ default: module.PlannedExpensesPage })))
const CategoriesPage = lazy(() => import('../features/categories/CategoriesPage').then(module => ({ default: module.CategoriesPage })))
const MoreMenuPage = lazy(() => import('../features/more/MoreMenuPage').then(module => ({ default: module.MoreMenuPage })))
const GuidePage = lazy(() => import('../features/more/GuidePage').then(module => ({ default: module.GuidePage })))
const SettingsPage = lazy(() => import('../features/auth/SettingsPage').then(module => ({ default: module.SettingsPage })))
const NotificationsPage = lazy(() => import('../features/notifications/NotificationsPage').then(module => ({ default: module.NotificationsPage })))

const destinations = [
  { to: '/', label: 'Tổng quan', icon: Home },
  { to: '/transactions', label: 'Giao dịch', icon: ReceiptText },
  { to: '/sharing', label: 'Chia tiền', icon: HandCoins },
  { to: '/reports', label: 'Báo cáo', icon: BarChart3 },
  { to: '/more', label: 'Khác', icon: Menu },
]

export default function App() {
  const location = useLocation()
  const navigate = useNavigate()
  const [toast, setToast] = useState<ToastPayload | null>(null)
  const [adminAccess, setAdminAccess] = useState<'checking' | 'allowed' | 'denied'>('checking')
  useEffect(() => { let active = true; void hasAdminAccess().then(value => { if (active) setAdminAccess(value ? 'allowed' : 'denied') }); return () => { active = false } }, [])
  const background = (location.state as { backgroundLocation?: Location } | null)?.backgroundLocation
  const composing = location.pathname === '/transactions' && background && background.pathname !== '/transactions'
  const displayedLocation = composing ? background : location

  useEffect(() => {
    const onToast = (event: Event) => {
      const custom = event as CustomEvent<ToastPayload>
      if (custom.detail?.message) setToast(custom.detail)
    }
    window.addEventListener('moneymate:toast', onToast)
    return () => window.removeEventListener('moneymate:toast', onToast)
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  return (
    <div className="app-shell min-h-screen min-h-[100dvh] bg-bg text-text flex flex-col font-sans selection:bg-accent/20 selection:text-accent overflow-x-hidden">
      <UsageTracker />
      <a className="skip-link fixed top-2 left-2 -translate-y-24 focus:translate-y-0 z-50 px-4 py-2 bg-surface-raised border border-border text-text font-semibold rounded-xl shadow-lg transition-transform text-sm" href="#main-content">
        Bỏ qua điều hướng
      </a>

      {/* Global Floating Alert / Toast */}
      {toast && (
        <div
          key={toast.id}
          role="alert"
          aria-live="assertive"
          className={`floating-alert fixed top-[calc(12px+env(safe-area-inset-top))] inset-x-4 md:inset-x-auto md:top-6 md:right-6 md:max-w-sm z-50 px-4 py-3 rounded-2xl border shadow-xl backdrop-blur-xl flex items-center gap-3 text-sm font-semibold ${
            toast.tone === 'error'
              ? 'bg-rose-950/90 border-rose-500/40 text-rose-100'
              : toast.tone === 'info'
                ? 'bg-surface-raised/95 border-accent/40 text-text'
                : 'bg-emerald-950/90 border-emerald-500/40 text-emerald-50'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle size={18} className="text-rose-400 shrink-0" aria-hidden="true" />
          ) : toast.tone === 'info' ? (
            <Info size={18} className="text-accent shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 size={18} className="text-emerald-400 shrink-0" aria-hidden="true" />
          )}
          <span className="flex-1 leading-snug">{toast.message}</span>
          <button
            type="button"
            className="opacity-70 hover:opacity-100 p-1 rounded-lg transition-opacity cursor-pointer"
            aria-label="Đóng thông báo"
            onClick={() => setToast(null)}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Desktop Persistent Sidebar */}
      <GlassSurface as="aside" className="sidebar hidden md:flex fixed inset-y-0 left-0 w-64 lg:w-72 bg-surface/95 border-r border-border/80 p-6 flex-col z-30 shadow-xs">
        <NavLink to="/" className="brand flex items-center gap-3 text-xl font-bold tracking-tight text-text group">
          <img src="/icon.svg" alt="" className="brand-mark w-10 h-10 rounded-2xl bg-gradient-to-br from-brand-sage to-accent text-white flex items-center justify-center text-lg font-bold shadow-md shadow-brand-sage/20 ring-1 ring-white/20 group-hover:scale-105 transition-transform" />
          <div className="flex flex-col">
            <span className="leading-tight">MoneyMate</span>
            <span className="text-[10px] text-muted font-normal tracking-normal">Quản lý tài chính cá nhân</span>
          </div>
        </NavLink>
        <p className="nav-caption text-[11px] font-bold tracking-wider uppercase text-muted/80 mt-8 mb-3 px-3">KHÔNG GIAN CỦA BẠN</p>
        <nav aria-label="Điều hướng chính" className="desktop-nav flex flex-col gap-1.5">
          {destinations.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex items-center gap-3.5 h-11 px-3.5 rounded-xl text-sm font-medium transition-all ${
                  isActive
                    ? 'bg-accent/15 text-accent font-semibold shadow-2xs ring-1 ring-accent/20'
                    : 'text-muted hover:text-text hover:bg-accent/8'
                }`
              }
            >
              <Icon size={19} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer mt-auto pt-4 border-t border-border/60 flex flex-col gap-2">
          <NotificationLink className="sidebar-notification-link" />
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              `flex items-center gap-3.5 h-11 px-3.5 rounded-xl text-sm font-medium transition-all ${
                isActive
                  ? 'bg-accent/15 text-accent font-semibold shadow-2xs ring-1 ring-accent/20'
                  : 'text-muted hover:text-text hover:bg-accent/8'
              }`
            }
          >
            <Settings2 size={19} aria-hidden="true" />
            <span>Cài đặt</span>
          </NavLink>
          <small className="text-[11px] text-muted/70 px-3.5 pt-1">Riêng tư theo thiết kế • vi-VN</small>
        </div>
      </GlassSurface>

      {/* Main Content Area */}
      <main id="main-content" className="main-content md:ml-64 lg:ml-72 min-h-screen min-h-[100dvh] pt-[calc(14px+env(safe-area-inset-top))] md:pt-6 pb-[calc(88px+env(safe-area-inset-bottom))] md:pb-12 transition-all" tabIndex={-1}>
        <PageContainer>
          <Suspense fallback={<p className="data-status py-8 text-center text-muted animate-pulse" role="status">Đang mở màn hình…</p>}>
          <div inert={Boolean(composing)}><Routes location={displayedLocation}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/transactions" element={<TransactionsPage />} />
            <Route path="/sharing" element={<SharingPage />} />
            <Route path="/receipts" element={<ReceiptsPage />} />
            <Route path="/bank-inbox" element={<BankInboxPage />} />
            <Route path="/bill-checkin" element={<BillCheckinPage />} />
            <Route path="/admin" element={adminAccess === 'allowed' ? <AdminPage /> : adminAccess === 'checking' ? <p className="data-status py-8 text-center text-muted" role="status">Đang kiểm tra quyền truy cập…</p> : <Navigate to="/" replace />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/loans" element={<LoanSecurityGate><LoansPage /></LoanSecurityGate>} />
            <Route path="/budgets" element={<BudgetsPage />} />
            <Route path="/planned-expenses" element={<PlannedExpensesPage />} />
            <Route path="/categories" element={<CategoriesPage />} />
            <Route path="/more" element={<MoreMenuPage />} />
            <Route path="/guide" element={<GuidePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="*" element={<ErrorScreen kind="not-found" />} />
          </Routes></div>
          </Suspense>
          {composing && <Suspense fallback={<p className="data-status py-8 text-center text-muted" role="status">Đang mở biểu mẫu…</p>}>
            <TransactionsPage composerOnly onClose={() => navigate(-1)} onSaved={message => {
              showToast(message, 'success')
              navigate(-1)
              window.dispatchEvent(new Event('moneymate:financial-change'))
            }} />
          </Suspense>}
        </PageContainer>
      </main>

      {!composing && !['/', '/bill-checkin', '/bank-inbox'].includes(displayedLocation.pathname) && (
        <TransactionLink
          to="/transactions?action=new"
          className="quick-entry-fab fixed right-4 bottom-[calc(76px+env(safe-area-inset-bottom))] md:bottom-8 md:right-8 z-30 inline-flex items-center gap-2 bg-gradient-to-r from-brand-sage to-accent text-white px-4 py-3 rounded-full font-semibold shadow-lg shadow-accent/25 hover:shadow-xl hover:scale-105 active:scale-95 transition-all focus-visible:outline-2 focus-visible:outline-accent"
          aria-label="Ghi giao dịch nhanh"
        >
          <Plus size={20} aria-hidden="true"/>
          <span className="text-sm font-semibold">Ghi chép</span>
        </TransactionLink>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <GlassSurface
        as="nav"
        className="bottom-nav fixed bottom-0 inset-x-0 z-40 pb-[calc(8px+env(safe-area-inset-bottom))] pt-1.5 px-2 backdrop-blur-2xl bg-surface/92 border-t border-border/80 shadow-[0_-4px_24px_rgba(0,0,0,0.06)] md:hidden grid grid-cols-5 items-center justify-around"
        aria-label="Điều hướng chính trên điện thoại"
      >
        {destinations.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center min-h-[48px] py-1 text-[10px] font-medium transition-all active:scale-90 ${
                isActive ? 'text-accent font-bold' : 'text-muted hover:text-text'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <div className={`bottom-nav-icon-wrap w-10 h-7 flex items-center justify-center rounded-full transition-all ${
                  isActive ? 'bg-accent/15 text-accent shadow-2xs' : 'text-muted'
                }`}>
                  <Icon size={19} aria-hidden="true" />
                </div>
                <span className="mt-0.5 leading-none">{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </GlassSurface>
    </div>
  )
}
