import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4'
import { logEdgeApiCall } from '../_shared/apiLogger.ts'

function normalizeVndText(value: string): string {
  const digitsOnly = value.replace(/[^0-9]/g, '')
  if (!digitsOnly) return '0'
  return BigInt(digitsOnly).toString()
}

async function computeMessageHash(raw: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(raw.trim())
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('')
}

const PROMOTIONAL_PATTERNS = [
  /\b(?:vay\s+(?:tieu\s+dung|tin\s+chap|nhanh|von|tra\s+gop)|goi\s+vay|giai\s+ngan\s+nhanh)\b/i,
  /\b(?:lai\s+suat\s+(?:chi\s+tu|uu\s+dai)|lai\s+suat\s+[0-9]+(?:\.[0-9]+)?%)/i,
  /\b(?:mo\s+the\s+tin\s+dung|dang\s+ky\s+the|han\s+muc\s+the|phat\s+hanh\s+the)\b/i,
  /\b(?:tang\s+voucher|ma\s+giam\s+gia|tang\s+ngay\s+[0-9]+k\b|trung\s+thuong|quay\s+so)\b/i,
  /\b(?:khao\s+sat\s+y\s+kien|chuc\s+mung\s+sinh\s+nhat)\b/i,
  /\b(?:tra\s+gop\s+0%|bao\s+hiem\s+nhan\s+tho)\b/i,
]

function isPromotionalMessage(text: string): boolean {
  const hasPromoKeywords = PROMOTIONAL_PATTERNS.some(pattern => pattern.test(text))
  if (!hasPromoKeywords) return false

  const hasBalanceSignature = /\b(?:SD\s+TK|So\s+du\s+[0-9]|SD:\s*[0-9]|So\s+du\s+TK)\b/i.test(text)
  const hasTransferDirection = /[+-]\s*[0-9]{1,3}(?:[.,][0-9]{3})+/.test(text)

  return !(hasBalanceSignature && hasTransferDirection)
}

type ParsedBankNotification = {
  bankCode: string | null
  accountNumberHint: string | null
  amountBigint: string
  kind: 'income' | 'expense'
  description: string
  occurredAt: string
}

