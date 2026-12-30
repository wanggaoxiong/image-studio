// Deterministic micro-dollar FinOps estimator & actual usage reconciler.
// All monetary values use integer micro-dollars (1 USD = 1_000_000 micros) to prevent floating-point drift.

export const USD_MICROS = 1_000_000
// 1 Credit (算力点) = $0.01 USD = 10,000 micros (100 算力点 = $1.00, 1,000 算力点 = $10.00).
export const CREDIT_MICROS = 10_000

// Baseline per-image catalog pricing in USD micros (1024x1024 medium/auto baseline).
export const MODEL_BASE_PRICE_MICROS = Object.freeze({
  'gpt-image-2.6': 45_000,
  // Keep the previous unknown-model estimate until the operator explicitly sets variant rates.
  'gpt-image-2.6-flare': 35_000,
  'gpt-image-2.6-sunburst': 35_000,
  'gpt-image-2.5-sunburst': 42_000,
  'gpt-image-2.5-flare': 28_000,
  'gpt-image-2': 35_000,
  'gpt-image-1.5': 40_000,
  'mai-image-1': 30_000,
  'flux-1.1-pro': 40_000,
  'flux-kontext-pro': 50_000,
  'custom-http-image': 30_000,
})

const QUALITY_MULTIPLIER_BPS = Object.freeze({
  low: 5000,     // 0.50x
  auto: 10000,   // 1.00x
  medium: 10000, // 1.00x
  high: 18000,   // 1.80x
  xhigh: 26000,  // 2.60x
  max: 38000,    // 3.80x
})

function parsePixelCount(size) {
  const match = /^(\d+)x(\d+)$/.exec(String(size || '').trim())
  if (!match) return 1024 * 1024
  return Math.max(1, Number(match[1]) * Number(match[2]))
}

// Tiered resolution multiplier in basis points (10000 = 1.00x).
export function resolutionTierBps(size) {
  const pixels = parsePixelCount(size)
  if (pixels > 3_700_000) return 24000 // > 2560x1440 (4K step-up tier)
  if (pixels > 1_600_000) return 14500 // > 1536x1024 (2K tier)
  return 10000
}

export function resolveModelBasePriceMicros(modelKey, customPricingMicros = null, rateOverrides = null) {
  const key = String(modelKey || '').trim()
  if (rateOverrides && typeof rateOverrides === 'object' && Number.isFinite(Number(rateOverrides[key])) && Number(rateOverrides[key]) >= 0) {
    return Math.round(Number(rateOverrides[key]))
  }
  if (Number.isFinite(customPricingMicros) && customPricingMicros >= 0) {
    return Math.round(customPricingMicros)
  }
  return MODEL_BASE_PRICE_MICROS[key] ?? 35_000
}

export function imagePriceFactors({ model, capabilityModel, size = '1024x1024', quality = 'auto', customPricingMicros = null, rateOverrides = null }) {
  const mKey = String(model || '').trim()
  const cKey = String(capabilityModel || model || '').trim()
  const overrideHit = rateOverrides && typeof rateOverrides === 'object'
    ? (rateOverrides[mKey] !== undefined ? mKey : cKey)
    : cKey
  const base = resolveModelBasePriceMicros(overrideHit, customPricingMicros, rateOverrides)
  const qBps = QUALITY_MULTIPLIER_BPS[String(quality || 'auto').trim()] ?? 10000
  const rBps = resolutionTierBps(size)
  return { base, qBps, rBps }
}

export function singleImageEstimateMicros(request) {
  const { base, qBps, rBps } = imagePriceFactors(request)
  return Math.round((base * qBps * rBps) / (10000 * 10000))
}

export function normalizeImageCount(value) {
  const count = Number.parseInt(String(value ?? '1'), 10)
  return Number.isFinite(count) ? Math.max(1, Math.min(10, count)) : 1
}

// The UI and server both round the unit price once, then multiply by whole images.
// This is a retail ceiling, never a way for the client to set a lower rate.
export function quoteImageRequest(request, { retailRates, ratesRevision, defaultRetailMicros } = {}) {
  if (!retailRates || !Number.isSafeInteger(ratesRevision)) throw new Error('尚未获取算力报价，请刷新后再提交。')
  const unitMicros = singleImageEstimateMicros({
    ...request, rateOverrides: retailRates, customPricingMicros: defaultRetailMicros,
  })
  return {
    expectedRatesRevision: ratesRevision,
    expectedMaxTotalMicros: unitMicros * normalizeImageCount(request.n ?? request.count),
  }
}

export function formatUsdFromMicros(micros) {
  const safe = Math.max(0, Math.round(Number(micros) || 0))
  const dollars = safe / USD_MICROS
  if (dollars > 0 && dollars < 0.01) return `$${dollars.toFixed(4)}`
  return `$${dollars.toFixed(3)}`
}

export function usdToMicros(usd) {
  const num = Number(usd)
  if (!Number.isFinite(num) || num < 0) return 0
  return Math.round(num * USD_MICROS)
}

export function microsToCredits(micros) {
  const safe = Math.max(0, Number(micros) || 0)
  return Math.round(safe) / CREDIT_MICROS
}

export function creditsToMicros(credits) {
  const num = Number(credits)
  if (!Number.isFinite(num) || num < 0) return 0
  return Math.round(num * CREDIT_MICROS)
}

// Compact admin display only. Quotes, ledger entries and exports retain full precision.
export function formatWholeCredits(micros, unit = '算力点') {
  const credits = microsToCredits(micros)
  const text = credits > 0 && credits < 1 ? '<1' : Math.round(credits).toLocaleString('en-US')
  return unit ? `${text} ${unit}` : text
}

