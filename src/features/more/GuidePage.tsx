import { Link } from 'react-router-dom'
import {
  ArrowRight, BarChart3, BookOpen, Camera, HandCoins, Landmark, ListChecks,
  LockKeyhole, ReceiptText, Target,
} from 'lucide-react'

const gettingStarted = [
  { title: 'Tạo ví', description: 'Thêm tiền mặt, tài khoản ngân hàng hoặc ví điện tử và nhập số dư hiện tại.', to: '/wallets', action: 'Mở Ví của tôi' },
  { title: 'Ghi khoản thu, chi hoặc chuyển tiền', description: 'Chọn đúng loại giao dịch và ví. Tiền chuyển giữa hai ví của bạn không tính là thu hay chi.', to: '/transactions?action=new', action: 'Ghi giao dịch' },
  { title: 'Theo dõi tổng quan', description: 'Xem số dư, thu chi và các khoản sắp đến hạn trên màn Tổng quan.', to: '/', action: 'Về Tổng quan' },
]

const topics = [
  {
    title: 'Ghi chép thu chi', icon: ReceiptText, to: '/transactions', action: 'Mở Giao dịch',
    details: [
      'Chọn Thu nhập hoặc Chi tiêu, nhập số tiền, ngày, ví và danh mục phù hợp.',
      'Khoản vay và trả nợ được ghi riêng để không nhầm tiền vay thành thu nhập hay tiền gốc thành chi tiêu thông thường.',
      'Bạn có thể sửa hoặc tìm giao dịch trong danh sách; số dư ví được tính từ các giao dịch đã ghi.',
    ],
  },
  {
    title: 'Chia tiền nhóm', icon: HandCoins, to: '/sharing', action: 'Mở Chia tiền',
    details: [
      'Kết nối với người cần chia sẻ, sau đó tạo khoản chi chung và thêm từng món.',
      'Chọn người chịu từng món. Mỗi người cần xác nhận phần của mình trước khi khoản chi được chốt.',
      'Chỉ ví của người thanh toán bị trừ. Phần chia tạo công nợ, không tạo thêm một khoản chi cá nhân cho người còn lại.',
      'Khi trả nợ cho nhau, gửi đề nghị thanh toán; số dư ví chỉ đổi khi người nhận xác nhận.',
    ],
  },
  {
    title: 'Chụp ảnh và quét hóa đơn', icon: Camera, to: '/receipts', action: 'Mở Hóa đơn & OCR',
    details: [
      'Chụp hoặc chọn ảnh hóa đơn để đọc nội dung. Bạn cần kiểm tra lại tên món, số lượng và tổng tiền trước khi lưu.',
      'OCR chỉ gợi ý thông tin; giao dịch chưa được ghi cho đến khi bạn xác nhận.',
      'Muốn ghi nhanh một khoản chi có ảnh, dùng Check-in chi tiêu trong mục Khác.',
    ],
  },
  {
    title: 'Ngân sách và khoản chi dự kiến', icon: Target, to: '/budgets', action: 'Mở Ngân sách',
    details: [
      'Đặt hạn mức theo danh mục hoặc cho toàn bộ chi tiêu tháng.',
      'Thêm khoản sắp phải trả vào Khoản chi dự kiến. Khoản này chưa trừ ví và chưa tính là chi thực tế.',
      'Khi đã thanh toán, chọn “Đã chi”, kiểm tra số tiền, ngày và ví rồi xác nhận để ghi một giao dịch thực tế.',
    ],
  },
  {
    title: 'Theo dõi khoản vay', icon: Landmark, to: '/loans', action: 'Mở Vay & Trả nợ',
    details: [
      'Ghi khoản vay và chọn có ảnh hưởng đến ví hay chỉ theo dõi dư nợ.',
      'Khi trả gốc, chọn đúng khoản vay để cập nhật phần còn nợ. Tiền trả gốc là một loại giao dịch riêng.',
      'Chia sẻ khoản vay là tùy chọn; ví và các giao dịch riêng của bạn vẫn được giữ riêng tư.',
    ],
  },
  {
    title: 'Báo cáo và danh mục', icon: BarChart3, to: '/reports', action: 'Mở Báo cáo',
    details: [
      'Báo cáo tổng hợp các giao dịch theo ngày và danh mục.',
      'Chuyển tiền giữa ví và khoản công nợ đã trả không được tính thành thu nhập hoặc chi tiêu mới.',
      'Bạn có thể thêm hoặc đổi danh mục trong mục Khác để phù hợp cách ghi chép của mình.',
    ],
  },
]

