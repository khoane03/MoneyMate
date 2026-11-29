import { useCallback, useEffect, useState } from 'react'
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Clipboard,
  Download,
  Key,
  Smartphone,
  Zap
} from 'lucide-react'
import { Button } from '../../shared/ui/Controls'
import { supabase } from '../../shared/lib/supabase'
import { computeMessageHash } from '../../shared/lib/bankNotificationParser'
import { useConfirm } from '../../shared/ui/useConfirm'

type WebhookKeyInfo = {
  key_prefix: string
  is_active: boolean
  updated_at: string
}

function generateRandomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  let binary = ''
  bytes.forEach(b => { binary += String.fromCharCode(b) })
  return 'mm_' + btoa(binary).replaceAll('+', '').replaceAll('/', '').replaceAll('=', '').slice(0, 28)
}

export function BankWebhookSettings() {
  const confirm = useConfirm()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [keyInfo, setKeyInfo] = useState<WebhookKeyInfo | null>(null)
  const [latestToken, setLatestToken] = useState<string | null>(null)
  const [copiedToken, setCopiedToken] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [showGuide, setShowGuide] = useState(false)

  // Webhook URL endpoint
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://your-project.supabase.co'
  const webhookUrl = `${supabaseUrl}/functions/v1/bank-webhook`

  const refresh = useCallback(async () => {
    if (!supabase) return
    setLoading(true)
    setError('')
    try {
      const client = supabase
      const keyRes = await client
        .from('user_bank_webhook_keys')
        .select('key_prefix, is_active, updated_at')
        .maybeSingle()

      if (keyRes.error) throw keyRes.error
      setKeyInfo(keyRes.data as WebhookKeyInfo | null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được cài đặt webhook.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const handleGenerateKey = async () => {
    if (!supabase) return
    if (keyInfo) {
      const ok = await confirm({
        title: 'Tạo mã khóa Webhook mới?',
        description: 'Mã khóa cũ sẽ bị vô hiệu hóa ngay lập tức. Bạn cần cập nhật lại mã mới vào phím tắt iPhone.',
        confirmLabel: 'Tạo mã mới',
        tone: 'warning'
      })
      if (!ok) return
    }

    setBusy(true)
    setError('')
    setNotice('')
    try {
      const token = generateRandomToken()
      const tokenHash = await computeMessageHash(token)
      const prefix = token.slice(0, 8)

      const { error: rpcError } = await supabase.rpc('rotate_bank_webhook_key', {
        p_token_hash: tokenHash,
        p_key_prefix: prefix
      })

      if (rpcError) throw rpcError

      setLatestToken(token)
      setNotice('Đã tạo mã Webhook mới thành công. Hãy sao chép và lưu vào Phím tắt iPhone.')
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được mã webhook.')
    } finally {
      setBusy(false)
    }
  }

  const handleCopy = async (text: string, type: 'token' | 'url') => {
    try {
      await navigator.clipboard.writeText(text)
      if (type === 'token') {
        setCopiedToken(true)
        setTimeout(() => setCopiedToken(false), 2000)
      } else {
        setCopiedUrl(true)
        setTimeout(() => setCopiedUrl(false), 2000)
      }
      setNotice('Đã sao chép vào bộ nhớ tạm.')
    } catch {
      setError('Không thể sao chép tự động.')
    }
  }

  const handleSendTestTransaction = async () => {
    if (!supabase) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Chưa đăng nhập.')

      const dateStr = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
      const rawMsg = `TK 0987654321 | GD: -65,000VND | ${dateStr} | SD: 5,432,100VND | ND: Highlands Coffee (Mẫu ${Date.now()})`
      const testHash = await computeMessageHash(rawMsg)

      const { error: rpcErr } = await supabase.rpc('ingest_inbound_bank_transaction', {
        p_user_id: user.id,
        p_bank_code: 'MBB',
        p_account_hint: '4321',
        p_raw_message: rawMsg,
        p_raw_hash: testHash,
        p_amount_bigint: 65000n,
        p_kind: 'expense',
        p_description: 'Highlands Coffee (Giao dịch mẫu)',
        p_occurred_at: new Date().toISOString()
      })
      if (rpcErr) throw rpcErr
      setNotice('Đã tạo thành công 1 giao dịch mẫu! Bạn hãy chuyển sang màn hình Giao dịch hoặc Tổng quan để xem Hộp thư chờ duyệt.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không gửi được giao dịch mẫu.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-5" aria-labelledby="webhook-heading">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-accent/15 text-accent mb-1">
            <Zap size={13} /> TỰ ĐỘNG HÓA IPHONE
          </div>
          <h2 id="webhook-heading" className="text-base sm:text-lg font-bold text-text">Biến động số dư tự động</h2>
          <p className="text-xs text-muted mt-0.5">
            Nhận thông báo biến động số dư từ Phím tắt (Shortcuts) trên iPhone để duyệt nhanh vào sổ chi tiêu.
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          disabled={busy || loading}
          onClick={handleGenerateKey}
          className="self-start sm:self-center !min-h-[38px] text-xs px-3"
        >
          <Key size={14} />
          <span>{keyInfo ? 'Đổi mã Webhook' : 'Kích hoạt Webhook'}</span>
        </Button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle size={16} className="shrink-0 text-rose-500" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-200 text-xs flex items-center gap-2">
          <Check size={16} className="shrink-0 text-emerald-500" />
          <span>{notice}</span>
        </div>
      )}

      {/* Webhook Token & Endpoint details */}
      {keyInfo && (
        <div className="space-y-3 pt-1">
          {latestToken && (
            <div className="p-4 rounded-xl bg-accent/10 border border-accent/25 space-y-2">
              <span className="text-xs font-bold text-accent block">
                Mã khóa bí mật mới (Chỉ hiển thị một lần):
              </span>
              <div className="flex items-center gap-2">
                <code className="flex-1 p-2 rounded-lg bg-surface border border-border text-xs font-mono text-text break-all select-all">
                  {latestToken}
                </code>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => handleCopy(latestToken, 'token')}
                  className="shrink-0 !min-h-[38px] px-3 text-xs"
                >
                  {copiedToken ? <Check size={14} className="text-emerald-500" /> : <Clipboard size={14} />}
                </Button>
              </div>
              <small className="text-[11px] text-muted block">
                Hãy sao chép ngay để cấu hình vào Phím tắt iPhone. Mã này không hiển thị lại vì lý do bảo mật.
              </small>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-surface-raised border border-border space-y-1.5">
              <span className="text-muted block">URL Webhook nhận dữ liệu:</span>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate font-mono text-[11px] text-text" title={webhookUrl}>
                  {webhookUrl}
                </code>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => handleCopy(webhookUrl, 'url')}
                  className="shrink-0 !min-h-[32px] px-2 text-xs"
                  title="Sao chép URL"
                >
                  {copiedUrl ? <Check size={13} className="text-emerald-500" /> : <Clipboard size={13} />}
                </Button>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-surface-raised border border-border flex items-center justify-between">
              <div>
                <span className="text-muted block">Trạng thái khóa:</span>
                <strong className="text-text font-bold mt-0.5 inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" /> Đang hoạt động ({keyInfo.key_prefix}…)
                </strong>
              </div>
              <span className="text-[11px] text-muted">
                Cập nhật: {new Date(keyInfo.updated_at).toLocaleDateString('vi-VN')}
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-accent/5 border border-accent/20">
            <div className="space-y-0.5">
              <span className="text-xs font-bold text-text block">Thử nghiệm Hộp thư biến động</span>
              <span className="text-[11px] text-muted block">Bấm để tạo ngay 1 giao dịch mẫu gửi về Hộp thư chờ duyệt.</span>
            </div>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={handleSendTestTransaction}
              className="!min-h-[34px] px-3 text-xs shrink-0 self-start sm:self-auto"
            >
              <Zap size={13} className="text-accent" />
              <span>Gửi thử 1 giao dịch mẫu</span>
            </Button>
          </div>
        </div>
      )}

      {/* iOS Shortcut Download Card */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-surface-raised border border-border">
        <div className="space-y-0.5">
          <span className="text-xs font-bold text-text flex items-center gap-1.5">
            <Smartphone size={14} className="text-accent" />
            <span>Phím tắt iPhone dựng sẵn (iOS Shortcuts)</span>
          </span>
          <span className="text-[11px] text-muted block">
            Tải nhanh phím tắt từ iCloud và dán URL Webhook + API Key của bạn vào để dùng ngay.
          </span>
        </div>
        <a
          href="https://www.icloud.com/shortcuts/93f493466b1e4edbb47344c92cc8a415"
          target="_blank"
          rel="noopener noreferrer"
          className="primary-button !min-h-[38px] px-3.5 py-2 rounded-xl bg-gradient-to-r from-brand-sage to-accent text-white font-semibold text-xs shadow-xs hover:brightness-105 active:scale-[0.98] inline-flex items-center justify-center gap-1.5 shrink-0 self-start sm:self-auto transition-all"
        >
          <Download size={14} aria-hidden="true" />
          <span>Tải phím tắt</span>
        </a>
      </div>

      {/* Step-by-step iOS Shortcuts Guide Accordion */}
      <div className="pt-2 border-t border-border">
        <button
          type="button"
          onClick={() => setShowGuide(v => !v)}
          className="w-full flex items-center justify-between text-left py-2 text-xs font-bold text-accent hover:underline cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <Smartphone size={15} />
            <span>Xem hướng dẫn cài đặt Tự động hóa trên iPhone</span>
          </span>
          {showGuide ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {showGuide && (
          <div className="p-4 rounded-xl bg-surface-raised border border-border mt-2 space-y-3 text-xs leading-relaxed text-muted animate-in fade-in">
            <div className="space-y-1">
              <strong className="text-text font-bold block">Bước 1: Mở ứng dụng Phím tắt (Shortcuts) trên iPhone</strong>
              <p>Chuyển sang tab <strong>Tự động hóa (Automation)</strong> ở giữa $\rightarrow$ Bấm nút <strong>+</strong> để tạo Tự động hóa mới.</p>
            </div>

            <div className="space-y-1">
              <strong className="text-text font-bold block">Bước 2: Chọn điều kiện kích hoạt</strong>
              <p>Chọn <strong>Tin nhắn (Message)</strong> (nếu nhận SMS từ ngân hàng) HOẶC <strong>Thông báo ứng dụng</strong> (nếu dùng app OTT của Vietcombank, Techcombank, MBBank...).</p>
              <div className="p-2 rounded-lg bg-accent/10 border border-accent/20 text-[11px] text-accent space-y-0.5">
                <span className="font-bold block">💡 Mẹo tự động bỏ qua tin nhắn quảng cáo:</span>
                <span>Tại mục <strong>"Tin nhắn chứa" (Message Contains)</strong>, bạn hãy điền từ khóa biến động số dư như: <code className="font-mono font-bold">SD TK</code> (Vietcombank), <code className="font-mono font-bold">GD:</code> (MBBank), hoặc <code className="font-mono font-bold">bien dong</code> (Techcombank). Khi đó, các tin nhắn quảng cáo, tiếp thị gói vay sẽ bị iPhone tự động bỏ qua và <strong>không gọi API</strong>.</span>
              </div>
              <p className="text-[11px] italic">Bật tùy chọn "Chạy ngay lập tức" (Run Immediately) và tắt "Hỏi trước khi chạy".</p>
            </div>

            <div className="space-y-1">
              <strong className="text-text font-bold block">Bước 3: Thêm tác vụ gửi Webhook sang MoneyMate</strong>
              <p>Thêm tác vụ <strong>"Lấy nội dung từ URL" (Get contents of URL)</strong> với cấu hình:</p>
              <ul className="list-disc list-inside space-y-1 pl-1 text-[11px] font-mono bg-background p-2.5 rounded-lg border border-border/60">
                <li>URL: <span className="text-accent">{webhookUrl}</span></li>
                <li>Phương thức (Method): POST</li>
                <li>Tiêu đề (Headers):
                  <div className="pl-4">
                    - x-webhook-token: [Dán mã token của bạn]<br />
                    - Content-Type: application/json
                  </div>
                </li>
                <li>Yêu cầu nội dung (Request Body): JSON
                  <div className="pl-4">
                    - raw_message: [Chọn biến "Nội dung tin nhắn" từ bước trên]
                  </div>
                </li>
              </ul>
            </div>

            <p className="text-[11px] text-text font-medium pt-1">
              🎉 Sau khi thiết lập xong, mỗi khi ngân hàng gửi thông báo biến động, giao dịch sẽ tự động xuất hiện trong mục <strong>"Biến động số dư mới"</strong> trên MoneyMate để bạn phê duyệt với 1 chạm!
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