export function formatCreditsFromMicros(micros, unit = '算力点') {
  const credits = microsToCredits(micros)
  const text = credits.toLocaleString('en-US', { maximumFractionDigits: 4 })
  return unit ? `${text} ${unit}` : text
}

/**
 * Estimates a generation/edit/compare batch and enforces the Single-Request Peak (`Maximum`) gate.
 * Never uses bucket averages to mask a high-tier 4K+max burst.
 */
export function estimateTaskCost({
  requests = [],
  rateOverrides = null,
  singlePeakWarnMicros = 300_000, // $0.30 single-request peak threshold
  dailySpentMicros = 0,
  dailyBudgetMicros = 0,
  monthlySpentMicros = 0,
  monthlyBudgetMicros = 0,
} = {}) {
  const normalizedRequests = requests.map((req) => {
    const count = normalizeImageCount(req.count ?? req.n)
    const unitMicros = singleImageEstimateMicros({ ...req, rateOverrides: req.rateOverrides || rateOverrides })
    const requestMicros = unitMicros * count
    return {
      model: req.model || req.capabilityModel || 'unknown',
      size: req.size || '1024x1024',
      quality: req.quality || 'auto',
      count,
      unitMicros,
      requestMicros,
    }
  })

  const callCount = normalizedRequests.length
  const imageCount = normalizedRequests.reduce((sum, item) => sum + item.count, 0)
  const totalMicros = normalizedRequests.reduce((sum, item) => sum + item.requestMicros, 0)
  // Strict Maximum single-request peak (prod-council Redline #2)
  const singlePeakMicros = normalizedRequests.reduce((max, item) => Math.max(max, item.requestMicros), 0)

  const requiresPeakApproval = singlePeakWarnMicros > 0 && singlePeakMicros >= singlePeakWarnMicros
  const projectedDaily = dailySpentMicros + totalMicros
  const projectedMonthly = monthlySpentMicros + totalMicros

  const dailySoftWarn = dailyBudgetMicros > 0 && projectedDaily >= Math.round(dailyBudgetMicros * 0.8)
  const dailyHardBlocked = dailyBudgetMicros > 0 && projectedDaily > dailyBudgetMicros
  const monthlySoftWarn = monthlyBudgetMicros > 0 && projectedMonthly >= Math.round(monthlyBudgetMicros * 0.8)
  const monthlyHardBlocked = monthlyBudgetMicros > 0 && projectedMonthly > monthlyBudgetMicros

  return {
    callCount,
    imageCount,
    totalMicros,
    totalFormatted: formatUsdFromMicros(totalMicros),
    singlePeakMicros,
    singlePeakFormatted: formatUsdFromMicros(singlePeakMicros),
    requiresPeakApproval,
    dailySoftWarn,
    dailyHardBlocked,
    monthlySoftWarn,
    monthlyHardBlocked,
    hardBlocked: dailyHardBlocked || monthlyHardBlocked,
    costSource: 'declared_estimate',
    breakdown: normalizedRequests,
  }
}

/**
 * Reconciles actual API response usage vs catalog fallback.
 * Strictly separates `verified_usage` (upstream-reported) from `declared_estimate`.
 */
export function reconcileUsageCost({
  model,
  capabilityModel,
  size = '1024x1024',
  quality = 'auto',
  count = 1,
  upstreamUsage = null,
  customPricingMicros = null,
  rateOverrides = null,
} = {}) {
  const safeCount = Math.max(0, Number(count) || 0)
  if (upstreamUsage && typeof upstreamUsage === 'object') {
    const reported = upstreamUsage.cost_usd
    if ((typeof reported === 'number' || (typeof reported === 'string' && reported.trim())) &&
        Number.isFinite(Number(reported)) && Number(reported) >= 0) {
      const settledMicros = usdToMicros(Number(upstreamUsage.cost_usd))
      return {
        settledMicros,
        formatted: formatUsdFromMicros(settledMicros),
        costSource: 'verified_usage',
        usageSummary: { cost_usd: Number(upstreamUsage.cost_usd) },
      }
    }
    const inputTokens = Number(upstreamUsage.input_tokens ?? upstreamUsage.prompt_tokens ?? 0)
    const reportedOutput = upstreamUsage.output_tokens ?? upstreamUsage.completion_tokens
    const totalTokens = Number(upstreamUsage.total_tokens ?? (inputTokens + Number(reportedOutput ?? 0)))
    const outputTokens = Number(reportedOutput ?? Math.max(0, totalTokens - inputTokens))
    if (totalTokens > 0 && [totalTokens, inputTokens, outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) {
      // Standard multimodal image token billing ($5 / 1M input tokens, $40 / 1M output image tokens)
      const inMicros = Math.round(Math.max(0, inputTokens) * 5)
      const outMicros = Math.round(outputTokens * 40)
      const settledMicros = Math.max(1_000, inMicros + outMicros)
      return {
        settledMicros,
        formatted: formatUsdFromMicros(settledMicros),
        costSource: 'verified_usage',
        usageSummary: {
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          total_tokens: totalTokens,
        },
      }
    }
  }

  const unitMicros = singleImageEstimateMicros({ model, capabilityModel, size, quality, customPricingMicros, rateOverrides })
  const settledMicros = unitMicros * safeCount
  return {
    settledMicros,
    formatted: formatUsdFromMicros(settledMicros),
    costSource: 'declared_estimate',
    usageSummary: null,
  }
}
