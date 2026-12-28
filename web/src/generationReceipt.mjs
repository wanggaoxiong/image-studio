import { estimateTaskCost, formatCreditsFromMicros, normalizeImageCount, quoteImageRequest } from '../shared/finops-estimator.mjs'

// null = desktop/local; {} = a web client still waiting for its rate card.
export function quoteReady(pricing) {
  return !pricing || pricing.billingSource === 'byok' ||
    Boolean(pricing.retailRates && Number.isSafeInteger(pricing.ratesRevision))
}

export function requestQuote(pricing, request) {
  if (!pricing) return {}
  if (pricing.localModelId) return { localModelId: pricing.localModelId, expectedMaxTotalMicros: 0 }
  if (pricing.billingSource === 'byok') {
    // A changed key configuration must never silently fall back to a paid pool.
    return { expectedRatesRevision: pricing.ratesRevision, expectedMaxTotalMicros: 0 }
  }
  return quoteImageRequest({ model: pricing.model, capabilityModel: pricing.capabilityModel, ...request }, pricing)
}

export function estimateGeneration(pricing, requests, localRates = {}) {
  if (requests.length && !quoteReady(pricing)) return null
  const web = Boolean(pricing)
  const estimate = estimateTaskCost({
    requests: requests.map(request => ({
      model: pricing?.model, capabilityModel: pricing?.capabilityModel, ...request,
      customPricingMicros: web ? pricing.defaultRetailMicros : null,
    })),
    rateOverrides: web ? pricing.retailRates : localRates,
  })
  if (pricing?.localModelId) return { ...estimate, totalMicros: 0, singlePeakMicros: 0, label: '自有推理 · 不扣平台算力', max: 0 }
  const max = pricing?.billingSource === 'byok' ? 0 : estimate.totalMicros
  const label = !web ? '' : !requests.length ? '本地处理 · 不扣算力'
    : pricing.billingSource === 'byok' ? '自备密钥 · 不扣平台算力'
      : `最多 ${formatCreditsFromMicros(max, '点')}`
  return { ...estimate, label, max }
}

export function describeDelivery(receipt) {
  const { deliveredCount, requestedCount, savedCount, chargedMicros } = receipt
  const amount = chargedMicros == null ? '' : ` · 实扣 ${formatCreditsFromMicros(chargedMicros, '点')}`
  const saved = savedCount < deliveredCount ? ` · 本机仅保存 ${savedCount} 张，请核对原任务` : ''
  return `已交付 ${deliveredCount}/${requestedCount} 张${amount}${saved}`
}

export function confirmedCharges(outcomes, label = '成功项实扣') {
  const charges = Object.values(outcomes).map(item => item.receipt?.chargedMicros).filter(Number.isSafeInteger)
  if (!charges.length) return ''
  return ` · ${label} ${formatCreditsFromMicros(charges.reduce((sum, charge) => sum + charge, 0), '点')}`
}

// A download/decoder/local compositing error must not discard successfully prepared
// siblings. Local save count and server delivery are different facts, not a refund.
export async function prepareHistoryResults(payload, count, makeEntry) {
  const requestedCount = normalizeImageCount(count)
  const images = Array.isArray(payload?.images) ? payload.images.slice(0, requestedCount) : []
  const settled = await Promise.allSettled(images.map(async (image, index) => {
    if (!image?.dataUrl && !image?.url) throw new Error('缺少图片')
    const entry = await makeEntry(image, index)
    if (!entry?.afterUrl || entry.afterUrl.endsWith('base64,')) throw new Error('无法读取结果')
    if (payload.jobId) entry.deliveryIndex = index
    return entry
  }))
  const results = settled.filter(r => r.status === 'fulfilled').map(r => r.value)
  const deliveredCount = payload?.delivery?.deliveredCount ?? results.length
  const receipt = {
    jobId: payload?.jobId || '', requestedCount, deliveredCount, savedCount: results.length,
    partial: results.length < requestedCount,
    chargedMicros: payload?.cost?.billingSource === 'platform' ? payload.cost.chargedMicros ?? null : null,
  }
  if (!results.length) {
    const error = new Error(deliveredCount ? `${describeDelivery(receipt)}，请勿重复提交。` : '未收到可打开的图片，请核对原任务。')
    if (receipt.jobId) error.code = 'JOB_UNCONFIRMED'
    throw error
  }
  for (const [index, entry] of results.entries()) {
    if (!entry.subjectId) Object.assign(entry, { batchIndex: index + 1, batchCount: results.length })
    if (receipt.jobId) entry.jobId = receipt.jobId
  }
  // Store the charge once per attempt, not once per image.
  results[0].requestReceipt = receipt
  return { results, resultIds: results.map(entry => entry.id), actualCount: results.length, requestedCount, receipt }
}

export function billingDescription(rec) {
  const free = rec.billingSource === 'byok'
  const reserved = rec.status === 'reserved'
  const quantity = rec.requestedCount == null ? `旧账 ${rec.imageCount} 张 · 交付数未知`
    : reserved ? `待交付 ${rec.requestedCount} 张`
      : `已交付 ${rec.deliveredCount ?? rec.imageCount}/${rec.requestedCount} 张`
  const amount = free ? '自备密钥 · 0 算力点'
    : reserved ? `预留 ${formatCreditsFromMicros(rec.reservedMicros)}`
      : rec.status === 'released' ? '已释放 · 0 算力点'
        : rec.chargedMicros ? `-${formatCreditsFromMicros(rec.chargedMicros)}` : '0 算力点'
  return { quantity, amount, charged: !free && !reserved && rec.chargedMicros > 0 }
}
