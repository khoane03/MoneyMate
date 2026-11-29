import { useRef, useState } from 'react'
import { AlertTriangle, Camera, LogOut, Moon, RotateCcw, Save, Sun, Trash2 } from 'lucide-react'
import { supabase } from '../../shared/lib/supabase'
import { clearUserPartition } from '../../data/local/database'
import { useTheme } from '../../shared/lib/themeContext'
import { prepareAvatar, profileInitial, useAccountProfile } from './accountProfile'
import { deletePrivateImage, getPrivateImageUrl, uploadPrivateImage } from '../../shared/lib/privateMedia'
import { resetAllUserData } from '../../shared/lib/transactionActions'
import { showToast } from '../../shared/ui/toast'
import { useConfirm } from '../../shared/ui/useConfirm'
import { LoanSecuritySettings } from '../loans/LoanSecuritySettings'
import { BankWebhookSettings } from './BankWebhookSettings'
import { Button, Input } from '../../shared/ui/Controls'

export function SettingsPage() {
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [name, setName] = useState<string | null>(null)
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const { theme, toggleTheme } = useTheme()
  const { profile, setProfile, loading, error: profileError } = useAccountProfile()
  const displayName = name ?? profile?.displayName ?? ''
  const currentAvatar = avatarPreview ?? profile?.avatarUrl ?? null

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setNotice('')
    const normalizedName = displayName.trim()
    if (!normalizedName || normalizedName.length > 100) { setError('Tên cần có từ 1 đến 100 ký tự.'); return }
    if (!supabase || !profile) { setError('Không kết nối được tài khoản. Vui lòng tải lại trang.'); return }
    setBusy(true)
    let uploadedPath: string | null = null
    try {
      if (avatarFile) {
        const image = await prepareAvatar(avatarFile)
        uploadedPath = await uploadPrivateImage(image, 'avatar')
      }
      const nextPath = uploadedPath ?? profile.avatarPath
      const { data: savedProfile, error: updateError } = await supabase.from('profiles')
        .update({ display_name: normalizedName, avatar_storage_path: nextPath })
        .eq('user_id', profile.userId)
        .select('user_id,display_name,avatar_storage_path')
        .maybeSingle()
      if (updateError) throw updateError
      if (!savedProfile) throw new Error('Không tìm thấy hồ sơ để cập nhật.')
      const avatarUrl = savedProfile.avatar_storage_path
        ? await getPrivateImageUrl(savedProfile.avatar_storage_path, 3600).catch(() => null)
        : null
      setProfile({ userId: savedProfile.user_id, displayName: savedProfile.display_name, avatarPath: savedProfile.avatar_storage_path, avatarUrl })
      if (avatarFile && profile.avatarPath) {
        await deletePrivateImage(profile.avatarPath).catch(() => console.warn('Old private avatar cleanup failed'))
      }
      setName(null); setAvatarFile(null); setAvatarPreview(null); setNotice('Đã cập nhật hồ sơ tài khoản.')
    } catch (cause) {
      if (uploadedPath) await deletePrivateImage(uploadedPath).catch(() => undefined)
      setError(cause instanceof Error && cause.message.startsWith('Ảnh') || cause instanceof Error && cause.message.startsWith('Chỉ') || cause instanceof Error && cause.message.startsWith('Không')
        ? cause.message : 'Không lưu được hồ sơ. Kiểm tra kết nối rồi thử lại.')
    } finally { setBusy(false) }
  }

  async function removeAvatar() {
    if (!supabase || !profile?.avatarPath) return
    setBusy(true); setError(''); setNotice('')
    const { data: savedProfile, error: updateError } = await supabase.from('profiles').update({ avatar_storage_path: null })
      .eq('user_id', profile.userId).select('user_id,display_name,avatar_storage_path').maybeSingle()
    if (updateError || !savedProfile) { setError('Không thể gỡ ảnh đại diện. Vui lòng thử lại.'); setBusy(false); return }
    await deletePrivateImage(profile.avatarPath).catch(() => undefined)
    setProfile({ userId: savedProfile.user_id, displayName: savedProfile.display_name, avatarPath: null, avatarUrl: null })
    setAvatarFile(null); setAvatarPreview(null); setName(null); setNotice('Đã gỡ ảnh đại diện.'); setBusy(false)
  }

  async function handleResetAll() {
    const first = await confirm({
      title: 'Xóa toàn bộ dữ liệu thu chi & công nợ?',
      description: 'Tất cả giao dịch thu chi, khoản vay/trả nợ, ngân sách, khoản dự kiến, hóa đơn và thông báo sẽ bị xóa vĩnh viễn. Hồ sơ tài khoản và danh mục vẫn được giữ lại.',
      confirmLabel: 'Tiếp tục',
      cancelLabel: 'Hủy',
      tone: 'danger',
    })
    if (!first) return

    const second = await confirm({
      title: 'Xác nhận lần cuối: Reset All',
      description: 'Hành động này không thể hoàn tác. Bạn chắc chắn muốn đặt lại toàn bộ sổ sách về trạng thái trống?',
      confirmLabel: 'Xóa toàn bộ ngay',
      cancelLabel: 'Giữ lại dữ liệu',
      tone: 'danger',
    })
    if (!second) return

    setResetBusy(true)
    setError('')
    try {
      await resetAllUserData()
      showToast('Đã xóa toàn bộ dữ liệu thu chi, nợ và đặt lại sổ sách.', 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đặt lại dữ liệu. Vui lòng thử lại.'
      showToast(msg, 'error')
    } finally {
      setResetBusy(false)
    }
  }

  async function signOut() {
    if (!supabase) return
    setBusy(true); setError('')
    const { data } = await supabase.auth.getUser()
    const userId = data.user?.id
    const { error: signOutError } = await supabase.auth.signOut()
    if (signOutError) { setError('Không thể đăng xuất. Kiểm tra kết nối và thử lại.'); setBusy(false); return }
    if (userId) await clearUserPartition(userId)
    setBusy(false)
  }

  function chooseAvatar(file?: File) {
    if (!file) return
    setError(''); setNotice('')
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
      setError(file.size > 8 * 1024 * 1024 ? 'Ảnh cần nhỏ hơn 8 MB.' : 'Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP.'); return
    }
    if (avatarPreview) URL.revokeObjectURL(avatarPreview)
    setAvatarFile(file); setAvatarPreview(URL.createObjectURL(file))
  }

  function clearAvatarDraft() {
    if (avatarPreview) URL.revokeObjectURL(avatarPreview)
    setAvatarPreview(null); setAvatarFile(null)
  }

  return (
    <section className="space-y-6 max-w-4xl mx-auto pb-12" aria-labelledby="settings-title">
      {/* Header */}
      <header className="pb-2 border-b border-border/40">
        <p className="text-[11px] font-bold tracking-widest uppercase text-accent">TÀI KHOẢN & RIÊNG TƯ</p>
        <h1 id="settings-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight mt-0.5">
          Cài đặt
        </h1>
      </header>

      {/* Profile Form Panel */}
      <form onSubmit={saveProfile} className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-5">
        <div>
          <h2 className="text-base font-bold text-text">Hồ sơ tài khoản</h2>
          <p className="text-xs text-muted mt-0.5">Tên và ảnh đại diện sẽ hiển thị trong danh sách thành viên của nhóm chia sẻ.</p>
        </div>

        {loading ? (
          <p className="text-xs text-muted" role="status">Đang tải hồ sơ…</p>
        ) : profileError ? (
          <p className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-xs" role="alert">{profileError}</p>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div
                className="w-20 h-20 rounded-2xl overflow-hidden bg-accent/15 border-2 border-accent/30 flex items-center justify-center shrink-0 shadow-xs"
                aria-label="Ảnh đại diện xem trước"
              >
                {currentAvatar ? (
                  <img src={currentAvatar} alt="Ảnh đại diện" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-2xl font-bold text-accent">{profileInitial(displayName)}</span>
                )}
              </div>

              <div className="space-y-2 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="secondary" type="button" onClick={() => fileInput.current?.click()} disabled={busy}>
                    <Camera size={16} />
                    <span>Chọn ảnh</span>
                  </Button>
                  {(avatarFile || profile?.avatarPath) && (
                    <Button
                      variant="danger"
                      type="button"
                      onClick={() => avatarFile ? clearAvatarDraft() : void removeAvatar()}
                      disabled={busy}
                    >
                      <Trash2 size={16} />
                      <span>{avatarFile ? 'Bỏ ảnh đã chọn' : 'Gỡ ảnh'}</span>
                    </Button>
                  )}
                </div>
                <p className="text-[11px] text-muted">
                  JPG, PNG hoặc WebP · tối đa 8 MB. Ảnh được thu gọn còn tối đa 512 px.
                </p>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label="Chọn ảnh đại diện"
                  className="sr-only"
                  onChange={event => { chooseAvatar(event.target.files?.[0]); event.currentTarget.value = '' }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="account-display-name" className="text-xs font-semibold text-text/80">
                  Tên hiển thị
                </label>
                <span className="text-[11px] text-muted">{displayName.length}/100 ký tự</span>
              </div>
              <Input
                id="account-display-name"
                value={displayName}
                onChange={event => setName(event.target.value)}
                maxLength={100}
                autoComplete="name"
                required
                placeholder="Ví dụ: Minh Anh"
              />
            </div>

            {error && (
              <p className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-xs" role="alert">
                {error}
              </p>
            )}
            {notice && (
              <p className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 text-xs font-medium" role="status">
                {notice}
              </p>
            )}

            <div className="flex justify-end pt-1">
              <Button
                variant="primary"
                type="submit"
                disabled={busy || (!avatarFile && displayName.trim() === (profile?.displayName ?? ''))}
              >
                <Save size={16} />
                <span>{busy ? 'Đang lưu…' : 'Lưu hồ sơ'}</span>
              </Button>
            </div>
          </>
        )}
      </form>

      {/* Loan Security Settings */}
      <LoanSecuritySettings />

      {/* Bank Webhook & iOS Shortcuts Settings */}
      <BankWebhookSettings />

      {/* Theme Toggle Panel */}
      <div className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-text">Giao diện</h2>
          <p className="text-xs text-muted mt-0.5">Chọn chế độ sáng hoặc tối. Lựa chọn được lưu trên thiết bị này.</p>
          <p className="text-xs text-accent font-medium mt-1" role="status">
            Đang dùng giao diện {theme === 'dark' ? 'tối' : 'sáng'}
          </p>
        </div>
        <Button
          variant="secondary"
          type="button"
          onClick={toggleTheme}
          aria-label={`Chuyển sang giao diện ${theme === 'dark' ? 'sáng' : 'tối'}`}
          className="self-start sm:self-auto shrink-0"
        >
          {theme === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
          <span>{theme === 'dark' ? 'Bật giao diện sáng' : 'Bật giao diện tối'}</span>
        </Button>
      </div>

      {/* Reset All Financial Data Panel */}
      <div className="p-5 sm:p-6 rounded-2xl bg-rose-500/5 border border-rose-500/25 shadow-xs space-y-3">
        <div className="flex items-start gap-3">
          <span className="p-2 rounded-xl bg-rose-500/15 text-rose-500 shrink-0 mt-0.5">
            <AlertTriangle size={18} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-bold text-text">Đặt lại dữ liệu (Reset All)</h2>
            <p className="text-xs text-muted mt-0.5 leading-relaxed">
              Xóa toàn bộ thông tin thu chi, công nợ, ngân sách, khoản dự kiến và hóa đơn để bắt đầu lại từ đầu. Tài khoản và danh mục vẫn được giữ nguyên.
            </p>
          </div>
        </div>
        <Button
          variant="danger"
          type="button"
          onClick={() => void handleResetAll()}
          disabled={resetBusy || busy || !supabase}
        >
          <RotateCcw size={16} className={resetBusy ? 'animate-spin' : ''} />
          <span>{resetBusy ? 'Đang xóa dữ liệu…' : 'Reset All · Xóa toàn bộ thu chi & nợ'}</span>
        </Button>
      </div>

      {/* Session / Sign out Panel */}
      <div className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-3">
        <div>
          <h2 className="text-base font-bold text-text">Phiên đăng nhập</h2>
          <p className="text-xs text-muted mt-0.5">Đăng xuất sẽ xóa dữ liệu đang lưu cục bộ của tài khoản này trên thiết bị.</p>
        </div>
        {error && <p className="text-xs text-rose-500" role="alert">{error}</p>}
        <Button
          variant="danger"
          type="button"
          onClick={() => void signOut()}
          disabled={busy || !supabase}
        >
          <LogOut size={16} />
          <span>{busy ? 'Đang đăng xuất…' : 'Đăng xuất'}</span>
        </Button>
      </div>
    </section>
  )
}
