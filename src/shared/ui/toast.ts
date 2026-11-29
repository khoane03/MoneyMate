export type ToastTone = 'success' | 'error' | 'info'

export type ToastPayload = {
  id: string
  message: string
  tone: ToastTone
}

export function showToast(message: string, tone: ToastTone = 'success') {
  if (typeof window === 'undefined' || !message.trim()) return
  const detail: ToastPayload = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    message: message.trim(),
    tone,
  }
  window.dispatchEvent(new CustomEvent<ToastPayload>('moneymate:toast', { detail }))
}
