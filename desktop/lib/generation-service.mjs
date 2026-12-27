import { existsSync } from 'node:fs'
import { generateSortableId } from './db-core.mjs'
import { collectDeliverableImages } from './deliverable-images.mjs'

const shared = existsSync(new URL('../shared/finops-estimator.mjs', import.meta.url))
  ? new URL('../shared/', import.meta.url)
  : new URL('../../web/shared/', import.meta.url)
const { getModelCapabilities } = await import(new URL('model-capabilities.mjs', shared))
const {
  MODEL_BASE_PRICE_MICROS, normalizeImageCount, singleImageEstimateMicros, quoteImageRequest,
  reconcileUsageCost, microsToCredits,
} = await import(new URL('finops-estimator.mjs', shared))

function assertPriceLimit(payload, totalMicros, revision) {
  const limit = payload.expectedMaxTotalMicros
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) {
    throw Object.assign(new Error('算力报价上限无效，请刷新报价后再提交。'), { status: 400, code: 'INVALID_QUOTE' })
  }
  // Pre-1.5.1 callers may omit both fields. A supplied ceiling is binding even
  // on the same rates revision. Lower prices never require an extra confirmation.
  if (limit !== undefined ? totalMicros > limit
    : payload.expectedRatesRevision !== undefined && payload.expectedRatesRevision !== revision) {
    throw Object.assign(new Error('单价已更新，超出已确认的报价或报价已过期。请核对最新算力后再提交。'), {
      status: 409, code: 'RATES_UPDATED', ratesRevision: revision, latestReservedMicros: totalMicros,
    })
  }
}

