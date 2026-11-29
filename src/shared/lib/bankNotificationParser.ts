export type ParsedBankTransaction = {
  bankCode: string | null
  accountNumberHint: string | null
  amountBigint: string // integer VND as decimal string
  kind: 'income' | 'expense'
  description: string
  occurredAt: string // ISO string
  rawHash: string
}

function normalizeVndText(value: string): string {
  const digitsOnly = value.replace(/[^0-9]/g, '')
  if (!digitsOnly) return '0'
  return BigInt(digitsOnly).toString()
}

/**
 * Computes a SHA-256 hex string for deduplicating raw bank messages.
 */
export async function computeMessageHash(raw: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(raw.trim())
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', data)
    const hashArray = Array.from(new Uint8Array(hashBuffer))
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('')
  }
  let hash = 0
  for (let i = 0; i < raw.length; i++) {
    const char = raw.charCodeAt(i)
    hash = ((hash << 5) - hash) + char
    hash |= 0
  }
  return Math.abs(hash).toString(16).padStart(64, '0')
}

const PROMOTIONAL_PATTERNS = [
  /\b(?:vay\s+(?:tieu\s+dung|tin\s+chap|nhanh|von|tra\s+gop)|goi\s+vay|giai\s+ngan\s+nhanh)\b/i,
  /\b(?:lai\s+suat\s+(?:chi\s+tu|uu\s+dai)|lai\s+suat\s+[0-9]+(?:\.[0-9]+)?%)/i,
  /\b(?:mo\s+the\s+tin\s+dung|dang\s+ky\s+the|han\s+muc\s+the|phat\s+hanh\s+the)\b/i,
  /\b(?:tang\s+voucher|ma\s+giam\s+gia|tang\s+ngay\s+[0-9]+k\b|trung\s+thuong|quay\s+so)\b/i,
  /\b(?:khao\s+sat\s+y\s+kien|chuc\s+mung\s+sinh\s+nhat)\b/i,
  /\b(?:tra\s+gop\s+0%|bao\s+hiem\s+nhan\s+tho)\b/i,
]

/**
 * Checks if a message is promotional or advertisement spam rather than a balance change.
 */
export function isPromotionalMessage(text: string): boolean {
  const hasPromoKeywords = PROMOTIONAL_PATTERNS.some(pattern => pattern.test(text))
  if (!hasPromoKeywords) return false

  // If it also contains typical genuine balance-change signatures, don't flag as spam
  const hasBalanceSignature = /\b(?:SD\s+TK|So\s+du\s+[0-9]|SD:\s*[0-9]|So\s+du\s+TK)\b/i.test(text)
  const hasTransferDirection = /[+-]\s*[0-9]{1,3}(?:[.,][0-9]{3})+/.test(text)

  return !(hasBalanceSignature && hasTransferDirection)
}

/**
 * Parses raw SMS / notification text from Vietnamese banks.
 */
