import { createClient } from '@supabase/supabase-js'
import { createReferenceFetch } from './readCache'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const publishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined

let usageSessionId: string | null = null
let clearingExpiredSession = false
const pendingRequests = new Map<string, number>()
let requestFlushInProgress = false

function countSupabaseRequest(input: RequestInfo | URL) {
  if (!url || !usageSessionId) return
  const requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!requestUrl.startsWith(url) || requestUrl.includes('/rpc/record_app_usage')) return
  pendingRequests.set(usageSessionId, (pendingRequests.get(usageSessionId) ?? 0) + 1)
}

const SENSITIVE_LOG_KEYS = new Set(['authorization', 'apikey', 'cookie', 'password', 'pin', 'secret', 'token', 'access_token', 'refresh_token'])

function redactLogValue(input: unknown): unknown {
  if (!input || typeof input !== 'object') return input
  if (Array.isArray(input)) return input.slice(0, 20).map(redactLogValue)
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    out[k] = SENSITIVE_LOG_KEYS.has(k.toLowerCase()) ? '[REDACTED]' : redactLogValue(v)
  }
  return out
}

function parseJsonSafely(raw: BodyInit | null | undefined): unknown {
  if (typeof raw !== 'string') return null
  try { return redactLogValue(JSON.parse(raw)) } catch { return null }
}

async function trackedFetch(input: RequestInfo | URL, init?: RequestInit) {
  const startedAt = Date.now()
  const requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  try {
    const response = await fetch(input, init)
    // A 401 from Supabase means the current credential is no longer accepted.
    // Clear only this device's session so AuthGate returns to sign-in immediately.
    if (response.status === 401 && url && requestUrl.startsWith(url)) {
      void clearExpiredSession()
    }
    if (
      url &&
      requestUrl.startsWith(url) &&
      !requestUrl.includes('/rpc/log_api_request') &&
      !requestUrl.includes('/rpc/record_app_usage') &&
      !requestUrl.includes('/functions/v1/admin') &&
      !requestUrl.includes('/auth/v1/') &&
      supabase
    ) {
      const durationMs = Math.max(0, Date.now() - startedAt)
      try {
        const parsedUrl = new URL(requestUrl)
        const queryParams: Record<string, string> = {}
        parsedUrl.searchParams.forEach((value, key) => { queryParams[key] = value })
        const reqBody = parseJsonSafely(init?.body)
        let resBody: unknown = null
        if (!response.ok) {
          try { resBody = redactLogValue(await response.clone().json()) } catch { resBody = null }
        }
        void supabase.rpc('log_api_request', {
          p_method: method,
          p_url: parsedUrl.pathname + parsedUrl.search,
          p_status_code: response.status,
          p_duration_ms: durationMs,
          p_query_params: queryParams,
          p_request_body: reqBody,
          p_response_body: resBody,
          p_user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
          p_source: parsedUrl.pathname.startsWith('/functions/v1/') ? 'edge_function' : 'client_api',
        }).then(() => undefined, () => undefined)
      } catch {
        // Ignore logging errors
      }
    }
    return response
  } finally {
    countSupabaseRequest(input)
  }
}

export async function clearExpiredSession() {
  if (!supabase || clearingExpiredSession) return
  clearingExpiredSession = true
  try { await supabase.auth.signOut({ scope: 'local' }) }
  finally { clearingExpiredSession = false }
}

export function setUsageSession(sessionId: string | null) {
  usageSessionId = sessionId
}

export async function recordUsageVisit(sessionId: string) {
  if (!supabase) return
  await supabase.rpc('record_app_usage', { p_session_id: sessionId, p_request_delta: 0 })
}

export async function flushUsageRequests() {
  if (!supabase || !usageSessionId || requestFlushInProgress) return
  const sessionId = usageSessionId
  const count = pendingRequests.get(sessionId) ?? 0
  if (count === 0) return
  requestFlushInProgress = true
  try {
    const { error } = await supabase.rpc('record_app_usage', { p_session_id: sessionId, p_request_delta: Math.min(count, 1000) })
    if (!error) {
      const remaining = (pendingRequests.get(sessionId) ?? 0) - Math.min(count, 1000)
      if (remaining > 0) pendingRequests.set(sessionId, remaining)
      else pendingRequests.delete(sessionId)
    }
  } finally {
    requestFlushInProgress = false
  }
}

const referenceFetch = createReferenceFetch(trackedFetch)

export const supabase = url && publishableKey ? createClient(url, publishableKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  global: { fetch: referenceFetch.fetch },
}) : null

export const backendConfigurationError = supabase ? null : 'Chưa cấu hình Supabase. Hãy khai báo VITE_SUPABASE_URL và VITE_SUPABASE_PUBLISHABLE_KEY để đồng bộ tài khoản.'

// Do not let cached private labels survive sign-out, account changes or reconnect.
supabase?.auth.onAuthStateChange(() => referenceFetch.clear())
if (typeof window !== 'undefined') {
  window.addEventListener('online', referenceFetch.clear)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') referenceFetch.clear() })
}
