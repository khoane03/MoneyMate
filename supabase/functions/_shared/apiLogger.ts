import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4'

const SENSITIVE_KEYS = new Set([
  'authorization',
  'apikey',
  'cookie',
  'password',
  'pin',
  'secret',
  'token',
  'access_token',
  'refresh_token',
  'service_role_key',
  'x-webhook-key',
  'x-api-key',
])

export function redactObject(input: unknown): unknown {
  if (!input || typeof input !== 'object') return input
  if (Array.isArray(input)) return input.map(redactObject)
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? '[REDACTED]' : redactObject(value)
  }
  return out
}

export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0]?.trim() || 'unknown'
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip') ?? 'unknown'
}

export async function logEdgeApiCall(
  admin: ReturnType<typeof createClient>,
  request: Request,
  options: {
    userId?: string | null
    requestBody?: unknown
    responseBody?: unknown
    statusCode: number
    startedAt: number
    source?: 'edge_function' | 'webhook'
  },
) {
  try {
    const parsedUrl = new URL(request.url)
    const queryParams: Record<string, string> = {}
    parsedUrl.searchParams.forEach((value, key) => {
      queryParams[key] = value
    })
    const safeHeaders: Record<string, string> = {}
    request.headers.forEach((value, key) => {
      safeHeaders[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? '[REDACTED]' : value
    })
    await admin.from('api_request_logs').insert({
      user_id: options.userId ?? null,
      method: request.method,
      url: parsedUrl.pathname + parsedUrl.search,
      ip_address: extractClientIp(request),
      status_code: options.statusCode,
      duration_ms: Math.max(0, Date.now() - options.startedAt),
      request_headers: safeHeaders,
      query_params: queryParams,
      request_body: redactObject(options.requestBody ?? null),
      response_body: redactObject(options.responseBody ?? null),
      user_agent: request.headers.get('user-agent') ?? null,
      source: options.source ?? 'edge_function',
    })
  } catch {
    // Logging must never break endpoint responses
  }
}