export function parseBankNotification(rawText: string, fallbackDate?: Date): Omit<ParsedBankTransaction, 'rawHash'> | null {
  if (!rawText || !rawText.trim()) return null
  const text = rawText.trim()
  const now = fallbackDate ?? new Date()

  // 0. Filter out promotional / spam messages
  if (isPromotionalMessage(text)) {
    return null
  }

  let bankCode: string | null = null
  let accountNumberHint: string | null = null
  let amountBigint: string | null = null
  let kind: 'income' | 'expense' = 'expense'
  let description = ''
  let occurredAt = now.toISOString()

  // 1. Detect Bank Code
  const upper = text.toUpperCase()
  if (upper.includes('VIETCOMBANK') || upper.includes('VCB') || upper.includes('MBVCB') || upper.startsWith('SD TK')) {
    bankCode = 'VCB'
  } else if (upper.includes('TECHCOMBANK') || upper.includes('TCB')) {
    bankCode = 'TCB'
  } else if (upper.includes('MBBANK') || upper.includes('MB BANK') || upper.startsWith('MB:') || text.includes('| GD:') || text.includes('| SD:')) {
    bankCode = 'MBB'
  } else if (upper.includes('ACB')) {
    bankCode = 'ACB'
  } else if (upper.includes('TPBANK') || upper.includes('TPB')) {
    bankCode = 'TPB'
  } else if (upper.includes('VPBANK') || upper.includes('VPB')) {
    bankCode = 'VPB'
  } else if (upper.includes('BIDV')) {
    bankCode = 'BIDV'
  } else if (upper.includes('VIETINBANK') || upper.includes('CTG')) {
    bankCode = 'CTG'
  } else if (upper.includes('MOMO')) {
    bankCode = 'MOMO'
  } else if (upper.includes('ZALOPAY')) {
    bankCode = 'ZALOPAY'
  }

  // 2. Extract Account Number Hint (e.g. "TK 001100...", "TK ...9876", "TK: 1903...")
  const accountMatch = text.match(/(?:TK|Tai khoan|so TK|tai TK)[\s:]*([0-9a-zA-Z*.]+)/i)
  if (accountMatch && accountMatch[1]) {
    const rawAcc = accountMatch[1].replace(/[^0-9]/g, '')
    accountNumberHint = rawAcc.length >= 4 ? rawAcc.slice(-4) : rawAcc || null
  }

  // 3. Extract Amount & Direction (kind: income / expense)
  // Check signed amount first (e.g. "-500,000 VND" or "+1,200,000 VND")
  const signedAmountMatch = text.match(/([+-])\s*([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{4,})\s*(?:VND|vnd|VNĐ|vnđ|d|đ)?/i)
  const unsignedAmountMatch = text.match(/(?:GD|bien dong|so tien|thanh toan|nhan duoc|chuyen)[\s:]*([+-]?)\s*([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{4,})\s*(?:VND|vnd|VNĐ|vnđ|d|đ)?/i)

  if (signedAmountMatch && signedAmountMatch[2]) {
    const sign = signedAmountMatch[1]
    amountBigint = normalizeVndText(signedAmountMatch[2])
    kind = sign === '+' ? 'income' : 'expense'
  } else if (unsignedAmountMatch && unsignedAmountMatch[2]) {
    const sign = unsignedAmountMatch[1]
    amountBigint = normalizeVndText(unsignedAmountMatch[2])
    if (sign === '+') kind = 'income'
    else if (sign === '-') kind = 'expense'
    else if (/(?:nhan duoc|tang|nap tien|hoan tien)\b/i.test(text)) kind = 'income'
    else kind = 'expense'
  } else {
    // Fallback: search any number followed by VND/d
    const genericAmount = text.match(/([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{4,})\s*(?:VND|vnd|VNĐ|vnđ|d|đ)\b/i)
    if (genericAmount && genericAmount[1]) {
      amountBigint = normalizeVndText(genericAmount[1])
      if (/(?:nhan duoc|tang|nap tien|hoan tien)\b/i.test(text)) kind = 'income'
      else kind = 'expense'
    }
  }

  if (!amountBigint || BigInt(amountBigint) <= 0n) return null

  // 4. Extract Description / Content
  // Look for ND / Noi dung / Ghi chu
  const ndMatch = text.match(/\b(?:ND|Noi dung|Ghi chu|Loi nhan)[\s:]+(.+?)(?:\.\s*Ref|\.\s*So du|\.\s*Ma GD|\||$)/i)
  if (ndMatch && ndMatch[1]?.trim()) {
    description = ndMatch[1].trim()
  } else {
    // Check if MoMo / ZaloPay style: "cho Cua hang GS25"
    const merchantMatch = text.match(/(?:cho|tu|tai)\s+([^.]+?)(?:\s+vao|\s+luc|\.|$)/i)
    if (merchantMatch && merchantMatch[1]?.trim()) {
      description = (kind === 'income' ? 'Nhận từ: ' : 'Thanh toán: ') + merchantMatch[1].trim()
    } else {
      description = `Biến động số dư ${bankCode ?? 'Ngân hàng'}`
    }
  }

  // 5. Extract Occurred Date/Time if present
  const dateTimeMatch = text.match(/([0-9]{1,2})[/-]([0-9]{1,2})[/-]([0-9]{2,4})[\s,]+([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?/)
    || text.match(/([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?[\s,]+([0-9]{1,2})[/-]([0-9]{1,2})[/-]([0-9]{2,4})/)

  if (dateTimeMatch) {
    try {
      const p1 = Number(dateTimeMatch[1])
      const p2 = Number(dateTimeMatch[2])
      const p3 = Number(dateTimeMatch[3])
      const p4 = Number(dateTimeMatch[4])
      const p5 = Number(dateTimeMatch[5])
      const p6 = dateTimeMatch[6] ? Number(dateTimeMatch[6]) : 0

      let d: Date | null = null
      if (dateTimeMatch[0].includes(':') && p1 <= 31 && p2 <= 12) {
        let yr = p3
        if (yr < 100) yr += 2000
        d = new Date(yr, p2 - 1, p1, p4, p5, p6)
      }
      if (d && !isNaN(d.getTime())) {
        occurredAt = d.toISOString()
      }
    } catch {
      // fallback to current time
    }
  }

  return {
    bankCode,
    accountNumberHint,
    amountBigint,
    kind,
    description: description.slice(0, 240),
    occurredAt
  }
}
