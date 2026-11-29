import { Bell, CalendarClock, CheckCheck, CircleAlert, HandCoins, Info, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useNotifications } from './notificationContext'
import { formatDateTime } from '../../shared/lib/dateFormat'
import { Button } from '../../shared/ui/Controls'

export function NotificationsPage() {
  const { notifications, unreadCount, loading, loadingMore, hasMore, error, realtime, refresh, loadMore, markRead, markAllRead } = useNotifications()

  return (
    <section className="space-y-6 max-w-4xl mx-auto pb-12" aria-labelledby="notifications-title">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-border/40">
        <div>
          <p className="text-[11px] font-bold tracking-widest uppercase text-accent">CẬP NHẬT TỪ MONEY MATE</p>
          <h1 id="notifications-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight mt-0.5">
            Thông báo
          </h1>
          <p className="text-sm text-muted mt-1">
            Tin từ quản trị viên và cập nhật chia sẻ với người kết nối.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          <Button type="button" variant="secondary" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>Tải lại</span>
          </Button>
          <Button type="button" variant="secondary" onClick={() => void markAllRead()} disabled={loading || unreadCount === 0}>
            <CheckCheck size={16} aria-hidden="true" />
            <span className="hidden sm:inline">Đánh dấu đã đọc</span>
          </Button>
        </div>
      </header>

      {/* Offline Alert */}
      {realtime === 'offline' && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-400 text-xs flex items-center gap-2.5" role="status">
          <CircleAlert size={17} className="shrink-0" aria-hidden="true" />
          <span>Kết nối realtime đang gián đoạn. Thông báo vẫn được lưu và sẽ đồng bộ lại khi kết nối phục hồi.</span>
        </div>
      )}

      {error && (
        <p className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm" role="alert">
          {error}
        </p>
      )}

      {/* List / Empty State */}
      {loading && notifications.length === 0 ? null : error && notifications.length === 0 ? null : notifications.length === 0 ? (
        <div className="text-center py-16 px-4 rounded-2xl border border-dashed border-border/80 bg-surface/50 space-y-4">
          <div className="w-14 h-14 rounded-full bg-accent/10 text-accent flex items-center justify-center mx-auto">
            <Bell size={24} aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-text">Chưa có thông báo</h2>
            <p className="text-xs text-muted max-w-sm mx-auto">
              Khi quản trị viên đăng tin hoặc thành viên trong nhóm gửi khoản chia, đề nghị thanh toán hay nhắc đến hạn, thông báo sẽ xuất hiện tại đây.
            </p>
          </div>
          <Link
            to="/sharing"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-accent text-white font-medium text-xs hover:bg-accent/90 transition-colors shadow-xs"
          >
            Mở mục Chia tiền
          </Link>
        </div>
      ) : (
        <ul className="space-y-2.5" aria-label={`${notifications.length} thông báo gần đây`}>
          {notifications.map(item => {
            const isUnread = !item.read_at
            return (
              <li
                key={item.id}
                className={`rounded-2xl border transition-all duration-200 overflow-hidden ${
                  isUnread
                    ? 'bg-surface border-accent/40 shadow-xs'
                    : 'bg-surface/60 border-border/60 hover:bg-surface'
                }`}
              >
                <Link
                  to={item.entity_type === 'admin_notice' ? '/' : item.entity_type === 'planned_expense' ? '/planned-expenses' : '/sharing'}
                  onClick={() => { if (!item.read_at) void markRead(item.id) }}
                  className="flex items-start gap-3.5 p-4 sm:p-5"
                >
                  <span
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      item.entity_type === 'admin_notice'
                        ? 'bg-blue-500/10 text-blue-500'
                        : item.entity_type === 'planned_expense'
                        ? 'bg-amber-500/10 text-amber-500'
                        : 'bg-accent/10 text-accent'
                    }`}
                  >
                    {item.entity_type === 'admin_notice' ? (
                      <Info size={19} aria-hidden="true" />
                    ) : item.entity_type === 'planned_expense' ? (
                      <CalendarClock size={19} aria-hidden="true" />
                    ) : (
                      <HandCoins size={19} aria-hidden="true" />
                    )}
                  </span>

                  <div className="flex-1 min-w-0 space-y-1">
                    <strong className={`text-sm block truncate ${isUnread ? 'font-bold text-text' : 'font-medium text-text/80'}`}>
                      {item.title}
                    </strong>
                    <span className="text-xs text-muted block line-clamp-2">{item.body}</span>
                    <time dateTime={item.created_at} className="text-[11px] text-muted/70 block pt-0.5">
                      {formatDateTime(item.created_at)}
                    </time>
                  </div>

                  {isUnread && (
                    <span className="w-2.5 h-2.5 rounded-full bg-accent shrink-0 mt-1" aria-label="Chưa đọc" />
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      )}

      {/* Pagination & Footnote */}
      {!loading && notifications.length > 0 && (
        <div className="space-y-3 pt-2 text-center">
          <p className="text-xs text-muted">Đang hiển thị {notifications.length} thông báo gần đây</p>
          {hasMore && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => void loadMore()}
              disabled={loadingMore}
            >
              {loadingMore ? 'Đang tải thêm…' : 'Tải thêm thông báo'}
            </Button>
          )}
          <p className="text-[11px] text-muted/70">
            {realtime === 'connected' ? 'Đang nhận cập nhật trực tiếp' : 'Thông báo được lưu trên máy chủ và tải lại khi kết nối phục hồi'}
          </p>
        </div>
      )}
    </section>
  )
}
