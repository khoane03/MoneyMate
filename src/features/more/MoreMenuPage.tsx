import { useEffect, useState } from 'react'
import {
  BarChart3, Bell, BookOpen, CalendarClock, Zap, WalletCards, FolderTree, HandCoins, Landmark, ScanLine, Settings2,
  ShieldCheck, Target, User,
} from 'lucide-react'
import { useNotifications } from '../notifications/notificationContext'
import { profileInitial, useAccountProfile } from '../auth/accountProfile'
import { MenuLink } from '../../shared/ui/Controls'
import { hasAdminAccess } from '../../shared/lib/adminAccess'

const menuGroups = [
  {
    title: 'Lối tắt',
    items: [
      { to: '/bill-checkin', tone: 'receipt', icon: Zap, title: 'Ghi nhanh', description: 'Lưu khoản chi kèm ảnh hoặc hóa đơn' },
      { to: '/bank-inbox', tone: 'sharing', icon: WalletCards, title: 'Biến động ngân hàng', description: 'Duyệt giao dịch và đối chiếu khoản vay' },
      { to: '/loans', tone: 'loan', icon: Landmark, title: 'Vay & Trả nợ', description: 'Xem đã vay, đã trả và còn nợ theo từng khoản' },
    ],
  },
  {
    title: 'Kế hoạch và danh mục',
    items: [
      { to: '/budgets', tone: 'budget', icon: Target, title: 'Hạn mức & Ngân sách', description: 'Kiểm soát chi tiêu tháng theo danh mục' },
      { to: '/planned-expenses', tone: 'budget', icon: CalendarClock, title: 'Khoản chi dự kiến', description: 'Lên kế hoạch khoản sắp chi và xác nhận khi đã chi' },
      { to: '/categories', tone: 'category', icon: FolderTree, title: 'Danh mục chi tiêu', description: 'Tùy chỉnh nhóm thu nhập và khoản chi' },
    ],
  },
  {
    title: 'CÔNG CỤ THÔNG MINH & CHIA SẺ',
    items: [
      { to: '/receipts', tone: 'receipt', icon: ScanLine, title: 'Hóa đơn & Quét Bill', description: 'Đọc ảnh hóa đơn và kiểm tra thông tin trước khi lưu' },
      { to: '/sharing', tone: 'sharing', icon: HandCoins, title: 'Chia tiền nhóm', description: 'Chia từng món và theo dõi ai cần trả bao nhiêu' },
      { to: '/reports', tone: 'report', icon: BarChart3, title: 'Báo cáo dòng tiền', description: 'Thống kê thu chi và phân tích định kỳ' },
    ],
  },
  {
    title: 'HỆ THỐNG & BẢO MẬT',
    items: [
      { to: '/guide', tone: 'settings', icon: BookOpen, title: 'Hướng dẫn sử dụng', description: 'Cách ghi chép, chia tiền và theo dõi tài chính' },
      { to: '/notifications', tone: 'notification', icon: Bell, title: 'Thông báo', description: 'Cập nhật từ sổ chia tiền, công nợ và quản trị', unread: true },
      { to: '/settings', tone: 'settings', icon: Settings2, title: 'Cài đặt & Phiên đăng nhập', description: 'Quản lý tài khoản, đồng bộ và đăng xuất' },
      { to: '/admin', tone: 'admin', icon: ShieldCheck, title: 'Khu vực quản trị', description: 'Cấu hình hệ thống và danh mục mặc định' },
    ],
  },
]

export function MoreMenuPage() {
  const { unreadCount } = useNotifications()
  const { profile } = useAccountProfile()
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => { let active = true; void hasAdminAccess().then(value => { if (active) setIsAdmin(value) }); return () => { active = false } }, [])
  const visibleGroups = menuGroups.map(group => ({
    ...group,
    items: group.items.filter(item => item.to !== '/admin' || isAdmin),
  })).filter(group => group.items.length > 0)
  return (
    <div className="more-menu-page max-w-4xl mx-auto space-y-6" aria-labelledby="more-menu-title">
      <header className="mobile-only-header pb-2 border-b border-border/50">
        <h1 id="more-menu-title" className="text-2xl sm:text-3xl font-extrabold tracking-tight text-text">Menu &amp; Tiện ích</h1>
        <p className="subheading text-xs sm:text-sm text-muted mt-0.5">Truy cập nhanh mọi công cụ quản lý tài chính và cấu hình.</p>
      </header>
      <section className="menu-profile-card flex items-center gap-4 p-4 sm:p-5 rounded-2xl bg-surface border border-border/80 shadow-xs">
        <div className="menu-avatar w-14 h-14 rounded-2xl bg-gradient-to-br from-brand-sage to-accent text-white flex items-center justify-center font-bold text-xl shadow-md ring-2 ring-white/20 shrink-0 overflow-hidden">
          {profile?.avatarUrl ? <img src={profile.avatarUrl} alt="" className="w-full h-full object-cover" /> : profile?.displayName ? <span>{profileInitial(profile.displayName)}</span> : <User size={24} aria-hidden="true" />}
        </div>
        <div className="menu-profile-info flex flex-col min-w-0">
          <strong className="text-base font-bold text-text truncate">{profile?.displayName || 'Tài khoản MoneyMate'}</strong>
          <span className="menu-profile-badge flex items-center gap-1.5 text-xs text-muted mt-0.5">
            <span className="live-dot w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.4)]" /> Thông tin cá nhân chỉ bạn xem
          </span>
        </div>
      </section>
      {visibleGroups.map(group => (
        <section className="menu-group space-y-2" key={group.title}>
          <h2 className="menu-group-title text-[11px] font-bold tracking-wider uppercase text-muted px-2">{group.title}</h2>
          <nav className="menu-list mm-group" aria-label={group.title}>
            {group.items.map(item => {
              const Icon = item.icon
              const title = item.unread && unreadCount > 0 ? `${item.title} · ${unreadCount} chưa đọc` : item.title
              return <MenuLink key={item.to} to={item.to} tone={item.tone} icon={<Icon size={20} aria-hidden="true" />} title={title} description={item.description} />
            })}
          </nav>
        </section>
      ))}
      <footer className="menu-footer-note text-center py-6 text-xs text-muted/70 space-y-1">
        <p>MoneyMate PWA • Chuẩn tài chính VND vi-VN</p>
        <small className="block">Bảo mật riêng tư &amp; Sẵn sàng hoạt động ngoại tuyến</small>
      </footer>
    </div>
  )
}