export function GuidePage() {
  return (
    <section className="space-y-8 max-w-5xl mx-auto pb-12" aria-labelledby="guide-title">
      {/* Hero Header */}
      <header className="p-6 sm:p-8 rounded-3xl bg-gradient-to-br from-surface via-surface to-accent/10 border border-border/80 shadow-xs flex items-start gap-4 sm:gap-6">
        <span className="w-12 h-12 rounded-2xl bg-accent text-white flex items-center justify-center shrink-0 shadow-xs">
          <BookOpen size={22} aria-hidden="true" />
        </span>
        <div className="space-y-1">
          <p className="text-[11px] font-bold tracking-widest uppercase text-accent">TRỢ GIÚP MONEYMATE</p>
          <h1 id="guide-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight">
            Hướng dẫn sử dụng
          </h1>
          <p className="text-sm text-muted">
            Những bước cơ bản để ghi chép, chia tiền và theo dõi tài chính cá nhân của bạn.
          </p>
        </div>
      </header>

      {/* Getting Started */}
      <section className="space-y-4" aria-labelledby="guide-start-title">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-accent/10 text-accent flex items-center justify-center">
            <ListChecks size={18} aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] font-bold tracking-wider uppercase text-accent">BẮT ĐẦU</p>
            <h2 id="guide-start-title" className="text-lg font-bold text-text">Thiết lập trong vài bước</h2>
          </div>
        </div>

        <ol className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {gettingStarted.map((step, index) => (
            <li
              key={step.title}
              className="p-5 rounded-2xl bg-surface border border-border/80 shadow-xs flex flex-col justify-between space-y-4"
            >
              <div className="space-y-2">
                <span className="w-7 h-7 rounded-full bg-accent/15 text-accent font-extrabold text-xs flex items-center justify-center">
                  {index + 1}
                </span>
                <h3 className="text-sm font-bold text-text">{step.title}</h3>
                <p className="text-xs text-muted leading-relaxed">{step.description}</p>
              </div>
              <Link
                to={step.to}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline pt-2 border-t border-border/40"
              >
                <span>{step.action}</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ol>
      </section>

      {/* Feature Topics */}
      <section className="space-y-4" aria-label="Hướng dẫn các tính năng">
        <h2 className="text-lg font-bold text-text">Tính năng chính</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {topics.map(({ title, icon: Icon, to, action, details }) => {
            const topicId = `guide-topic-${to.replace(/[^a-z0-9]+/gi, '-')}`
            return (
              <article
                key={title}
                className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs flex flex-col justify-between space-y-4 hover:border-accent/40 transition-colors"
                aria-labelledby={topicId}
              >
                <div className="space-y-3">
                  <header className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-xl bg-accent/10 text-accent flex items-center justify-center shrink-0">
                      <Icon size={18} aria-hidden="true" />
                    </span>
                    <h3 id={topicId} className="text-sm font-bold text-text">
                      {title}
                    </h3>
                  </header>
                  <ul className="space-y-2 text-xs text-muted leading-relaxed list-disc list-inside">
                    {details.map(detail => (
                      <li key={detail} className="pl-1">{detail}</li>
                    ))}
                  </ul>
                </div>
                <Link
                  to={to}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline pt-3 border-t border-border/40"
                >
                  <span>{action}</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </article>
            )
          })}
        </div>
      </section>

      {/* Privacy Note */}
      <aside className="p-5 sm:p-6 rounded-2xl bg-accent/5 border border-accent/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
            <LockKeyhole size={18} aria-hidden="true" />
          </span>
          <div className="space-y-0.5 text-xs">
            <p className="font-bold text-text">Riêng tư theo thiết kế</p>
            <p className="text-muted">
              Ví và giao dịch cá nhân chỉ bạn xem. Khi chia tiền, người khác chỉ thấy những khoản bạn chủ động chia sẻ.
            </p>
          </div>
        </div>
        <Link
          to="/settings"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline shrink-0"
        >
          <span>Cài đặt riêng tư</span>
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </aside>
    </section>
  )
}
