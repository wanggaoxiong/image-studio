/**
 * Dual-Dimension Sliding-Window & Exponential Backoff Rate Limiter
 * Protects SaaS/Web authentication endpoints (`/api/auth/*`) against:
 * 1. Credential stuffing & password brute-force (per IP + per account lockout)
 * 2. SMS / Email OTP pumping & enumeration (60s per-target send cooldown + IP burst cap)
 */
export function createAuthRateLimiter({
  maxFailuresBeforeLock = 5,
  windowMs = 10 * 60_000,
  otpCooldownMs = 60_000,
  maxIpOtpPerWindow = 12,
  nowFn = () => Date.now(),
} = {}) {
  const buckets = new Map()
  const otpSentAt = new Map()
  const ipOtpCounts = new Map()

  function pruneIfNeeded(now) {
    if (buckets.size > 4000) {
      for (const [k, v] of buckets.entries()) {
        if (v.lockedUntil <= now && now - v.windowStart > windowMs) buckets.delete(k)
      }
    }
    if (otpSentAt.size > 4000) {
      for (const [k, ts] of otpSentAt.entries()) {
        if (now - ts > otpCooldownMs * 2) otpSentAt.delete(k)
      }
    }
    if (ipOtpCounts.size > 4000) {
      for (const [k, v] of ipOtpCounts.entries()) {
        if (now - v.windowStart > windowMs) ipOtpCounts.delete(k)
      }
    }
  }

  function buildLockoutDurationMs(streak) {
    // Exponential backoff: 30s -> 120s -> 900s (15 min max)
    const tier = Math.max(0, streak - maxFailuresBeforeLock)
    if (tier === 0) return 30_000
    if (tier === 1) return 120_000
    return 900_000
  }

  function assertAllowed(ip = '', identifier = '') {
    const now = nowFn()
    pruneIfNeeded(now)
    const keys = [
      ip ? `ip:${String(ip).trim().toLowerCase()}` : '',
      identifier ? `id:${String(identifier).trim().toLowerCase()}` : '',
    ].filter(Boolean)

    for (const key of keys) {
      const entry = buckets.get(key)
      if (entry && entry.lockedUntil > now) {
        const retryAfterSec = Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000))
        throw Object.assign(
          new Error(`尝试过于频繁，安全保护已触发，请 ${retryAfterSec} 秒后再试。`),
          { status: 429, retryAfterSec },
        )
      }
    }
  }

  function recordFailure(ip = '', identifier = '') {
    const now = nowFn()
    const keys = [
      ip ? `ip:${String(ip).trim().toLowerCase()}` : '',
      identifier ? `id:${String(identifier).trim().toLowerCase()}` : '',
    ].filter(Boolean)

    for (const key of keys) {
      // IP bucket tolerates higher threshold (3x) than single-identifier bucket to avoid NAT false-positives
      const threshold = key.startsWith('ip:') ? maxFailuresBeforeLock * 3 : maxFailuresBeforeLock
      let entry = buckets.get(key)
      if (!entry || now - entry.windowStart > windowMs) {
        entry = { count: 0, streak: 0, windowStart: now, lockedUntil: 0 }
      }
      entry.count += 1
      entry.streak += 1
      if (entry.count >= threshold) {
        const extraStreak = maxFailuresBeforeLock + (entry.count - threshold)
        entry.lockedUntil = now + buildLockoutDurationMs(extraStreak)
      }
      buckets.set(key, entry)
    }
  }

  function recordSuccess(ip = '', identifier = '') {
    if (identifier) {
      buckets.delete(`id:${String(identifier).trim().toLowerCase()}`)
    }
    if (ip) {
      const ipKey = `ip:${String(ip).trim().toLowerCase()}`
      const entry = buckets.get(ipKey)
      if (entry && entry.lockedUntil <= nowFn()) {
        buckets.delete(ipKey)
      }
    }
  }

  function assertAndRecordOtpSend(ip = '', normalizedTarget = '') {
    const now = nowFn()
    pruneIfNeeded(now)
    assertAllowed(ip, normalizedTarget)

    const targetKey = String(normalizedTarget || '').trim().toLowerCase()
    if (targetKey) {
      const prev = otpSentAt.get(targetKey) || 0
      const elapsed = now - prev
      if (elapsed < otpCooldownMs) {
        const retryAfterSec = Math.max(1, Math.ceil((otpCooldownMs - elapsed) / 1000))
        throw Object.assign(
          new Error(`验证码发送过于频繁，请 ${retryAfterSec} 秒后重试。`),
          { status: 429, retryAfterSec },
        )
      }
    }

    if (ip) {
      const ipKey = String(ip).trim().toLowerCase()
      let ipEntry = ipOtpCounts.get(ipKey)
      if (!ipEntry || now - ipEntry.windowStart > windowMs) {
        ipEntry = { count: 0, windowStart: now }
      }
      if (ipEntry.count >= maxIpOtpPerWindow) {
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - ipEntry.windowStart)) / 1000))
        throw Object.assign(
          new Error(`当前网络发送验证码次数已达上限，请 ${retryAfterSec} 秒后再试。`),
          { status: 429, retryAfterSec },
        )
      }
      ipEntry.count += 1
      ipOtpCounts.set(ipKey, ipEntry)
    }

    if (targetKey) otpSentAt.set(targetKey, now)
  }

  return {
    assertAllowed,
    recordFailure,
    recordSuccess,
    assertAndRecordOtpSend,
  }
}
