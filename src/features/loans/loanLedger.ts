export type LoanRow = {
  id: string
  kind: string
  amount_bigint: string
  accounting_date: string
  note: string
  affects_outstanding: boolean
  loan_lender_name: string | null
  loan_purpose: string | null
  loan_origin_transaction_id: string | null
  loan_connection_id: string | null
  loan_counterparty_id: string | null
  updated_at?: string
  include_in_income?: boolean
}

export const loanColumns = 'id,kind,amount_bigint::text,accounting_date,note,affects_outstanding,loan_lender_name,loan_purpose,loan_origin_transaction_id,loan_connection_id,loan_counterparty_id,updated_at,include_in_income'

export function loanSummaries(rows: LoanRow[]) {
  const payments = new Map<string, LoanRow[]>()
  for (const row of rows) {
    const origin = row.loan_origin_transaction_id
    if (row.kind !== 'loan_principal_payment' || !origin) continue
    const history = payments.get(origin) ?? []
    history.push(row)
    payments.set(origin, history)
  }
  return rows.filter(row => row.kind === 'borrowed_funds').map(loan => {
    const repayments = (payments.get(loan.id) ?? []).sort((a,b) => b.accounting_date.localeCompare(a.accounting_date))
    const paid = repayments.reduce((sum, row) => row.affects_outstanding ? sum + BigInt(row.amount_bigint) : sum, 0n)
    const balance = BigInt(loan.amount_bigint) - paid
    const remaining = !loan.affects_outstanding ? null : balance > 0n ? balance : 0n
    return { loan, repayments, paid, remaining }
  })
}

export type Summary = ReturnType<typeof loanSummaries>[number]
export type Lender = { key: string; name: string; shared: boolean; total: bigint; loans: Summary[] }

export function lendersFor(loans: Summary[], activeOnly: boolean) {
  const groups = new Map<string, Lender>()
  for (const item of loans) {
    if (activeOnly && !item.remaining) continue
    const loan = item.loan
    const shared = Boolean(loan.loan_connection_id || loan.loan_counterparty_id)
    // Group by exact display name only. Each child retains its own sharing rights.
    const key = JSON.stringify([loan.loan_lender_name || null, loan.loan_lender_name ? null : loan.id])
    const group: Lender = groups.get(key) ?? { key, name: loan.loan_lender_name || 'Chưa ghi rõ', shared, total: 0n, loans: [] }
    group.shared ||= shared
    group.loans.push(item)
    group.total += item.remaining ?? 0n
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    group.loans.sort((a,b) => a.loan.accounting_date.localeCompare(b.loan.accounting_date) || a.loan.id.localeCompare(b.loan.id))
  }
  return [...groups.values()].sort((a,b) => a.total === b.total ? a.name.localeCompare(b.name, 'vi') : a.total > b.total ? -1 : 1)
}

export function privatePortion(group: Lender): Lender {
  const loans = group.loans.filter(({ loan, remaining }) => remaining && !loan.loan_connection_id && !loan.loan_counterparty_id)
  return { ...group, shared: false, loans, total: loans.reduce((sum, item) => sum + (item.remaining ?? 0n), 0n) }
}

export function allocatePayment(group: Lender, amount: bigint) {
  const parts: { loan: LoanRow; amount: bigint }[] = []
  if (amount <= 0n || amount > group.total || group.shared) return parts
  let left = amount
  for (const { loan, remaining } of group.loans) {
    if (!remaining || !left) continue
    const part = left < remaining ? left : remaining
    parts.push({ loan, amount: part })
    left -= part
  }
  return left ? [] : parts
}

const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
export const accountingDay = (instant: string | Date) => date.format(new Date(instant))
