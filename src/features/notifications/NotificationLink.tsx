import { Bell } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useNotifications } from './notificationContext'

export function NotificationLink({ className = 'mobile-icon-btn' }: { className?: string }) {
  const { unreadCount } = useNotifications()
  const label = unreadCount > 0 ? `Thông báo, ${unreadCount} chưa đọc` : 'Thông báo'
  const isSidebar = className.includes('sidebar')

  if (isSidebar) {
    return (
      <Link
        to="/notifications"
        className={`sidebar-notification-link notification-link flex items-center gap-3.5 h-11 px-3.5 rounded-xl text-sm font-medium text-muted hover:text-text hover:bg-accent/8 transition-all relative ${className}`.trim()}
        aria-label={label}
      >
        <div className="relative">
          <Bell size={19} aria-hidden="true" />
          {unreadCount > 0 && (
            <span className="notification-count absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-expense text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-surface" aria-hidden="true">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </div>
        <span className="notification-link-label">Thông báo</span>
      </Link>
    )
  }

  return (
    <Link
      to="/notifications"
      className={`notification-link mobile-icon-btn relative w-8 h-8 rounded-xl flex items-center justify-center text-muted hover:text-text bg-surface border border-border/80 active:scale-95 transition-all ${className}`.trim()}
      aria-label={label}
    >
      <Bell size={17} aria-hidden="true" />
      {unreadCount > 0 && (
        <span className="notification-count absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-expense text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-surface" aria-hidden="true">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </Link>
  )
}
