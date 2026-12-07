import crypto from 'node:crypto'
import { assertSafeEndpointUrl } from './ssrf-guard.mjs'

export function normalizeContactTarget(rawInput = '') {
  const trimmed = String(rawInput || '').trim()
  if (!trimmed) {
    throw Object.assign(new Error('请输入邮箱地址或手机号码。'), { status: 400 })
  }

  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) {
      throw Object.assign(new Error('邮箱格式不正确。'), { status: 400 })
    }
    const [local, domain] = email.split('@')
    const masked = `${local.slice(0, Math.min(2, local.length))}***@${domain}`
    return { channel: 'email_otp', target: email, maskedTarget: masked, emailDomain: domain }
  }

  // Normalize phone: support mainland 11-digit mobile or E.164 (+country...)
  const compact = trimmed.replace(/[\s()-]/g, '')
  let normalizedPhone = compact
  if (/^1[3-9]\d{9}$/.test(compact)) {
    normalizedPhone = `+86${compact}`
  } else if (!/^\+[1-9]\d{6,14}$/.test(compact)) {
    throw Object.assign(new Error('请输入有效的邮箱或手机号（如 13800138000 或 +86...）。'), { status: 400 })
  }
  const masked = `${normalizedPhone.slice(0, 4)}****${normalizedPhone.slice(-4)}`
  return { channel: 'sms_otp', target: normalizedPhone, maskedTarget: masked, emailDomain: '' }
}

export function generateSixDigitOtp() {
  const num = crypto.randomInt(0, 1_000_000)
  return String(num).padStart(6, '0')
}

export function hashOtpCode(code, challengeSalt = '') {
  return crypto
    .createHash('sha256')
    .update(`otp:v1:${String(challengeSalt)}:${String(code || '').trim()}`)
    .digest('hex')
}

/**
 * Pluggable OTP Delivery Adapter (Email / SMS):
 * - Supports generic HTTPS Webhook (`OTP_WEBHOOK_URL` + `OTP_WEBHOOK_BEARER`) for Aliyun/Tencent SMS, Resend, SendGrid, etc.
 * - Enforces anti-fake-200 verification (`ok !== false` / `error` field check) per prod-council Redline #5.
 * - Supports `onDeliver` callback for deterministic automated tests (0 external SMS spend).
 * - Never leaks raw OTP codes into HTTP responses unless explicit local sandbox (`allowDevEcho`) is active.
 */
export function createOtpDeliveryAdapter({
  webhookUrl = process.env.OTP_WEBHOOK_URL || '',
  webhookBearer = process.env.OTP_WEBHOOK_BEARER || '',
  onDeliver = null,
  fetchFn = globalThis.fetch,
} = {}) {
  async function deliverOtp({ channel, target, maskedTarget, code, purpose = 'login', brandName = 'Image Studio' }) {
    if (typeof onDeliver === 'function') {
      await onDeliver({ channel, target, maskedTarget, code, purpose, brandName })
      return { deliveredVia: 'custom_hook' }
    }

    if (webhookUrl) {
      assertSafeEndpointUrl(webhookUrl)
      const headers = { 'Content-Type': 'application/json' }
      if (webhookBearer) headers.Authorization = `Bearer ${webhookBearer}`
      const res = await fetchFn(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          channel,
          to: target,
          code,
          purpose,
          brandName,
          ttlMinutes: 5,
        }),
        signal: AbortSignal.timeout(4800),
      })
      const payload = await res.json().catch(() => ({}))
      // Anti-Fake-200 check: reject HTTP 200 responses that carry upstream business failure!
      if (!res.ok || payload?.ok === false || payload?.error || (payload?.code && Number(payload.code) !== 0 && Number(payload.code) !== 200)) {
        throw Object.assign(
          new Error(payload?.message || payload?.error || `验证码通道投递失败 (HTTP ${res.status})`),
          { status: 502 },
        )
      }
      return { deliveredVia: 'webhook' }
    }

    // Local development fallback: never print full code if NODE_ENV=production
    if (process.env.NODE_ENV !== 'production') {
      console.info(`[auth-otp-sandbox] ${channel} -> ${maskedTarget} (${purpose}) 验证码已就绪`)
    }
    return { deliveredVia: 'local_sandbox' }
  }

  return { deliverOtp }
}
