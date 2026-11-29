import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createWorker } from 'tesseract.js'
import { Camera, Check, FileImage, LoaderCircle, Plus, ReceiptText, RotateCcw, Trash2, Upload, X } from 'lucide-react'
import { supabase } from '../../shared/lib/supabase'
import { calculateLineTotal } from '../../shared/lib/sharedSplits'
import { formatVnd, normalizeVndInput, parseVnd } from '../../shared/lib/money'
import { formatDate } from '../../shared/lib/dateFormat'
import { fetchAllPages } from '../../shared/lib/pagination'
import { parseReceiptText } from '../../shared/lib/receiptOcr'
import { createUuid } from '../../shared/lib/uuid'
import { LoadingModal } from '../../shared/ui/LoadingModal'
import { ImageViewer } from '../../shared/ui/ImageViewer'
import { AmountInWords } from '../../shared/ui/AmountInWords'
import { useConfirm } from '../../shared/ui/useConfirm'
import { deletePrivateImage, getPrivateImageUrl, uploadPrivateImage } from '../../shared/lib/privateMedia'
import { Button, Dropdown, IconButton, Input } from '../../shared/ui/Controls'

type Category = { id: string; name: string }
type ReceiptItemDraft = { id: string; name: string; quantity: string; unitPrice: string; confidence: number | null }
type ReceiptRecord = { id: string; storage_path: string | null; merchant: string; accounting_date: string; total_bigint: string; original_name: string; ocr_confidence: number | null; created_at: string }
const MAX_IMAGE_BYTES = 15 * 1024 * 1024
const RECEIPT_PAGE_SIZE = 30
const todayHcm = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
const newItem = (): ReceiptItemDraft => ({ id: createUuid(), name: '', quantity: '1', unitPrice: '', confidence: null })

function sha256(blob: Blob) {
  return blob.arrayBuffer().then(buffer => crypto.subtle.digest('SHA-256', buffer)).then(hash =>
    [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join(''))
}

async function prepareOcrImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (!context) { bitmap.close(); throw new Error('Trình duyệt không thể xử lý ảnh này.') }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Không thể chuẩn bị ảnh để đọc hóa đơn.')), 'image/jpeg', 0.9))
}