function parseBankNotification(rawText: string, fallbackDate?: Date): ParsedBankNotification | null {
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

  // 2. Extract Account Number Hint
  const accountMatch = text.match(/(?:TK|Tai khoan|so TK|tai TK)[\s:]*([0-9a-zA-Z*.]+)/i)
  if (accountMatch && accountMatch[1]) {
    const rawAcc = accountMatch[1].replace(/[^0-9]/g, '')
    accountNumberHint = rawAcc.length >= 4 ? rawAcc.slice(-4) : rawAcc || null
  }

  // 3. Extract Amount & Direction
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
    const genericAmount = text.match(/([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{4,})\s*(?:VND|vnd|VNĐ|vnđ|d|đ)\b/i)
    if (genericAmount && genericAmount[1]) {
      amountBigint = normalizeVndText(genericAmount[1])
      if (/(?:nhan duoc|tang|nap tien|hoan tien)\b/i.test(text)) kind = 'income'
      else kind = 'expense'
    }
  }

  if (!amountBigint || BigInt(amountBigint) <= 0n) return null

  // 4. Extract Description
  const ndMatch = text.match(/\b(?:ND|Noi dung|Ghi chu|Loi nhan)[\s:]+(.+?)(?:\.\s*Ref|\.\s*So du|\.\s*Ma GD|\||$)/i)
  if (ndMatch && ndMatch[1]?.trim()) {
    description = ndMatch[1].trim()
  } else {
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
      // fallback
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

function firstConfiguredKey(name: string): string {
  try {
    const keys: unknown = JSON.parse(Deno.env.get(name) ?? '{}')
    if (keys && typeof keys === 'object') {
      const match = Object.values(keys).find(value => typeof value === 'string')
      if (typeof match === 'string') return match
    }
  } catch { /* no multi-key environment configured */ }
  return ''
}

const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY') ?? firstConfiguredKey('SUPABASE_SECRET_KEYS')

function json(data: unknown, status = 200) {
  const headers = new Headers({
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-webhook-token, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  })
  return new Response(JSON.stringify(data), { status, headers })
}

Deno.serve(async request => {
  const startedAt = Date.now()
  if (request.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-webhook-token, x-client-info',
        'Access-Control-Allow-Methods': 'POST, OPTIONS'
      }
    })
  }

  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405)
  }

  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: 'webhook_service_not_configured' }, 503)
  }

  try {
    // 1. Extract Token from Header or Query
    let token = request.headers.get('x-webhook-token') ?? ''
    if (!token) {
      const authHeader = request.headers.get('authorization') ?? ''
      if (authHeader.startsWith('Bearer ')) {
        token = authHeader.slice('Bearer '.length).trim()
      }
    }
    if (!token) {
      const url = new URL(request.url)
      token = url.searchParams.get('token') ?? ''
    }

    if (!token) {
      console.warn('bank-webhook: missing webhook token in request')
      return json({ error: 'webhook_token_required', message: 'Thiếu token webhook. Vui lòng cung cấp qua header x-webhook-token hoặc Authorization Bearer.' }, 401)
    }

    // 2. Hash token to check against database
    const tokenHash = await computeMessageHash(token)
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })

    const { data: keyRecord, error: keyError } = await admin
      .from('user_bank_webhook_keys')
      .select('owner_id, is_active')
      .eq('token_hash', tokenHash)
      .maybeSingle()

    if (keyError) {
      console.error('bank-webhook: database key query error:', keyError)
      return json({ error: 'database_query_failed', details: keyError.message }, 500)
    }

    if (!keyRecord || !keyRecord.is_active) {
      console.warn('bank-webhook: invalid or inactive token hash:', tokenHash.slice(0, 10))
      return json({ error: 'invalid_or_revoked_webhook_token', message: 'Token webhook không hợp lệ hoặc đã bị vô hiệu hóa.' }, 401)
    }

    const userId = keyRecord.owner_id

    // 3. Read Body (JSON or Plaintext)
    let rawMessage = ''
    const contentType = request.headers.get('content-type') ?? ''

    if (contentType.includes('application/json')) {
      try {
        const body = await request.json()
        console.log('bank-webhook received JSON body:', JSON.stringify(body))
        const candidate = body.raw_message ?? body.message ?? body.text ?? body.content ?? body.body ?? body.notification ?? body.sms ?? ''
        if (typeof candidate === 'object' && candidate !== null) {
          const obj = candidate as Record<string, unknown>
          const title = obj.title ? String(obj.title) : ''
          const bodyText = obj.body ? String(obj.body) : (obj.message ? String(obj.message) : '')
          rawMessage = [title, bodyText].filter(Boolean).join(' ') || JSON.stringify(obj)
        } else {
          rawMessage = candidate.toString()
        }
      } catch (jsonErr) {
        console.error('bank-webhook: JSON parse error:', jsonErr)
        return json({ error: 'invalid_json_body' }, 400)
      }
    } else {
      rawMessage = await request.text()
      console.log('bank-webhook received plain text body:', rawMessage)
    }

    console.log('bank-webhook final rawMessage string:', rawMessage)

    if (!rawMessage || !rawMessage.trim()) {
      console.warn('bank-webhook: empty message body')
      return json({ error: 'empty_message_body', message: 'Nội dung tin nhắn trống.' }, 400)
    }

    // 4. Check for Promotional / Spam Message
    if (isPromotionalMessage(rawMessage)) {
      console.log('bank-webhook: ignored promotional message')
      return json({
        error: 'promotional_or_spam_message',
        message: 'Tin nhắn quảng cáo hoặc ưu đãi, không phải giao dịch biến động số dư.',
        ignored: true
      }, 422)
    }

    // 5. Parse Vietnamese Bank Notification
    const parsed = parseBankNotification(rawMessage)
    if (!parsed) {
      console.warn('bank-webhook: unparseable message:', rawMessage)
      return json({
        error: 'unparseable_bank_message',
        message: 'Không tìm thấy số tiền hoặc thông tin chuyển khoản hợp lệ từ nội dung.',
        raw_message: rawMessage.slice(0, 100),
        ignored: true
      }, 422)
    }

    console.log('bank-webhook: parsed successfully:', JSON.stringify(parsed))

    const messageHash = await computeMessageHash(rawMessage)

    // 6. Ingest into inbound_bank_transactions via RPC
    // Note: Pass p_amount_bigint as a decimal string or integer number, NOT BigInt object, so JSON.stringify succeeds!
    const { data: result, error: ingestError } = await admin.rpc('ingest_inbound_bank_transaction', {
      p_user_id: userId,
      p_bank_code: parsed.bankCode,
      p_account_hint: parsed.accountNumberHint,
      p_raw_message: rawMessage,
      p_raw_hash: messageHash,
      p_amount_bigint: parsed.amountBigint,
      p_kind: parsed.kind,
      p_description: parsed.description,
      p_occurred_at: parsed.occurredAt
    })

    if (ingestError) {
      console.error('bank-webhook: ingest RPC error:', ingestError)
      return json({ error: 'ingest_failed', details: ingestError.message }, 500)
    }

    console.log('bank-webhook: successfully ingested transaction:', result?.id)

    const successPayload = {
      success: true,
      inbound_id: result?.id,
      duplicated: Boolean(result?.duplicated),
      status: result?.status ?? 'pending',
      parsed: {
        bank_code: parsed.bankCode,
        amount: parsed.amountBigint,
        kind: parsed.kind,
        description: parsed.description,
        account_hint: parsed.accountNumberHint,
        occurred_at: parsed.occurredAt
      }
    }
    await logEdgeApiCall(admin, request, {
      userId,
      requestBody: { raw_message: rawMessage.slice(0, 500) },
      responseBody: successPayload,
      statusCode: 200,
      startedAt,
      source: 'webhook',
    })
    return json(successPayload, 200)
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err)
    const errorStack = err instanceof Error ? err.stack : undefined
    console.error('bank-webhook: unhandled top-level error:', errorMsg, errorStack)
    return json({
      error: 'internal_server_error',
      message: errorMsg,
      stack: errorStack
    }, 500)
  }
})