export function createGenerationService({ studioDb, executeProvider, isSaasMode, fetchFn, receiptStore }) {
  const inFlight = new Map()
  const completed = new Map()
  const controllers = new Map()
  function cancelGeneration(jobId, userId, workspaceId) {
    const status = studioDb.cancelPersistentJob(jobId, userId, workspaceId)
    if (status.stopped) controllers.get(jobId)?.abort(Object.assign(new Error('任务已停止，未扣平台算力。'), {
      code: 'CANCELLED', status: 409,
    }))
    return status
  }

  function computePricingMatrix() {
    const settings = studioDb.getSystemSettings()
    const customModels = studioDb.listCustomModels()
    const customDefaults = Object.fromEntries(customModels.map(m => [m.id, m.basePriceMicros ?? 30_000]))
    const defaultRates = { ...MODEL_BASE_PRICE_MICROS, ...customDefaults }
    const rateOverrides = settings.rateOverrides || {}
    const creditRateOverrides = settings.creditRateOverrides || {}
    const wholesaleEffective = { ...defaultRates, ...rateOverrides }
    const retailMultiplier = isSaasMode ? settings.platformRetailMultiplier : 1
    const retailRates = { ...creditRateOverrides }
    for (const [key, base] of Object.entries(wholesaleEffective)) {
      retailRates[key] = creditRateOverrides[key] ?? Math.round(base * retailMultiplier)
    }
    return {
      settings, customModels, defaultRates, rateOverrides, creditRateOverrides, wholesaleEffective,
      retailRates, retailMultiplier, ratesRevision: settings.ratesRevision,
      defaultRetailMicros: Math.round(35_000 * retailMultiplier),
    }
  }

  function prepareGeneration({ effectiveConfig, payload, billingSource }, matrix = computePricingMatrix()) {
    const { model, capabilityModel, customModels } = effectiveConfig
    const caps = getModelCapabilities(capabilityModel || model, customModels)
    const background = String(payload.background || 'auto').trim()
    if (!['auto', 'opaque', 'transparent'].includes(background) || (background === 'transparent' && !caps.transparent)) {
      throw Object.assign(new Error('当前模型不支持所选的输出背景。'), { status: 400 })
    }
    const size = payload.size || '1024x1024'
    const quality = payload.quality || caps.defaultQuality
    const n = normalizeImageCount(payload.n)
    const request = { model, capabilityModel, size, quality, n }
    const platform = billingSource === 'platform'
    const reservedMicros = effectiveConfig.local ? 0 : platform
      ? quoteImageRequest(request, matrix).expectedMaxTotalMicros
      : singleImageEstimateMicros({ ...request, rateOverrides: matrix.wholesaleEffective }) * n
    if (platform) assertPriceLimit(payload, reservedMicros, matrix.ratesRevision)
    return { ...request, background, matrix, reservedMicros, unitMicros: reservedMicros / n, platform }
  }

  function prepareComparison(contexts, body) {
    // Normalize the actual parameters of every model first. Check every slot and
    // the aggregate against one rate snapshot before any provider call can start.
    const matrix = computePricingMatrix()
    const plans = contexts.map(ctx => prepareGeneration(ctx, matrix))
    if (plans.some(plan => plan.platform)) {
      assertPriceLimit(body, plans.reduce((sum, p) => sum + p.reservedMicros, 0), matrix.ratesRevision)
    }
    return plans
  }

  async function run(ctx, plan, idempotencyKey, jobId, signal) {
    const {
      mode, effectiveConfig, payload, billingSource, keyTrack, deductWorkspaceWallet, userQuotaMicros,
      workspaceId = '', workspaceName, userId, username, clientDevice, traceId,
    } = ctx
    const { model, capabilityModel, size, quality, n, background, matrix, reservedMicros, unitMicros, platform } = plan
    const started = Date.now()
    const trace = {
      traceId, workspaceId, workspaceName, userId, username, clientDevice, billingSource,
      workflow: payload.workflow || mode, provider: effectiveConfig.provider, model, size, quality,
      promptExcerpt: payload.prompt || '',
    }
    const ledger = studioDb.reserveLedger({
      idempotencyKey, traceId, userId, workspaceId, billingSource, keyTrack, deductWorkspaceWallet,
      provider: trace.provider, model, workflow: trace.workflow, size, quality, userQuotaMicros,
      retailMultiplier: platform ? matrix.retailMultiplier : 1, reservedMicros, imageCount: n, trackDelivery: true,
    })
    let outcome
    let costs = {}
    try {
      const result = await executeProvider({
        mode, effectiveConfig, billingSource, keyTrack, traceId, workspaceId, userId, signal,
        stage: stage => { if (jobId && !signal.aborted) studioDb.updatePersistentJob(jobId, { stage }) },
        providerPayload: { ...payload, size, quality, background, n, outputFormat: 'png', inputFidelity: 'high' },
      })
      signal.throwIfAborted()
      trace.gatewayId = result.gatewayId || ''
      trace.gatewayName = result.gatewayName || ''
      trace.failoverAttempts = result.failoverAttempts || 0
      if (jobId) studioDb.updatePersistentJob(jobId, { stage: '校验并保存结果' })
      // Outside the provider retry/failover loop: a bad file is not permission to regenerate.
      const { images, returnedCount, invalidCount, ignoredCount } = await collectDeliverableImages(result.images, n, { fetchFn, signal })
      signal.throwIfAborted()
      const upstream = reconcileUsageCost({
        model, capabilityModel, size, quality, count: returnedCount, upstreamUsage: result.usage,
        rateOverrides: matrix.wholesaleEffective,
      })
      const chargedMicros = platform ? unitMicros * images.length : 0
      const delivery = {
        requestedCount: n, returnedCount, deliveredCount: images.length,
        billableCount: chargedMicros > 0 ? images.length : 0, partial: images.length > 0 && images.length < n,
      }
      costs = {
        returnedCount, gatewayId: trace.gatewayId,
        upstreamCostMicros: platform ? upstream.settledMicros : 0,
        costSource: upstream.costSource,
        usageSummary: {
          ...upstream.usageSummary, returnedCount, invalidCount, ignoredCount,
          ratesRevision: matrix.ratesRevision, unitMicros, failoverAttempts: trace.failoverAttempts,
        },
      }
      if (!images.length) {
        throw Object.assign(new Error('模型没有返回可交付的 PNG 图片，本次未扣平台算力。'), {
          code: 'NO_VALID_IMAGES', status: 502,
        })
      }
      // BYOK and local retain supplier cost estimates for reporting, never a wallet debit.
      const settledMicros = keyTrack === 'byom' ? 0 : platform ? chargedMicros : upstream.settledMicros
      outcome = {
        traceId, ...(jobId ? { jobId } : {}), images, delivery,
        usage: platform ? null : result.usage || null,
        gateway: { id: trace.gatewayId || 'default-env', name: trace.gatewayName, failoverAttempts: trace.failoverAttempts },
        cost: {
          micros: settledMicros, chargedMicros, credits: microsToCredits(settledMicros),
          formatted: `$${(settledMicros / 1_000_000).toFixed(4)}`,
          costSource: platform ? 'retail_quote' : upstream.costSource, billingSource, keyTrack,
        },
      }
      try {
        // Commit only after immutable bytes are durable. No storage I/O inside the wallet transaction.
        const saved = jobId && receiptStore ? await receiptStore.storeReceipt(outcome, workspaceId || userId) : outcome
        signal.throwIfAborted()
        studioDb.settleLedger(ledger.id, { ...costs, settledMicros, delivery, jobId, outcome: saved })
      } catch (cause) {
        throw Object.assign(new Error('交付结果保存失败，请先核对原任务及账单。', { cause }), {
          status: 500, code: 'DELIVERY_SAVE_FAILED',
        })
      }
    } catch (error) {
      if (signal.aborted) throw signal.reason
      studioDb.releaseLedger(ledger.id, error.code || 'provider_error', costs)
      studioDb.recordRequestTrace({
        ...trace, gatewayId: error.gatewayId || trace.gatewayId, gatewayName: error.gatewayName || trace.gatewayName,
        failoverAttempts: error.failoverAttempts ?? trace.failoverAttempts, imageCount: 0,
        statusCode: error.upstreamStatus || error.status || 502, statusCategory: error.statusCategory || 'upstream_error',
        errorCode: error.upstreamErrorCode || error.code || 'UPSTREAM_FAILED', errorMessage: error.message || '生成失败',
        latencyMs: Date.now() - started, upstreamCostMicros: costs.upstreamCostMicros || 0, retailChargedMicros: 0,
      })
      throw error
    }
    // A telemetry failure cannot change a committed job into a failure.
    try {
      studioDb.recordRequestTrace({
        ...trace, imageCount: outcome.delivery.deliveredCount, statusCode: 200, statusCategory: 'ok',
        latencyMs: Date.now() - started, upstreamCostMicros: costs.upstreamCostMicros,
        retailChargedMicros: outcome.cost.chargedMicros,
      })
      studioDb.recordBusinessEvent({
        traceId, actorId: userId, eventName: mode === 'edit' ? 'image_edited' : 'image_generated',
        meta: { model, count: outcome.delivery.deliveredCount, ...outcome.delivery, keyTrack, clientDevice,
          costSource: costs.costSource, failoverAttempts: trace.failoverAttempts },
      })
    } catch { /* optional telemetry */ }
    return outcome
  }

  async function executeTrackedGeneration(ctx, prepared = null) {
    const { userId, workspaceId = '', mode, payload } = ctx
    const idempotencyKey = String(payload.idempotencyKey || '').trim() || generateSortableId('idem')
    const cacheKey = JSON.stringify([workspaceId, userId, payload.projectId || '', mode, idempotencyKey])
    let jobId = ctx.jobId || ''
    if (!jobId) {
      if (inFlight.has(cacheKey)) return { ...await inFlight.get(cacheKey), deduped: true }
      if (ctx.billingSource === 'platform') {
        // Synchronous paid API and arena slots also need a retrievable result.
        const { job, created } = studioDb.createOrReusePersistentJob({ userId, workspaceId, mode, idempotencyKey, projectId: payload.projectId })
        if (!created) {
          if (job.status === 'succeeded' && job.result) return { ...(receiptStore ? await receiptStore.loadReceipt(job.result) : job.result), deduped: true }
          throw Object.assign(new Error(job.error || '原任务正在处理中，请查询原任务。'), { status: 409, code: job.errorCode })
        }
        jobId = job.jobId
      } else {
        const cached = completed.get(cacheKey)
        if (cached && Date.now() - cached.at < 3600_000) return { ...cached.outcome, deduped: true }
      }
    }
    try {
      const plan = prepared || prepareGeneration(ctx)
      const controller = new AbortController()
      const { signal } = controller
      if (jobId) {
        const job = studioDb.updatePersistentJob(jobId, { status: 'running', stage: '生成处理中' })
        if (job?.status !== 'running') throw Object.assign(new Error(job?.error || '任务已结束。'), { code: job?.errorCode, status: 409 })
        controllers.set(jobId, controller)
      }
      const task = run(ctx, plan, idempotencyKey, jobId, signal)
      inFlight.set(cacheKey, task)
      const outcome = await task
      if (!jobId && payload.idempotencyKey) {
        if (completed.size >= 120) completed.delete(completed.keys().next().value)
        completed.set(cacheKey, { at: Date.now(), outcome })
      }
      return outcome
    } catch (error) {
      if (jobId) studioDb.updatePersistentJob(jobId, {
        status: 'failed', stage: '已失败', error: error.message || '生成失败', errorCode: error.code || '',
      })
      throw error
    } finally {
      controllers.delete(jobId)
      inFlight.delete(cacheKey)
    }
  }

  return { computePricingMatrix, prepareGeneration, prepareComparison, executeTrackedGeneration, cancelGeneration }
}