export function ReceiptsPage() {
  const confirm = useConfirm()
  const inputRef = useRef<HTMLInputElement>(null)
  const workerRef = useRef<Awaited<ReturnType<typeof createWorker>> | null>(null)
  const [userId, setUserId] = useState('')
  const [receiptId, setReceiptId] = useState('')
  const [idempotencyKey, setIdempotencyKey] = useState(() => createUuid())
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [categories, setCategories] = useState<Category[]>([])
  const [records, setRecords] = useState<ReceiptRecord[]>([])
  const [categoryId, setCategoryId] = useState('')
  const [merchant, setMerchant] = useState('')
  const [accountingDate, setAccountingDate] = useState(todayHcm())
  const [total, setTotal] = useState('')
  const [items, setItems] = useState<ReceiptItemDraft[]>([])
  const [ocrConfidence, setOcrConfidence] = useState<number | null>(null)
  const [rawOcrText, setRawOcrText] = useState('')
  const [ocrProgress, setOcrProgress] = useState(0)
  const [ocrStatus, setOcrStatus] = useState('')
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMoreRecords, setHasMoreRecords] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return }
    const client = supabase
    setLoading(true); setError('')
    const { data: authData, error: authError } = await client.auth.getUser()
    if (authError || !authData.user) { setError('Hãy đăng nhập để lưu hóa đơn vào sổ riêng.'); setLoading(false); return }
    setUserId(authData.user.id)
    const [categoryResult, receiptResult] = await Promise.all([
      fetchAllPages((from, to) => client.from('categories').select('id,name').eq('kind','expense')
        .order('name').order('id').range(from, to)),
      client.from('receipts').select('id,storage_path,merchant,accounting_date,total_bigint,original_name,ocr_confidence,created_at').order('created_at',{ascending:false}).order('id',{ascending:false}).range(0,RECEIPT_PAGE_SIZE-1)
    ])
    if (categoryResult.error || receiptResult.error) {
      setError('Chưa tải được hóa đơn. Kiểm tra migration 202611070004_receipts và quyền RLS trên Supabase.')
    } else {
      setCategories((categoryResult.data ?? []) as Category[])
      setRecords((receiptResult.data ?? []) as ReceiptRecord[])
      setHasMoreRecords((receiptResult.data ?? []).length === RECEIPT_PAGE_SIZE)
    }
    setLoading(false)
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    if (!file) { setPreviewUrl(''); return }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  async function loadMoreRecords() {
    if (!supabase || loadingMore || !hasMoreRecords) return
    setLoadingMore(true)
    const from = records.length
    const to = from + RECEIPT_PAGE_SIZE - 1
    const { data, error: fetchError } = await supabase.from('receipts')
      .select('id,storage_path,merchant,accounting_date,total_bigint,original_name,ocr_confidence,created_at')
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)
    if (!fetchError && data) {
      setRecords(current => [...current, ...data as ReceiptRecord[]])
      setHasMoreRecords(data.length === RECEIPT_PAGE_SIZE)
    }
    setLoadingMore(false)
  }

  function selectImage(candidate?: File) {
    if (!candidate) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(candidate.type)) { setError('Chỉ chấp nhận ảnh JPG, PNG hoặc WebP.'); return }
    if (candidate.size > MAX_IMAGE_BYTES) { setError('Ảnh quá lớn. Vui lòng chọn ảnh dưới 15 MB.'); return }
    setError(''); setNotice(''); setFile(candidate); setReceiptId(createUuid()); setIdempotencyKey(createUuid())
    setMerchant(''); setAccountingDate(todayHcm()); setTotal(''); setItems([]); setOcrConfidence(null); setRawOcrText(''); setOcrProgress(0)
  }

  const calculatedTotal = useMemo(() => {
    let sum = 0n
    for (const item of items) {
      try { sum += calculateLineTotal(item.quantity, item.unitPrice) }
      catch { return 0n }
    }
    return sum
  }, [items])

  const parsedTotal = useMemo(() => {
    try { return parseVnd(total) } catch { return 0n }
  }, [total])

  const totalMatches = calculatedTotal > 0n && calculatedTotal === parsedTotal
  const canRead = Boolean(file && !reading)

  async function runOcr() {
    if (!file || reading) return
    setReading(true); setError(''); setNotice(''); setOcrProgress(0); setOcrStatus('Đang khởi tạo công cụ OCR…')
    let worker: Awaited<ReturnType<typeof createWorker>> | null = null
    try {
      const image = await prepareOcrImage(file)
      worker = await createWorker('vie', 1, {
        langPath: 'https://tessdata.projectnaptha.com/4.0.0',
        cacheMethod: 'write',
        logger: message => {
          if (message.status) setOcrStatus(message.status === 'recognizing text' ? 'Đang đọc nội dung hóa đơn…' : 'Đang tải bộ đọc tiếng Việt…')
          if (message.status === 'recognizing text') setOcrProgress(Math.round(message.progress * 100))
        }
      })
      workerRef.current = worker
      const result = await worker.recognize(image, { rotateAuto: true })
      const suggestion = parseReceiptText(result.data.text)
      setIdempotencyKey(createUuid())
      setRawOcrText(result.data.text)
      setMerchant(current => current || suggestion.merchant)
      setAccountingDate(suggestion.accountingDate || todayHcm())
      setOcrConfidence(result.data.confidence)
      setItems(suggestion.items.length ? suggestion.items.map(item => ({ id: createUuid(), name: item.name, quantity: item.quantity, unitPrice: item.unitPrice, confidence: result.data.confidence })) : [])
      setTotal(suggestion.total)
      setOcrStatus('Đã đọc xong. Hãy so sánh từng dòng với ảnh trước khi lưu.')
      if (!suggestion.total) setNotice('Chưa nhận diện được tổng tiền. Nhập tổng hóa đơn và các món thủ công để xác nhận.')
      else if (!suggestion.items.length) setNotice('Chưa tách được món hàng. Thêm các dòng hoặc xác nhận một dòng tổng trước khi lưu.')
      setOcrProgress(100)
    } catch (cause) {
      setError(cause instanceof Error ? `Không đọc được ảnh: ${cause.message}` : 'Không đọc được ảnh. Kiểm tra kết nối để tải bộ OCR tiếng Việt rồi thử lại.')
      setOcrStatus('OCR chưa hoàn tất.')
    } finally {
      workerRef.current = null
      if (worker) await worker.terminate().catch(() => undefined)
      setReading(false)
    }
  }

  async function cancelOcr() {
    const worker = workerRef.current
    workerRef.current = null
    if (worker) await worker.terminate().catch(() => undefined)
    setReading(false); setOcrStatus('Đã hủy đọc hóa đơn. Ảnh vẫn giữ nguyên.')
  }

  function updateItem(id: string, update: Partial<ReceiptItemDraft>) {
    setIdempotencyKey(createUuid())
    setItems(current => current.map(item => item.id === id ? { ...item, ...update } : item))
  }

  async function saveReceipt(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setNotice('')
    if (!supabase || !file || !userId) { setError('Cần đăng nhập và chọn ảnh hóa đơn trước khi lưu.'); return }
    if (!totalMatches) { setError('Tổng các dòng món hàng phải bằng đúng tổng hóa đơn. Hãy đối chiếu ảnh và chỉnh số tiền trước khi xác nhận.'); return }
    if (items.length === 0) { setError('Thêm ít nhất một dòng món hàng.'); return }
    if (ocrConfidence !== null && ocrConfidence < 55) {
      const accepted = await confirm({ title: 'Độ tin cậy OCR thấp', description: 'Hãy đối chiếu ảnh và kiểm tra lại toàn bộ tên món, số lượng và giá trước khi lưu giao dịch.', confirmLabel: 'Tôi đã kiểm tra', tone: 'warning' })
      if (!accepted) return
    }
    let amount: bigint
    try { amount = parseVnd(total); if (amount <= 0n) throw new Error() } catch { setError('Tổng hóa đơn cần là số nguyên đồng dương.'); return }
    setSaving(true)
    let storagePath: string | null = null
    try {
      const checksum = await sha256(file)
      storagePath = await uploadPrivateImage(file, 'receipt', checksum)
      const occurredAt = new Date(`${accountingDate}T12:00:00+07:00`).toISOString()
      const rpcItems = items.map((item, index) => ({ name: item.name.trim(), quantity: item.quantity.replace(',','.'), unit_price: item.unitPrice, confidence: item.confidence, position: index }))
      const { error: saveError } = await supabase.rpc('create_receipt_expense', {
        p_receipt_id: receiptId, p_wallet_id: null, p_category_id: categoryId || null,
        p_merchant: merchant.trim(), p_occurred_at: occurredAt, p_accounting_date: accountingDate,
        p_total_bigint: amount.toString(), p_storage_path: storagePath, p_checksum: checksum,
        p_original_name: file.name.slice(0,255), p_ocr_confidence: ocrConfidence,
        p_items: rpcItems, p_idempotency_key: idempotencyKey
      })
      if (saveError) throw new Error(saveError.message.includes('does not exist') ? 'Cơ sở dữ liệu chưa có bảng hóa đơn. Hãy áp dụng migration 202611070004_receipts trước.' : 'Không thể xác nhận hóa đơn. Kiểm tra tổng các món và quyền truy cập rồi thử lại.')
      setNotice('Đã lưu hóa đơn riêng tư và ghi thành một giao dịch chi.')
      setFile(null); setReceiptId(''); setIdempotencyKey(createUuid()); setItems([]); setTotal(''); setMerchant(''); setOcrConfidence(null); setOcrProgress(0)
      await refresh()
    } catch (cause) {
      if (storagePath) await deletePrivateImage(storagePath).catch(() => undefined)
      setError(cause instanceof Error ? cause.message : 'Không thể lưu hóa đơn. Dữ liệu vẫn còn trên biểu mẫu để thử lại.')
    }
    setSaving(false)
  }

  const confidenceLabel = useMemo(() => ocrConfidence === null ? '' : ocrConfidence >= 80 ? 'Khá rõ' : ocrConfidence >= 55 ? 'Cần kiểm tra' : 'Độ tin cậy thấp', [ocrConfidence])

  return (
    <section className="space-y-6 max-w-5xl mx-auto pb-12" aria-labelledby="receipts-title">
      <LoadingModal message={reading ? (ocrStatus || 'Đang bóc tách nội dung hóa đơn…') : 'Đang tải danh sách hóa đơn…'} show={loading || reading} />

      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-border/40">
        <div>
          <p className="text-[11px] font-bold tracking-widest uppercase text-accent">ẢNH XỬ LÝ TRÊN THIẾT BỊ</p>
          <h1 id="receipts-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight mt-0.5">
            Hóa đơn & OCR
          </h1>
          <p className="text-sm text-muted mt-1">
            Đọc hóa đơn tiếng Việt, kiểm tra từng con số rồi mới ghi thành giao dịch chi.
          </p>
        </div>
        <Button
          variant="secondary"
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          aria-label="Tải lại hóa đơn"
          className="self-start sm:self-auto shrink-0"
        >
          <RotateCcw size={16} className={loading ? 'animate-spin' : ''} />
          <span>Tải lại</span>
        </Button>
      </header>

      {/* Privacy Callout */}
      <div className="p-4 rounded-2xl bg-accent/10 border border-accent/20 flex items-center gap-3 text-xs text-text">
        <FileImage size={18} className="text-accent shrink-0" />
        <span>Ảnh được đọc ngay trên trình duyệt. Chỉ tải lên kho riêng tư của tài khoản này sau khi bạn xác nhận lưu.</span>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm flex items-center justify-between gap-3" role="alert">
          <span>{error}</span>
          <Button variant="secondary" onClick={() => void refresh()}>Tải lại</Button>
        </div>
      )}

      {notice && (
        <p className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 text-sm font-medium" role="status">
          {notice}
        </p>
      )}

      {/* No file chosen: Capture Hero */}
      {!file ? (
        <div className="text-center py-16 px-4 rounded-3xl border-2 border-dashed border-border/80 bg-surface/50 space-y-4">
          <div className="w-16 h-16 rounded-3xl bg-accent/10 text-accent flex items-center justify-center mx-auto shadow-xs">
            <Camera size={30} />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-text">Chụp hoặc chọn ảnh hóa đơn</h2>
            <p className="text-xs text-muted max-w-md mx-auto leading-relaxed">
              JPG, PNG hoặc WebP · tối đa 15 MB. Tải bộ OCR tiếng Việt lần đầu cần có mạng; ảnh không được gửi đến nhà cung cấp thứ ba.
            </p>
          </div>
          <Button
            type="button"
            variant="primary"
            onClick={() => inputRef.current?.click()}
            className="!min-h-[46px]"
          >
            <Camera size={18} />
            <span>Chụp ảnh hoặc chọn tệp</span>
          </Button>
        </div>
      ) : (
        /* Workspace */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Photo Preview Panel */}
          <section className="p-5 sm:p-6 rounded-3xl bg-surface border border-border/80 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-border/40">
              <div>
                <h2 className="text-base font-bold text-text">Ảnh gốc</h2>
                <p className="text-xs text-muted">{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</p>
              </div>
              <IconButton
                type="button"
                label="Bỏ ảnh hóa đơn"
                onClick={() => { setFile(null); setError(''); setNotice('') }}
                disabled={saving || reading}
              >
                <X size={17} />
              </IconButton>
            </div>

            <div className="rounded-2xl overflow-hidden bg-black/5 dark:bg-black/20 border border-border/60 max-h-[380px] flex items-center justify-center">
              {previewUrl && (
                <img src={previewUrl} alt={`Xem trước ảnh hóa đơn ${file.name}`} className="max-h-[380px] w-auto object-contain mx-auto" />
              )}
            </div>

            <div className="space-y-2 pt-2">
              {reading ? (
                <div className="space-y-2 p-3.5 rounded-xl bg-surface-raised border border-border/60">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="inline-flex items-center gap-1.5 text-accent">
                      <LoaderCircle size={16} className="animate-spin" />
                      {ocrStatus}
                    </span>
                    <strong className="text-text">{ocrProgress}%</strong>
                  </div>
                  <div className="h-2 w-full bg-muted/15 rounded-full overflow-hidden">
                    <div className="h-full bg-accent rounded-full transition-all duration-300" style={{ width: `${ocrProgress}%` }} />
                  </div>
                  <Button type="button" variant="secondary" onClick={() => void cancelOcr()} className="w-full">
                    <X size={16} />
                    <span>Hủy đọc</span>
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void runOcr()}
                  disabled={!canRead}
                  className="w-full"
                >
                  <ReceiptText size={17} />
                  <span>{ocrConfidence === null ? 'Đọc hóa đơn bằng OCR' : 'Đọc lại ảnh'}</span>
                </Button>
              )}
            </div>
          </section>

          {/* Form Review Panel */}
          <form onSubmit={saveReceipt} className="p-5 sm:p-6 rounded-3xl bg-surface border border-border/80 shadow-xs space-y-4">
            <div className="flex items-start justify-between gap-3 pb-2 border-b border-border/40">
              <div>
                <p className="text-[11px] font-bold tracking-wider uppercase text-accent">BƯỚC 2 · ĐỐI CHIẾU VÀ XÁC NHẬN</p>
                <h2 className="text-base font-bold text-text mt-0.5">Kiểm tra nội dung</h2>
                <p className="text-xs text-muted">OCR chỉ đưa ra gợi ý. Số tiền chưa được ghi vào sổ cho đến khi bạn xác nhận.</p>
              </div>
              {ocrConfidence !== null && (
                <span className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${
                  ocrConfidence < 55
                    ? 'bg-rose-500/10 text-rose-500 border border-rose-500/20'
                    : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                }`}>
                  {confidenceLabel} · {Math.round(ocrConfidence)}%
                </span>
              )}
            </div>

            {ocrStatus && <p className="text-xs text-accent font-medium">{ocrStatus}</p>}
            {rawOcrText && (
              <details className="text-xs text-muted p-2 rounded-xl bg-surface-raised border border-border/60">
                <summary className="cursor-pointer font-semibold text-text">Văn bản OCR gốc để đối chiếu</summary>
                <pre className="mt-2 text-[11px] whitespace-pre-wrap max-h-36 overflow-y-auto">{rawOcrText}</pre>
              </details>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1 sm:col-span-2">
                <label htmlFor="receipt-merchant" className="text-xs font-semibold text-text/80">Cửa hàng</label>
                <Input
                  id="receipt-merchant"
                  value={merchant}
                  onChange={event => { setIdempotencyKey(createUuid()); setMerchant(event.target.value) }}
                  maxLength={160}
                  placeholder="Ví dụ: Siêu thị Co.opmart, Highlands Coffee..."
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="receipt-date" className="text-xs font-semibold text-text/80">Ngày trên hóa đơn</label>
                <Input
                  id="receipt-date"
                  type="date"
                  value={accountingDate}
                  onChange={event => { setIdempotencyKey(createUuid()); setAccountingDate(event.target.value) }}
                  required
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="receipt-category" className="text-xs font-semibold text-text/80">Danh mục chi</label>
                <Dropdown
                  id="receipt-category"
                  value={categoryId}
                  onChange={event => { setIdempotencyKey(createUuid()); setCategoryId(event.target.value) }}
                >
                  <option value="">Không chọn</option>
                  {categories.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}
                </Dropdown>
              </div>

              <div className="space-y-1">
                <label htmlFor="receipt-total" className="text-xs font-semibold text-text/80">Tổng hóa đơn (₫)</label>
                <Input
                  id="receipt-total"
                  inputMode="numeric"
                  value={total}
                  onChange={event => { setIdempotencyKey(createUuid()); setTotal(normalizeVndInput(event.target.value)) }}
                  required
                  placeholder="0"
                />
                <AmountInWords id="receipt-total" value={total} />
              </div>
            </div>

            {/* Items list */}
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-text">Các món hàng</h3>
                  <p className="text-[11px] text-muted">Kiểm tra số lượng, đơn giá và thành tiền; tổng phải khớp với hóa đơn.</p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  className="!min-h-[36px] !px-3 !py-1 !text-xs shrink-0"
                  onClick={() => { setIdempotencyKey(createUuid()); setItems(current => [...current, newItem()]) }}
                >
                  <Plus size={15} />
                  <span>Thêm dòng</span>
                </Button>
              </div>

              {items.length === 0 ? (
                <div className="p-4 rounded-2xl bg-surface-raised border border-dashed border-border/60 text-center space-y-2">
                  <p className="text-xs text-muted">Chưa tách được món. Bạn có thể nhập thủ công hoặc tạo một dòng tổng.</p>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => { setIdempotencyKey(createUuid()); setItems([{ ...newItem(), name: 'Tổng hóa đơn', unitPrice: total }]) }}
                    disabled={!total}
                    className="!min-h-[36px] !text-xs"
                  >
                    Tạo dòng tổng
                  </Button>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {items.map((item, index) => {
                    let lineTotal: bigint | null = null
                    try { lineTotal = calculateLineTotal(item.quantity, item.unitPrice) }
                    catch { /* incomplete */ }
                    return (
                      <div key={item.id} className="p-3.5 rounded-2xl bg-surface-raised border border-border/60 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-text">Món {index + 1}</span>
                          <IconButton
                            type="button"
                            label={`Xóa món ${index + 1}`}
                            onClick={() => { setIdempotencyKey(createUuid()); setItems(current => current.filter(row => row.id !== item.id)) }}
                            className="!w-7 !h-7 text-rose-500 hover:bg-rose-500/10 !border-0"
                          >
                            <Trash2 size={14} />
                          </IconButton>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <Input
                            placeholder="Tên món"
                            value={item.name}
                            onChange={event => updateItem(item.id, { name: event.target.value })}
                            maxLength={120}
                            required
                            className="!min-h-[38px] text-xs"
                          />
                          <Input
                            placeholder="Số lượng"
                            inputMode="decimal"
                            value={item.quantity}
                            onChange={event => updateItem(item.id, { quantity: event.target.value.replace(/[^0-9.,]/g, '') })}
                            required
                            className="!min-h-[38px] text-xs"
                          />
                          <Input
                            placeholder="Đơn giá"
                            inputMode="numeric"
                            value={item.unitPrice}
                            onChange={event => updateItem(item.id, { unitPrice: normalizeVndInput(event.target.value) })}
                            required
                            className="!min-h-[38px] text-xs"
                          />
                        </div>
                        <div className="text-right text-xs">
                          <span className="text-muted text-[11px]">Thành tiền: </span>
                          <strong className="text-text tabular-nums">{lineTotal === null ? '—' : formatVnd(lineTotal)}</strong>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Total matching status box */}
            <div className={`p-4 rounded-2xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
              totalMatches
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400'
            }`}>
              <div>
                <span className="text-muted block text-[11px]">Tổng các món:</span>
                <strong className="text-sm font-bold tabular-nums block">{formatVnd(calculatedTotal)}</strong>
              </div>
              <div>
                <span className="text-muted block text-[11px]">Tổng hóa đơn:</span>
                <strong className="text-sm font-bold tabular-nums block">{parsedTotal > 0n ? formatVnd(parsedTotal) : 'Chưa nhập'}</strong>
              </div>
              <p className="font-semibold flex items-center gap-1 sm:self-center">
                {totalMatches ? <><Check size={16} /> Hai tổng đang khớp</> : 'Cần chỉnh cho hai tổng khớp nhau'}
              </p>
            </div>

            {/* Save actions */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/40">
              <Button type="button" variant="secondary" onClick={() => inputRef.current?.click()} disabled={saving || reading}>
                <Upload size={16} />
                <span>Chọn ảnh khác</span>
              </Button>
              <Button type="submit" variant="primary" disabled={saving || reading || !totalMatches || items.length === 0}>
                <span>Xác nhận và ghi chi</span>
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Receipts History */}
      <section className="space-y-4 pt-4 border-t border-border/40">
        <div>
          <p className="text-[11px] font-bold tracking-wider uppercase text-accent">SỔ RIÊNG CỦA BẠN</p>
          <h2 className="text-lg font-bold text-text">Hóa đơn đã lưu</h2>
          <p className="text-xs text-muted">Ảnh chỉ tài khoản của bạn xem được.</p>
        </div>

        {loading && records.length === 0 ? null : records.length === 0 ? (
          <div className="text-center py-12 px-4 rounded-3xl border border-dashed border-border/80 bg-surface/50 space-y-2">
            <ReceiptText size={24} className="mx-auto text-muted" />
            <p className="text-xs text-muted">Hóa đơn bạn xác nhận sẽ xuất hiện ở đây.</p>
          </div>
        ) : (
          <>
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {records.map(record => (
                <ReceiptHistoryRow key={record.id} receipt={record} />
              ))}
            </ul>
            {hasMoreRecords && (
              <div className="text-center pt-2">
                <Button type="button" variant="secondary" onClick={() => void loadMoreRecords()} disabled={loadingMore}>
                  {loadingMore ? 'Đang tải thêm…' : 'Tải thêm hóa đơn'}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="sr-only"
        aria-label="Chọn ảnh hóa đơn"
        tabIndex={-1}
        onChange={event => { selectImage(event.target.files?.[0]); event.currentTarget.value = '' }}
      />
    </section>
  )
}

function ReceiptHistoryRow({ receipt }: { receipt: ReceiptRecord }) {
  async function loadImage() {
    if (!receipt.storage_path) throw new Error('Ảnh hóa đơn cũ đã được xóa.')
    return getPrivateImageUrl(receipt.storage_path, 300)
  }
  return (
    <li className="p-4 sm:p-5 rounded-2xl bg-surface border border-border/80 shadow-xs flex items-center justify-between gap-3">
      <div className="min-w-0 flex-1 space-y-0.5">
        <strong className="text-sm font-bold text-text block truncate">{receipt.merchant || 'Hóa đơn'}</strong>
        <p className="text-xs text-muted truncate">
          {formatDate(receipt.accounting_date)} · {receipt.original_name}
        </p>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <b className="text-sm sm:text-base font-extrabold text-rose-500 tabular-nums">
          {formatVnd(receipt.total_bigint)}
        </b>
        {receipt.storage_path && (
          <ImageViewer
            loadSrc={loadImage}
            alt={`Ảnh hóa đơn ${receipt.merchant || receipt.accounting_date}`}
            label={`Xem ảnh hóa đơn ${receipt.merchant || receipt.accounting_date}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-surface hover:bg-surface-raised text-xs font-semibold text-text shadow-xs"
          >
            <FileImage size={15} />
            <span>Xem ảnh</span>
          </ImageViewer>
        )}
      </div>
    </li>
  )
}
