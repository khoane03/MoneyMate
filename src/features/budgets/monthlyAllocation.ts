import { calculateSpendingTotal } from '../../shared/lib/spending'

type Envelope = { category_id: string | null; limit_bigint: string }
type Movement = { category_id: string | null; kind: string; amount_bigint: string }

export function monthlyAllocation(budgets: Envelope[], transactions: Movement[]) {
  const spentByCategory = new Map<string, bigint>()
  let principal = 0n
  for (const row of transactions) {
    if (row.kind === 'loan_principal_payment') principal += BigInt(row.amount_bigint)
    if (row.kind !== 'expense') continue
    const key = row.category_id ?? ''
    spentByCategory.set(key, (spentByCategory.get(key) ?? 0n) + BigInt(row.amount_bigint))
  }
  return {
    spentByCategory, principal, spentTotal: calculateSpendingTotal(transactions),
    combinedMonthLimit: budgets.reduce((sum, row) => sum + BigInt(row.limit_bigint), 0n),
  }
}
