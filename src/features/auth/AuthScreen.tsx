import { useEffect, useState } from 'react'
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck, WalletCards } from 'lucide-react'
import { Link } from 'react-router-dom'
import { z } from 'zod'
import { backendConfigurationError, supabase } from '../../shared/lib/supabase'
import { Button, IconButton, Input } from '../../shared/ui/Controls'

const credentialsSchema = z.object({ email: z.string().email(), password: z.string().min(8).max(128) })
type AuthMode = 'sign-in' | 'sign-up' | 'reset'

function authErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : ''
  if (message.includes('email address not authorized') || message.includes('email_address_not_authorized')) return 'Supabase chưa được phép gửi email đến địa chỉ này. Hãy cấu hình SMTP riêng trong Authentication → SMTP Settings.'
  if (message.includes('email rate limit') || message.includes('over_email_send_rate_limit')) return 'Supabase đang giới hạn số email xác nhận. Chờ rồi thử lại, hoặc cấu hình SMTP riêng.'
  if (message.includes('user already registered') || message.includes('already been registered')) return 'Email này đã có tài khoản. Hãy đăng nhập hoặc chọn “Quên mật khẩu?”.'
  if (message.includes('email not confirmed')) return 'Email chưa được xác nhận. Mở thư xác nhận trong hộp thư hoặc thư rác rồi thử đăng nhập lại.'
  if (message.includes('password should be at least') || message.includes('weak_password')) return 'Mật khẩu cần dài ít nhất 8 ký tự và đáp ứng yêu cầu bảo mật của Supabase.'
  if (message.includes('invalid login credentials')) return 'Email hoặc mật khẩu chưa đúng. Kiểm tra lại hoặc đặt lại mật khẩu.'
  if (message.includes('failed to fetch') || message.includes('network')) return 'Không kết nối được Supabase. Kiểm tra Wi-Fi và thử lại.'
  return 'Không thể hoàn tất yêu cầu. Kiểm tra cài đặt Auth/SMTP trong Supabase rồi thử lại.'
}

