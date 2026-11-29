import { useCallback, useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, FolderOpen, LoaderCircle, Plus, Trash2 } from 'lucide-react'
import { z } from 'zod'
import { supabase } from '../../shared/lib/supabase'
import { fetchAllPages } from '../../shared/lib/pagination'
import { LoadingModal } from '../../shared/ui/LoadingModal'
import { useConfirm } from '../../shared/ui/useConfirm'
import { Button, Dropdown, IconButton, Input } from '../../shared/ui/Controls'

type Category = { id: string; owner_id: string | null; name: string; kind: 'income' | 'expense' }
const categorySchema = z.object({ name: z.string().trim().min(1).max(80), kind: z.enum(['income', 'expense']) })

export function CategoriesPage() {
  const confirm = useConfirm()
  const [userId, setUserId] = useState('')
  const [categories, setCategories] = useState<Category[]>([])
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'income' | 'expense'>('expense')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return }
    const client = supabase
    setLoading(true); setError('')
    const [{ data: user, error: authError }, result] = await Promise.all([
      client.auth.getUser(),
      fetchAllPages((from, to) => client.from('categories').select('id,owner_id,name,kind')
        .order('kind').order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to), 50)
    ])
    if (authError || result.error) setError('Không tải được danh mục. Hãy kiểm tra kết nối rồi thử lại.')
    else { setUserId(user.user?.id ?? ''); setCategories((result.data ?? []) as Category[]) }
    setLoading(false)
  }, [])
  useEffect(() => { void refresh() }, [refresh])

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setMessage('')
    const parsed = categorySchema.safeParse({ name, kind })
    if (!parsed.success) { setError('Tên danh mục cần từ 1 đến 80 ký tự.'); return }
    if (!userId || !supabase) { setError('Bạn cần đăng nhập để tạo danh mục.'); return }
    setBusy(true)
    const { error: saveError } = await supabase.from('categories').insert({ owner_id: userId, name: parsed.data.name, kind: parsed.data.kind })
    if (saveError) setError(saveError.code === '23505' ? 'Danh mục cùng tên đã tồn tại trong nhóm này.' : 'Không thể tạo danh mục. Kiểm tra quyền truy cập rồi thử lại.')
    else { setName(''); setMessage('Đã thêm danh mục.'); await refresh() }
    setBusy(false)
  }

  async function remove(category: Category) {
    if (!supabase || category.owner_id !== userId) return
    const accepted = await confirm({ title: 'Xóa danh mục?', description: `Danh mục “${category.name}” sẽ bị xóa. Giao dịch cũ được giữ nguyên; nếu có tham chiếu đang hoạt động, máy chủ sẽ từ chối thao tác.`, confirmLabel: 'Xóa danh mục', tone: 'danger' })
    if (!accepted) return
    setError(''); setMessage('')
    const { error: deleteError } = await supabase.from('categories').delete().eq('id', category.id).eq('owner_id', userId)
    if (deleteError) setError('Danh mục đang được giao dịch hoặc ngân sách sử dụng, nên chưa thể xóa.')
    else { setMessage('Đã xóa danh mục.'); await refresh() }
  }

  const expenseCategories = categories.filter(category => category.kind === 'expense')
  const incomeCategories = categories.filter(category => category.kind === 'income')

  return (
    <section className="space-y-6 max-w-5xl mx-auto pb-12" aria-labelledby="categories-title">
      <LoadingModal message="Đang tải danh mục thu chi…" show={loading} />

      {/* Header */}
      <header className="pb-2 border-b border-border/40">
        <p className="text-[11px] font-bold tracking-widest uppercase text-accent">CÁCH PHÂN LOẠI DÒNG TIỀN</p>
        <h1 id="categories-title" className="text-2xl sm:text-3xl font-extrabold text-text tracking-tight mt-0.5">
          Danh mục
        </h1>
        <p className="text-sm text-muted mt-1">
          Danh mục cá nhân của bạn chỉ hiển thị với tài khoản này.
        </p>
      </header>

      {/* Alerts */}
      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="alert">
          <span>{error}</span>
          <Button variant="secondary" onClick={() => void refresh()}>Thử lại</Button>
        </div>
      )}
      {message && (
        <p className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 text-sm font-medium" role="status">
          {message}
        </p>
      )}

      {/* Add Form */}
      <form onSubmit={create} className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-4">
        <div>
          <span className="text-[11px] font-bold tracking-wider uppercase text-accent">THÊM MỚI</span>
          <h2 className="text-lg font-bold text-text mt-0.5">Thêm danh mục</h2>
          <p className="text-xs text-muted mt-0.5">Tạo nhóm phù hợp với cách bạn theo dõi thu nhập và chi tiêu.</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div className="space-y-1.5">
            <label htmlFor="category-kind" className="text-xs font-semibold text-text/80">
              Loại
            </label>
            <Dropdown id="category-kind" value={kind} onChange={event => setKind(event.target.value as typeof kind)}>
              <option value="expense">Chi tiêu</option>
              <option value="income">Thu nhập</option>
            </Dropdown>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor="category-name" className="text-xs font-semibold text-text/80">
              Tên danh mục
            </label>
            <div className="flex gap-2">
              <Input
                id="category-name"
                value={name}
                onChange={event => setName(event.target.value)}
                maxLength={80}
                required
                autoComplete="off"
                placeholder="Ví dụ: Ăn uống, Tiền nhà, Lương..."
              />
              <Button type="submit" variant="primary" disabled={busy} className="shrink-0">
                {busy ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}
                <span className="hidden sm:inline">Thêm danh mục</span>
              </Button>
            </div>
          </div>
        </div>
      </form>

      {/* Groups Grid */}
      {loading ? null : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <CategoryGroup title="Chi tiêu" kind="expense" rows={expenseCategories} userId={userId} onRemove={remove} />
          <CategoryGroup title="Thu nhập" kind="income" rows={incomeCategories} userId={userId} onRemove={remove} />
        </div>
      )}
    </section>
  )
}

