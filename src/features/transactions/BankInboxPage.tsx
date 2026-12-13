import { useEffect, useState } from 'react'
import { RefreshCw, WalletCards } from 'lucide-react'
import { fetchAllPages } from '../../shared/lib/pagination'
import { supabase } from '../../shared/lib/supabase'
import { IconButton } from '../../shared/ui/Controls'
import { BankInbox, type InboundBankTransaction } from './BankInbox'

type Category = { id: string; name: string; kind: 'income' | 'expense' }

export default function BankInboxPage() {
  const [revision, setRevision] = useState(0)
  const [data, setData] = useState<{ items: InboundBankTransaction[]; categories: Category[] }>()
  const [error, setError] = useState(false)
  const refresh = () => { setData(undefined); setError(false); setRevision(value => value + 1) }
  useEffect(() => {
    let active = true
    async function load() {
      const client = supabase
      if (!client) throw new Error()
      const [pending, categories] = await Promise.all([
        fetchAllPages<InboundBankTransaction>((from, to) => client.from('inbound_bank_transactions')
          .select('id,bank_code,account_number_hint,raw_message,amount_bigint::text,kind,description,occurred_at,status,suggested_wallet_id,suggested_category_id,matched_transaction_id,created_at')
          .eq('status', 'pending').order('occurred_at', { ascending: false }).order('id').range(from, to)),
        fetchAllPages<Category>((from, to) => client.from('categories').select('id,name,kind')
          .order('kind').order('name').order('id').range(from, to)),
      ])
      if (pending.error || categories.error) throw new Error()
      if (active) setData({ items: pending.data ?? [], categories: categories.data ?? [] })
    }
    void load().catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [revision])
  return <div className="mx-auto max-w-3xl space-y-5">
    <header className="flex items-center gap-3">
      <WalletCards className="shrink-0 text-accent" aria-hidden />
      <h1 className="flex-1 text-xl font-bold">Biến động ngân hàng</h1>
      <IconButton label="Tải lại biến động" onClick={refresh}><RefreshCw size={18} /></IconButton>
    </header>
    {error ? <p role="alert">Không tải được biến động. Kiểm tra kết nối rồi bấm tải lại.</p>
      : !data ? <p role="status">Đang tải biến động…</p>
      : data.items.length ? <BankInbox heading="Chờ duyệt" {...data} onRefresh={refresh} />
      : <p className="mm-group p-6 text-center text-muted" role="status">Không có biến động chờ duyệt.</p>}
  </div>
}
