import { expect, it, vi } from 'vitest'
import { projectIncome, reconcileDebits, type CashflowRow } from './cashflow'

vi.mock('./supabase', () => ({ supabase: null }))
const debit = {
  matched_transaction_id: 'repayment', linked: null, amount_bigint: '249023',
  occurred_at: '2026-11-30T17:00:00Z', created_at: '2026-12-01T00:00:00Z',
}
it('counts a locked repayment once on the Vietnamese accounting date', () => {
  const rows = reconcileDebits([], [debit, debit])
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ accounting_date: '2026-12-01', amount_bigint: '249023', bankOutflow: true })
})
it('does not duplicate or expose an unlocked repayment', () => {
  const ledger: CashflowRow[] = [{ ...reconcileDebits([], [debit])[0]!, bankOutflow: false, loan_lender_name: 'Private' }]
  expect(reconcileDebits(ledger, [{ ...debit, linked: { kind: 'loan_principal_payment' } }])).toEqual(reconcileDebits([], [debit]))
})
it('skips expenses moved to another month and preserves bigint precision', () => {
  expect(reconcileDebits([], [{ ...debit, linked: { kind: 'expense' } }])).toEqual([])
  expect(reconcileDebits([], [{ ...debit, amount_bigint: '9007199254740993' }])[0]?.amount_bigint).toBe('9007199254740993')
})

it('includes the opted-in 1M loan once with or without a detail grant', () => {
  const projection = [{ id: 'new', accounting_date: '2026-12-13', amount_bigint: '1000000' }]
  const locked = projectIncome([], projection)
  expect(locked).toHaveLength(1)
  expect(locked[0]).toMatchObject({ amount_bigint: '1000000', include_in_income: true })
  expect(projectIncome(locked.map(row => ({ ...row, loan_lender_name: 'Private' })), projection)).toEqual(locked)
  expect(projectIncome(locked, [])).toEqual([])
})