export function AuthScreen() {
  const [mode, setMode] = useState<AuthMode>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 6000)
    return () => window.clearTimeout(timer)
  }, [message])

  function changeMode(nextMode: AuthMode) {
    setMode(nextMode)
    setMessage('')
    setShowPassword(false)
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage('')
    const parsed = credentialsSchema.safeParse({ email, password: mode === 'reset' ? 'reset-password-value' : password })
    if (!parsed.success) {
      setMessage(mode === 'reset' ? 'Vui lòng nhập email hợp lệ.' : 'Email hoặc mật khẩu chưa hợp lệ. Mật khẩu cần ít nhất 8 ký tự.')
      return
    }
    if (!supabase) return setMessage(backendConfigurationError ?? 'Chưa kết nối được dịch vụ.')
    setBusy(true)
    try {
      if (mode === 'sign-in') {
        const { error } = await supabase.auth.signInWithPassword({ email: parsed.data.email, password })
        if (error) throw error
      } else if (mode === 'sign-up') {
        const { error } = await supabase.auth.signUp({ email: parsed.data.email, password, options: { emailRedirectTo: window.location.origin } })
        if (error) throw error
        setMessage('Kiểm tra email để xác nhận tài khoản trước khi đăng nhập.')
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, { redirectTo: window.location.origin })
        if (error) throw error
        setMessage('Nếu email đã đăng ký, hướng dẫn đặt lại mật khẩu sẽ được gửi đến hộp thư của bạn.')
      }
    } catch (error) {
      setMessage(authErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const title = mode === 'sign-in' ? 'Chào mừng trở lại' : mode === 'sign-up' ? 'Bắt đầu hành trình' : 'Khôi phục mật khẩu'
  const description = mode === 'sign-in'
    ? 'Đăng nhập để xem dòng tiền và tiếp tục quản lý tài chính của bạn.'
    : mode === 'sign-up'
      ? 'Tạo tài khoản riêng tư để bắt đầu ghi chép và theo dõi dòng tiền.'
      : 'Nhập email đã đăng ký. Chúng tôi sẽ gửi hướng dẫn khôi phục cho bạn.'

  return (
    <main className="min-h-screen bg-bg flex items-center justify-center p-4 sm:p-6 lg:p-8">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-2 rounded-3xl overflow-hidden bg-surface border border-border/80 shadow-2xl">
        {/* Left Branding Story (Desktop) */}
        <aside className="hidden lg:flex flex-col justify-between p-8 xl:p-10 bg-gradient-to-br from-brand-sage via-[#4a6b5c] to-accent text-white relative overflow-hidden">
          <div className="absolute -right-16 -top-16 w-64 h-64 rounded-full bg-white/5 blur-2xl pointer-events-none" />
          <div className="absolute -left-16 -bottom-16 w-64 h-64 rounded-full bg-accent-cyan/10 blur-2xl pointer-events-none" />

          <Link to="/" className="inline-flex items-center gap-3 self-start text-white">
            <span className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center font-black text-lg shadow-xs">
              M
            </span>
            <span className="font-extrabold text-xl tracking-tight">MoneyMate</span>
          </Link>

          <div className="space-y-6 my-auto py-8">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 backdrop-blur-md text-xs font-bold tracking-wider uppercase">
              <span className="w-1.5 h-1.5 rounded-full bg-accent-cyan animate-pulse" />
              TÀI CHÍNH RÕ RÀNG, MỖI NGÀY
            </span>
            <h2 className="text-3xl xl:text-4xl font-extrabold tracking-tight leading-tight">
              Hiểu dòng tiền.<br />
              <em className="not-italic text-brand-aqua">An tâm từng khoản.</em>
            </h2>
            <p className="text-sm text-white/80 leading-relaxed max-w-md">
              Gom thu chi, ngân sách và khoản chia sẻ vào một nơi riêng tư, dễ theo dõi.
            </p>
            <div className="space-y-2.5 pt-2">
              <div className="flex items-center gap-3 text-xs font-semibold text-white/90">
                <span className="w-6 h-6 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                  <WalletCards size={14} />
                </span>
                <span>Sổ thu chi của riêng bạn</span>
              </div>
              <div className="flex items-center gap-3 text-xs font-semibold text-white/90">
                <span className="w-6 h-6 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                  <ShieldCheck size={14} />
                </span>
                <span>Dữ liệu được bảo vệ theo tài khoản</span>
              </div>
            </div>
          </div>

          <span className="text-xs text-white/60">Một cái nhìn rõ ràng hơn về tiền bạc.</span>
        </aside>

        {/* Right Form Card */}
        <section className="p-6 sm:p-8 lg:p-10 flex flex-col justify-center space-y-6" aria-labelledby="auth-title">
          {/* Mobile brand header */}
          <div className="flex items-center gap-2.5 lg:hidden">
            <span className="w-9 h-9 rounded-xl bg-accent text-white flex items-center justify-center font-extrabold text-base shadow-xs">
              M
            </span>
            <span className="font-extrabold text-lg tracking-tight text-text">MoneyMate</span>
          </div>

          <div className="space-y-1">
            <p className="text-[11px] font-bold tracking-widest uppercase text-accent">
              {mode === 'sign-in' ? 'KHÔNG GIAN TÀI CHÍNH CỦA BẠN' : mode === 'sign-up' ? 'TẠO KHÔNG GIAN RIÊNG' : 'HỖ TRỢ TÀI KHOẢN'}
            </p>
            <h1 id="auth-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight">
              {title}
            </h1>
            <p className="text-xs sm:text-sm text-muted">{description}</p>
          </div>

          <form onSubmit={submit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label htmlFor="email" className="text-xs font-semibold text-text/80">Email</label>
              <div className="relative flex items-center">
                <Mail size={17} className="absolute left-3.5 text-muted pointer-events-none" aria-hidden="true" />
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  inputMode="email"
                  placeholder="ten@email.com"
                  required
                  value={email}
                  onChange={event => setEmail(event.target.value)}
                  className="pl-10"
                />
              </div>
            </div>

            {mode !== 'reset' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="password" className="text-xs font-semibold text-text/80">Mật khẩu</label>
                  {mode === 'sign-in' && (
                    <button
                      type="button"
                      onClick={() => changeMode('reset')}
                      className="text-xs font-semibold text-accent hover:underline cursor-pointer"
                    >
                      Quên mật khẩu?
                    </button>
                  )}
                </div>
                <div className="relative flex items-center">
                  <LockKeyhole size={17} className="absolute left-3.5 text-muted pointer-events-none" aria-hidden="true" />
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
                    minLength={8}
                    maxLength={128}
                    placeholder="Ít nhất 8 ký tự"
                    required
                    value={password}
                    onChange={event => setPassword(event.target.value)}
                    className="pl-10 pr-10"
                  />
                  <IconButton
                    label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    type="button"
                    onClick={() => setShowPassword(value => !value)}
                    className="!w-9 !h-9 absolute right-1 text-muted hover:text-text !border-0 !bg-transparent"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </IconButton>
                </div>
                {mode === 'sign-up' && (
                  <p className="text-[11px] text-muted">Dùng ít nhất 8 ký tự để bảo vệ tài khoản.</p>
                )}
              </div>
            )}

            {mode === 'reset' && (
              <p className="text-xs text-muted">
                Đường dẫn khôi phục sẽ được gửi đến email của bạn nếu tài khoản tồn tại.
              </p>
            )}

            <Button
              type="submit"
              variant="primary"
              disabled={busy || !supabase}
              className="w-full !min-h-[46px] text-base"
            >
              <span>{busy ? 'Đang xử lý…' : mode === 'sign-in' ? 'Đăng nhập' : mode === 'sign-up' ? 'Tạo tài khoản' : 'Gửi hướng dẫn'}</span>
              {!busy && <ArrowRight size={18} aria-hidden="true" />}
            </Button>
          </form>

          {!supabase && (
            <p className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-xs" role="status">
              {backendConfigurationError}
            </p>
          )}
          {message && (
            <p
              className={`p-3.5 rounded-xl border text-xs font-medium ${
                message.startsWith('Kiểm tra email') || message.startsWith('Nếu email')
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                  : 'bg-rose-500/10 border-rose-500/25 text-rose-500'
              }`}
              role="status"
            >
              {message}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/40 text-xs">
            {mode === 'sign-in' ? (
              <>
                <span className="text-muted">Chưa có tài khoản?</span>
                <button
                  type="button"
                  onClick={() => changeMode('sign-up')}
                  className="font-bold text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Tạo tài khoản mới</span>
                  <ArrowRight size={14} />
                </button>
              </>
            ) : (
              <>
                <span className="text-muted">{mode === 'sign-up' ? 'Đã có tài khoản?' : 'Bạn nhớ mật khẩu rồi?'}</span>
                <button
                  type="button"
                  onClick={() => changeMode('sign-in')}
                  className="font-bold text-accent hover:underline cursor-pointer"
                >
                  Quay lại đăng nhập
                </button>
              </>
            )}
          </div>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted pt-1">
            <ShieldCheck size={14} className="text-accent" />
            <span>Thông tin đăng nhập được truyền trực tiếp qua Supabase Auth.</span>
          </div>
        </section>
      </div>
    </main>
  )
}