function CategoryGroup({
  title,
  kind,
  rows,
  userId,
  onRemove
}: {
  title: string
  kind: 'income' | 'expense'
  rows: Category[]
  userId: string
  onRemove: (category: Category) => void
}) {
  const isIncome = kind === 'income'
  const Icon = isIncome ? ArrowDownLeft : ArrowUpRight

  return (
    <section className="p-5 sm:p-6 rounded-2xl bg-surface border border-border/80 shadow-xs space-y-4">
      <header className="flex items-center gap-3 pb-3 border-b border-border/40">
        <span
          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
            isIncome ? 'bg-emerald-500/10 text-emerald-500' : 'bg-rose-500/10 text-rose-500'
          }`}
        >
          <Icon size={18} />
        </span>
        <div>
          <h2 className="text-base font-bold text-text">{title}</h2>
          <small className="text-xs text-muted">{rows.length} danh mục</small>
        </div>
      </header>

      {rows.length === 0 ? (
        <div className="text-center py-8 px-4 rounded-xl border border-dashed border-border/80 bg-surface/50 space-y-2">
          <FolderOpen size={22} className="mx-auto text-muted/60" />
          <p className="text-xs font-semibold text-text">Chưa có danh mục {isIncome ? 'thu nhập' : 'chi tiêu'}</p>
          <p className="text-[11px] text-muted">
            {isIncome
              ? 'Chọn “Thu nhập” ở biểu mẫu phía trên để thêm danh mục đầu tiên.'
              : 'Chọn “Chi tiêu” ở biểu mẫu phía trên để thêm danh mục đầu tiên.'}
          </p>
        </div>
      ) : (
        <ul className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
          {rows.map(category => (
            <li
              key={category.id}
              className="flex items-center justify-between gap-3 p-3 rounded-xl bg-surface-raised border border-border/60 hover:border-accent/40 transition-colors"
            >
              <span className="text-sm font-medium text-text truncate">{category.name}</span>
              {category.owner_id === null ? (
                <span className="text-[11px] px-2 py-0.5 rounded-md bg-muted/15 text-muted font-medium shrink-0">
                  Mặc định
                </span>
              ) : (
                <IconButton
                  type="button"
                  onClick={() => onRemove(category)}
                  label={`Xóa danh mục ${category.name}`}
                  disabled={category.owner_id !== userId}
                  className="text-rose-500 hover:bg-rose-500/10 shrink-0"
                >
                  <Trash2 size={16} />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
