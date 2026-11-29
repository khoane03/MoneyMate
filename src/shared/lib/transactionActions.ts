import { supabase } from './supabase'
import { clearUserPartition } from '../../data/local/database'

function notifyFinancialChange() {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('moneymate:financial-change'))
  }
}

export type UpdateTransactionInput = {
  id: string
  kind?: string
  amount: string
  date: string
  categoryId?: string | null
  clearCategory?: boolean
  note?: string
  loanLenderName?: string | null
  loanPurpose?: string | null
  includeInIncome?: boolean
}

/** Updates any field of a personal transaction (kind, amount, date, category, note/title, loan details). */
export async function updatePersonalTransaction(input: UpdateTransactionInput): Promise<void> {
  if (!supabase) throw new Error('Chưa kết nối dịch vụ.')

  const { error: rpcError } = await supabase.rpc('update_personal_transaction', {
    p_id: input.id,
    p_kind: input.kind ?? null,
    p_amount_bigint: input.amount,
    p_accounting_date: input.date,
    p_category_id: input.categoryId || null,
    p_clear_category: Boolean(input.clearCategory),
    p_note: input.note ?? '',
    p_loan_lender_name: input.loanLenderName ?? null,
    p_loan_purpose: input.loanPurpose ?? null,
    p_include_in_income: input.includeInIncome ?? null,
  })

  if (!rpcError) {
    notifyFinancialChange()
    return
  }

  // Fallback: direct update if RPC signature differs on older environment
  const occurredAt = new Date(`${input.date}T12:00:00+07:00`).toISOString()
  const updatePayload: Record<string, unknown> = {
    amount_bigint: input.amount,
    accounting_date: input.date,
    occurred_at: occurredAt,
    note: input.note ?? '',
    updated_at: new Date().toISOString(),
  }
  if (input.kind) updatePayload.kind = input.kind
  if (input.clearCategory) {
    updatePayload.category_id = null
  } else if (input.categoryId !== undefined) {
    updatePayload.category_id = input.categoryId || null
  }
  if (input.loanLenderName !== undefined) updatePayload.loan_lender_name = input.loanLenderName || null
  if (input.loanPurpose !== undefined) updatePayload.loan_purpose = input.loanPurpose || null
  if (input.includeInIncome !== undefined) updatePayload.include_in_income = input.includeInIncome

  const { error: directError } = await supabase
    .from('transactions')
    .update(updatePayload)
    .eq('id', input.id)

  if (directError) throw directError
  notifyFinancialChange()
}

/** Deletes a personal transaction and cleans up linked evidence/check-ins. */
export async function deletePersonalTransaction(id: string): Promise<void> {
  if (!supabase) throw new Error('Chưa kết nối dịch vụ.')

  const { error: rpcError } = await supabase.rpc('delete_personal_transaction', {
    p_id: id,
  })

  if (!rpcError) {
    notifyFinancialChange()
    return
  }

  const { error: directError } = await supabase
    .from('transactions')
    .delete()
    .eq('id', id)

  if (directError) throw directError
  notifyFinancialChange()
}

/** Resets all financial data (transactions, loans, budgets, planned expenses, receipts, check-ins) for the current user. */
export async function resetAllUserData(): Promise<void> {
  if (!supabase) throw new Error('Chưa kết nối dịch vụ.')

  const { error: rpcError } = await supabase.rpc('reset_all_user_data')
  if (rpcError) throw rpcError

  const { data } = await supabase.auth.getUser()
  if (data.user?.id) {
    await clearUserPartition(data.user.id).catch(() => undefined)
  }

  notifyFinancialChange()
}
