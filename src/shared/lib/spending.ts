export type SpendingMovement = { kind: string; amount_bigint: string; include_in_income?: boolean | null }

export function isIncomeKind(kind: string, includeInIncome?: boolean | null): boolean {
  return kind === 'income' || (kind === 'borrowed_funds' && Boolean(includeInIncome))
}

export function isSpendingKind(kind: string): boolean {
  return kind === 'expense' || kind === 'loan_principal_payment'
}

export function calculateSpendingTotal(movements: SpendingMovement[]): bigint {
  return movements.reduce((sum, movement) => isSpendingKind(movement.kind)
    ? sum + BigInt(movement.amount_bigint) : sum, 0n)
}
