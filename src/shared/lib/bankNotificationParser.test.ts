import { describe, expect, it } from 'vitest'
import { parseBankNotification, computeMessageHash, isPromotionalMessage } from './bankNotificationParser'

describe('bankNotificationParser', () => {
  it('parses Vietcombank expense notification correctly', () => {
    const raw = 'SD TK 0011009876543 -500,000 VND luc 29-11-2026 14:20:05. So du 12,345,678 VND. Ref MBVCB.123456789. ND: chuyen tien an trua'
    const result = parseBankNotification(raw)
    expect(result).not.toBeNull()
    expect(result?.bankCode).toBe('VCB')
    expect(result?.amountBigint).toBe('500000')
    expect(result?.kind).toBe('expense')
    expect(result?.accountNumberHint).toBe('6543')
    expect(result?.description).toBe('chuyen tien an trua')
  })

  it('parses Vietcombank income notification correctly', () => {
    const raw = 'SD TK 0011009876543 +1,200,000 VND luc 29-11-2026 09:15:00. So du 13,545,678 VND. Ref FT261234567. ND: NGUYEN VAN A chuyen tien'
    const result = parseBankNotification(raw)
    expect(result).not.toBeNull()
    expect(result?.bankCode).toBe('VCB')
    expect(result?.amountBigint).toBe('1200000')
    expect(result?.kind).toBe('income')
    expect(result?.description).toBe('NGUYEN VAN A chuyen tien')
  })

  it('parses Techcombank notification correctly', () => {
    const raw = 'TK 190388889999 tai Techcombank bien dong -250,000VND vao 15:30 29/11/2026. So du 5,432,100VND. ND: Thanh toan Shopee'
    const result = parseBankNotification(raw)
    expect(result).not.toBeNull()
    expect(result?.bankCode).toBe('TCB')
    expect(result?.amountBigint).toBe('250000')
    expect(result?.kind).toBe('expense')
    expect(result?.accountNumberHint).toBe('9999')
    expect(result?.description).toBe('Thanh toan Shopee')
  })

  it('parses MBBank notification correctly', () => {
    const raw = 'TK 0987654321 | GD: -120,000VND | 29/11/26 11:20 | SD: 4,500,000VND | ND: Highlands Coffee'
    const result = parseBankNotification(raw)
    expect(result).not.toBeNull()
    expect(result?.bankCode).toBe('MBB')
    expect(result?.amountBigint).toBe('120000')
    expect(result?.kind).toBe('expense')
    expect(result?.accountNumberHint).toBe('4321')
    expect(result?.description).toBe('Highlands Coffee')
  })

  it('parses MoMo transaction correctly', () => {
    const raw = 'MoMo: Thanh toan thanh cong 65.000d cho Cua hang tien loi GS25 vao 12:00 29/11/2026.'
    const result = parseBankNotification(raw)
    expect(result).not.toBeNull()
    expect(result?.bankCode).toBe('MOMO')
    expect(result?.amountBigint).toBe('65000')
    expect(result?.kind).toBe('expense')
    expect(result?.description).toContain('GS25')
  })

  it('correctly filters out advertisement and loan spam messages', () => {
    const spam1 = 'Vietcombank: Uu dai vay tieu dung lai suat chi tu 6.5%/nam, han muc len den 500 trieu dong. Chi tiet lien he 1900545413.'
    const spam2 = 'VPBank: Chuc mung sinh nhat Quy khach! Tang ma giam gia 100.000 VND khi mua sam tai Shopee.'
    const spam3 = 'MBBank: Quy khach duoc phe duyet goi vay 50,000,000 VND tren App MBBank. Vui long truy cap app de giai ngan.'
    const spam4 = 'Mo the tin dung Techcombank nhan ngay voucher 500k va hoan tien 10% moi giao dich.'

    expect(isPromotionalMessage(spam1)).toBe(true)
    expect(isPromotionalMessage(spam2)).toBe(true)
    expect(isPromotionalMessage(spam3)).toBe(true)
    expect(isPromotionalMessage(spam4)).toBe(true)

    // parseBankNotification must return null for spam
    expect(parseBankNotification(spam1)).toBeNull()
    expect(parseBankNotification(spam2)).toBeNull()
    expect(parseBankNotification(spam3)).toBeNull()
    expect(parseBankNotification(spam4)).toBeNull()
  })

  it('does not falsely filter legitimate transactions mentioning insurance or loan payments', () => {
    // If a legitimate transaction has actual balance update and account signature
    const realTransfer = 'SD TK 0011009876543 -2,000,000 VND luc 29-11-2026 10:00:00. So du 10,345,678 VND. Ref FT26. ND: Dong bao hiem nhan tho thang 11'
    const result = parseBankNotification(realTransfer)
    expect(result).not.toBeNull()
    expect(result?.amountBigint).toBe('2000000')
    expect(result?.kind).toBe('expense')
    expect(result?.description).toBe('Dong bao hiem nhan tho thang 11')
  })

  it('computes sha256 message hash', async () => {
    const hash1 = await computeMessageHash('test raw message 123')
    const hash2 = await computeMessageHash('test raw message 123')
    const hash3 = await computeMessageHash('different message')
    expect(hash1).toHaveLength(64)
    expect(hash1).toBe(hash2)
    expect(hash1).not.toBe(hash3)
  })
})
