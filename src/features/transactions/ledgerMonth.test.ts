import { expect, test } from 'vitest'
import { flowTotals, groupDays, monthBounds, suggestions } from './ledgerMonth'

test('month boundaries use whole accounting dates including leap days and year ends', () => {
  expect(monthBounds('2024-02')).toEqual(['2024-02-01','2024-02-29'])
  expect(monthBounds('2026-12')).toEqual(['2026-12-01','2026-12-31'])
})
test('day totals count bank principal once and include only opted-in borrowing as income', () => {
  const rows = [
    {kind:'loan_principal_payment', accounting_date:'2026-12-01', amount_bigint:'9007199254740993', bankOutflow:true},
    {kind:'expense', accounting_date:'2026-12-01', amount_bigint:'400'},
    {kind:'borrowed_funds', accounting_date:'2026-12-09', amount_bigint:'100', include_in_income:false},
    {kind:'borrowed_funds', accounting_date:'2026-12-09', amount_bigint:'500', include_in_income:true},
  ]
  expect(flowTotals(rows)).toEqual({expense:9007199254741393n, income:500n, expenseCount:2, incomeCount:1})
  expect(groupDays(rows).map(day => [day.date,day.income,day.expense])).toEqual([
    ['2026-12-09',500n,0n],['2026-12-01',0n,9007199254741393n],
  ])
})
test('amount shortcuts preserve integers and never exceed database limits', () => {
  expect(suggestions('50')).toEqual([500n,5000n,50000n,500000n,5000000n])
  expect(suggestions('922337203685477580')).toEqual([9223372036854775800n])
  expect(suggestions('922337203685477581')).toEqual([])
})
