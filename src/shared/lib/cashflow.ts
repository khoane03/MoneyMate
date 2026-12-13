import { fetchAllPages, type PageResult } from './pagination'
import { supabase } from './supabase'

export type CashflowRow = {
  id: string
  kind: string
  amount_bigint: string
  accounting_date: string
  occurred_at: string
  created_at: string
  category_id: string | null
  note: string
  include_in_income: boolean
  transfer_id?: string | null
  loan_lender_name?: string | null
  loan_purpose?: string | null
  loan_origin_transaction_id?: string | null
  affects_outstanding?: boolean
  affects_wallet?: boolean
  bankOutflow?: boolean
  projectedIncome?: boolean
}

type Debit = Pick<CashflowRow, 'amount_bigint' | 'occurred_at' | 'created_at'> & {
  matched_transaction_id: string
  linked: { kind: string } | null
}

const vietnamDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })

// A locked loan is hidden by RLS, but its approved bank movement remains visible
// to the same owner. Never copy private loan metadata onto the bank entry.
export function reconcileDebits(ledger: CashflowRow[], debits: Debit[]): CashflowRow[] {
  const rows = new Map(ledger.map(row => [row.id, row]))
  for (const debit of debits) {
    const id = debit.matched_transaction_id
    const existing = rows.get(id)
    // An ordinary transaction may have been edited into a different month.
    if (!id || existing?.bankOutflow ||
        (existing && existing.kind !== 'loan_principal_payment') ||
        (debit.linked && debit.linked.kind !== 'loan_principal_payment')) continue
    rows.set(id, {
      id, kind: 'loan_principal_payment', bankOutflow: true, include_in_income: false,
      amount_bigint: debit.amount_bigint, accounting_date: vietnamDay.format(new Date(debit.occurred_at)),
      occurred_at: debit.occurred_at, created_at: debit.created_at, category_id: null,
      note: 'Trả nợ qua ngân hàng',
    })
  }
  return [...rows.values()].sort((a, b) => b.accounting_date.localeCompare(a.accounting_date)
    || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
}

type Inflow = Pick<CashflowRow, 'id' | 'accounting_date' | 'amount_bigint'>

export function projectIncome(rows: CashflowRow[], inflows: Inflow[]): CashflowRow[] {
  const ids = new Set(inflows.map(row => row.id))
  const visible = rows.filter(row => !ids.has(row.id) && !(row.kind === 'borrowed_funds' && row.include_in_income))
  return visible.concat(inflows.map(row => ({
    ...row, kind: 'borrowed_funds', category_id: null, include_in_income: true,
    created_at: row.accounting_date + 'T12:00:00+07:00', occurred_at: row.accounting_date + 'T12:00:00+07:00',
    note: 'Vay · Tính vào thu', projectedIncome: true,
  })))
}

/** Both accounting dates are inclusive, with the equivalent half-open range for instants. */
export async function fetchCashflow(first: string, last: string): Promise<PageResult<CashflowRow>> {
  const client = supabase
  if (!client) return { data: null, error: new Error('Chưa kết nối dịch vụ.') }
  try {
    const start = new Date(first + 'T00:00:00+07:00')
    const end = new Date(last + 'T00:00:00+07:00')
    if (!(start <= end)) throw new RangeError('Khoảng ngày không hợp lệ.')
    end.setUTCDate(end.getUTCDate() + 1)
    const owner = (await client.auth.getSession()).data.session?.user.id
    if (!owner) throw new Error('Cần đăng nhập để xem giao dịch.')
    const [ledger, debits, income] = await Promise.all([
      fetchAllPages<CashflowRow>((from, to) => client.from('transactions')
        .select('id,kind,amount_bigint::text,occurred_at,created_at,accounting_date,note,category_id,affects_outstanding,affects_wallet,include_in_income,loan_origin_transaction_id,loan_lender_name,loan_purpose,transfer_id')
        .eq('owner_id', owner).gte('accounting_date', first).lte('accounting_date', last)
        .order('accounting_date', { ascending: false }).order('created_at', { ascending: false })
        .order('id', { ascending: false }).range(from, to).returns<CashflowRow[]>()),
      fetchAllPages<Debit>((from, to) => client.from('inbound_bank_transactions')
        .select('matched_transaction_id,amount_bigint::text,occurred_at,created_at,linked:transactions!inbound_bank_transactions_matched_transaction_id_fkey(kind)')
        .eq('owner_id', owner).eq('status', 'approved').eq('kind', 'expense')
        .not('matched_transaction_id', 'is', null)
        .gte('occurred_at', start.toISOString()).lt('occurred_at', end.toISOString())
        .order('occurred_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to).returns<Debit[]>()),
      fetchAllPages<Inflow>((from, to) => client.from('opted_loan_income').select('id,accounting_date,amount_bigint')
        .gte('accounting_date', first).lte('accounting_date', last).order('accounting_date').order('id')
        .range(from, to).returns<Inflow[]>()),
    ])
    if (ledger.error || debits.error || income.error) return { data: null, error: ledger.error || debits.error || income.error }
    if ((await client.auth.getSession()).data.session?.user.id !== owner) throw new Error('Phiên đã thay đổi.')
    return { data: reconcileDebits(projectIncome(ledger.data ?? [], income.data ?? []), debits.data ?? []), error: null }
  } catch (error) {
    return { data: null, error }
  }
}
