import { describe, expect, it } from 'vitest'
import { accountingDay, allocatePayment, lendersFor, privatePortion, loanSummaries, type LoanRow } from './loanLedger'

function entry(id: string, fields: Partial<LoanRow> = {}): LoanRow {
  return {
    id, loan_lender_name: 'An', loan_connection_id: null, loan_counterparty_id: null,
    loan_purpose: id, amount_bigint: '100000', kind: 'borrowed_funds', note: '',
    accounting_date: '2026-12-10', loan_origin_transaction_id: null,
    affects_outstanding: true, ...fields,
  }
}

describe('Loan and bank review', () => {
  it('groups bank items using the Vietnam local day across month boundaries', () => {
    expect(accountingDay('2026-11-30T16:59:59Z')).toBe('2026-11-30')
    expect(accountingDay('2026-11-30T17:00:00Z')).toBe('2026-12-01')
  })
  it('matches the server lender boundary and keeps shared payments separate', () => {
    const groups = lendersFor(loanSummaries([
      entry('a'), entry('b'), entry('c', { loan_lender_name: 'AN' }),
      entry('d', { loan_connection_id: 'connection', loan_counterparty_id: 'other' }),
      entry('e', { loan_lender_name: null }), entry('f', { loan_lender_name: null })
    ]), false)
    expect(groups).toHaveLength(4)
    expect(groups[0]?.total).toBe(300000n)
    const privateGroup = privatePortion(groups[0]!)
    expect(privateGroup.total).toBe(200000n)
    expect(allocatePayment(privateGroup, 200000n).map(p => p.loan.id)).toEqual(['a','b'])
    expect(allocatePayment(groups.find(group => group.shared)!, 1000n)).toEqual([])
  })
  it('allocates exactly oldest-first after tracked repayments, including amounts above Number.MAX_SAFE_INTEGER', () => {
    const items = loanSummaries([
      entry('new', { amount_bigint: '9007199254740993' }),
      entry('old', { accounting_date: '2026-11-15' }),
      entry('partial', { kind: 'loan_principal_payment', loan_origin_transaction_id: 'old', amount_bigint: '30000' }),
      entry('history', { kind: 'loan_principal_payment', loan_origin_transaction_id: 'old', affects_outstanding: false }),
      entry('ignored', { affects_outstanding: false }),
      entry('closed'), entry('full', { kind: 'loan_principal_payment', loan_origin_transaction_id: 'closed' }),
    ])
    const group = lendersFor(items, true)[0]!
    expect(group.loans).toHaveLength(2)
    expect(group.total).toBe(9007199254810993n)
    expect(allocatePayment(group, 110000n).map(part => [part.loan.id, part.amount])).toEqual([['old', 70000n], ['new', 40000n]])
    expect(allocatePayment(group, group.total).at(-1)?.amount).toBe(9007199254740993n)
    expect(allocatePayment(group, group.total + 1n)).toEqual([])
    expect(allocatePayment(group, 0n)).toEqual([])
  })
})
