import { expect, test } from '@playwright/test'

const user = { id: '11000000-0000-4000-8000-000000000001', email: 'fixture@example.test', user_metadata: {} }
test.beforeEach(async ({ page }) => {
  await page.addInitScript(user => {
    localStorage.setItem('sb-fixture-auth-token', JSON.stringify({
      user, access_token: 'fixture', refresh_token: 'fixture', expires_at: Date.now() / 1000 + 3600,
    }))
  }, user)
  await page.routeWebSocket('wss://fixture.supabase.co/**', () => {})
  await page.route('https://fixture.supabase.co/**', route => {
    const url = new URL(route.request().url())
    const path = url.pathname.split('/').pop()
    const row = { id: 'test', accounting_date: '2026-12-02', amount_bigint: '249023', occurred_at: '2026-12-02T00:00:00Z', created_at: '2026-12-02T00:00:00Z' }
    let json: unknown = []
    if (path === 'user') json = user
    if (path === 'loan_security_status') json = { enabled: false, pinConfigured: false, passkeyCount: 0, pinLocked: false }
    if (path === 'inbound_bank_transactions' && url.searchParams.get('status') === 'eq.pending')
      json = [{ ...row, kind: 'expense', description: 'Chuyển tiền', raw_message: '', bank_code: 'TEST', status: 'pending' }]
    if (path === 'transactions' && !url.searchParams.has('accounting_date'))
      json = [{ ...row, kind: 'borrowed_funds', loan_lender_name: 'An', loan_purpose: 'Học phí', affects_outstanding: true, note: '' }]
    return route.fulfill({ json })
  })
})
test('shortcuts and pending bank selection on narrow dark screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/more')
  const shortcuts = page.getByRole('navigation', { name: 'Lối tắt' })
  await expect(shortcuts.getByText('Ghi nhanh')).toBeVisible()
  await expect(shortcuts).toHaveCSS('border-radius', '18px')
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await shortcuts.getByText('Biến động ngân hàng').click()
  const box = page.getByRole('checkbox').last()
  await box.check()
  await expect(box).toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
test('switches month and returns to current activity', async ({ page }) => {
  await page.goto('/transactions')
  const month = page.getByLabel('Chọn tháng', { exact: true })
  const current = await month.inputValue()
  await page.getByLabel('Tháng trước').click()
  await expect(month).not.toHaveValue(current)
  await page.getByRole('button', { name: 'Tháng này' }).click()
  await expect(month).toHaveValue(current)
})
test('reuses an existing lender or enters a new name', async ({ page }) => {
  await page.goto('/loans')
  await page.getByRole('link', { name: 'Ghi khoản vay' }).first().click()
  const select = page.getByLabel('Chọn người cho vay đã có')
  await select.selectOption('An')
  const field = page.getByPlaceholder('Nhập tên', { exact: true })
  await expect(field).toHaveValue('An')
  await select.selectOption('')
  await field.fill('Bình')
  await expect(field).toHaveValue('Bình')
})
test('keeps dashboard shortcuts together at mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/')
  const shortcuts = page.getByLabel('Thao tác nhanh')
  await expect(shortcuts).toHaveCSS('border-radius', '18px')
  await expect(shortcuts.getByRole('link').first()).toHaveCSS('border-radius', '0px')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
