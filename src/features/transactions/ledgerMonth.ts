import { isIncomeKind, isSpendingKind, type SpendingMovement } from '../../shared/lib/spending'
import { parseVnd } from '../../shared/lib/money'

export const currentMonth = () => new Intl.DateTimeFormat('en-CA', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Ho_Chi_Minh',
}).format(new Date()).slice(0, 7)

export function monthBounds(month: string) {
  const next = new Date(month + '-01T00:00:00Z')
  next.setUTCMonth(next.getUTCMonth() + 1)
  next.setUTCDate(0)
  return [month + '-01', next.toISOString().slice(0, 10)] as const
}

export function flowTotals(rows: SpendingMovement[]) {
  let income = 0n, expense = 0n, incomeCount = 0, expenseCount = 0
  for (const row of rows) {
    if (isIncomeKind(row.kind, row.include_in_income)) {
      income += BigInt(row.amount_bigint)
      incomeCount++
    } else if (isSpendingKind(row.kind)) {
      expense += BigInt(row.amount_bigint)
      expenseCount++
    }
  }
  return { income, expense, incomeCount, expenseCount }
}

export function groupDays<T extends SpendingMovement & { accounting_date: string }>(rows: T[]) {
  const days = new Map<string, T[]>()
  for (const row of rows) {
    const group = days.get(row.accounting_date)
    if (group) group.push(row)
    else days.set(row.accounting_date, [row])
  }
  return [...days].sort(([a], [b]) => b.localeCompare(a))
    .map(([date, items]) => ({ date, items, ...flowTotals(items) }))
}

export function suggestions(value: string): bigint[] {
  if (!value) return [50_000n, 100_000n, 200_000n, 500_000n, 1_000_000n]
  if (value === '0') return []
  const results: bigint[] = []
  for (let zeros = 1; zeros <= 5; zeros++) {
    try { results.push(parseVnd(value + '0'.repeat(zeros))) } catch { break }
  }
  return results
}
