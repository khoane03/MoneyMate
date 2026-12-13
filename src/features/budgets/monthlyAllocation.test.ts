import { expect, it } from 'vitest'
import { monthlyAllocation } from './monthlyAllocation'

it('adds every category and Khác once, keeping repayments outside category spending', () => {
  const { combinedMonthLimit, spentTotal, spentByCategory, principal } = monthlyAllocation([
    { category_id: null, limit_bigint: '9007199254740993' },
    { category_id: 'food', limit_bigint: '30000' },
  ], [
    { kind: 'expense', amount_bigint: '10000', category_id: 'food' },
    { kind: 'expense', amount_bigint: '25000', category_id: null },
    { kind: 'loan_principal_payment', amount_bigint: '100000', category_id: null },
    { kind: 'borrowed_funds', amount_bigint: '1000000', category_id: null },
  ])
  expect(combinedMonthLimit).toBe(9007199254770993n)
  expect(spentByCategory.get('')).toBe(25000n)
  expect(spentByCategory.get('food')).toBe(10000n)
  expect(spentTotal).toBe(135000n)
  expect(principal).toBe(100000n)
})
