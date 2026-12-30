import { captureVersions, versionKey } from '../../shared/commerce-versions.mjs'
import { referencePhotos, shotPrompt } from '../../shared/commerce-prompts.mjs'
export { referencePhotos, shotPrompt }
import { freezeRun } from '../../shared/commerce-orders.mjs'
import {
  shots,
  beginAttempt,
  updateResult,
  recipe,
  isEdit,
  canRecompose,
  aiEdge,
  matchingSource,
} from '../../shared/commerce.mjs'
import { getModelCapabilities, validateSize } from '../../shared/model-capabilities.mjs'
import { requestQuote, estimateGeneration, prepareHistoryResults, confirmedCharges } from '../generationReceipt.mjs'
import { executeCloudflareSafeImageJob, readJob } from '../api.js'
import { followJob } from '../jobRecovery.mjs'
import { prepareSubject, makeMaster } from './imaging.js'
import { readImage } from '../imageDelivery.js'

function requestParams({ service, model }, edge) {
  const caps = getModelCapabilities(model.capabilityModel || model.model, service?.customModels)
  return {
    ...model,
    size: `${edge}x${edge}`,
    quality: caps.qualities.includes('high') ? 'high' : caps.defaultQuality,
    n: 1,
  }
}
export function planCost(list, context) {
  const requests = list.filter((t) => t.ai).map((task) => requestParams(context, task.edge))
  if (!requests.length) return '本地处理 · 不扣算力'
  const quote = estimateGeneration(context.pricing, requests, context.rates)
  if (!quote) return null
  return quote.label || `${requests.length} 次模型调用 · 供应商另计费`
}
export function modelProblem(list, { service, model, saas }) {
  const id = model.capabilityModel || model.model
  const caps = getModelCapabilities(id, service?.customModels)
  if (list.some((t) => t.ai === 'edit') && (service?.localModelId || !caps.features?.edit))
    return saas ? '暂不支持参考图编辑，请改用原图合成' : 'AI 直出或穿搭需要支持参考图编辑的模型，请切换模型或改用原图合成'
  if (list.some((t) => t.k === 'alpha' && t.ai) && !caps.transparent)
    return saas ? '暂不支持生成透明背景，请改用本地透明底图' : '当前模型不支持透明背景，请切换模型，或改用本地透明底图'
  if (
    list.some((t) => t.ai && t.edge === 2048) &&
    (service?.localModelId || validateSize(id, '2048x2048', service?.customModels))
  )
    return saas ? '暂不支持 2K 方图，请改为 1K' : '当前模型预设不支持 2K 方图，请改为 1K 或切换模型'
  return ''
}
// Only read the original plate. A missing/expired result must never fall back to POST.
export async function recompose(c, p, k, projectId) {
  if (!canRecompose(p, k, c.style)) throw Error('请保持原模型尺寸、主图和风格，再复用原底片')
  const original = p.results[k],
    jobId = original.receipt.jobId
  const job = await readJob(`/api/jobs/${encodeURIComponent(jobId)}`)
  const plate = job.result?.images?.[0]?.dataUrl
  if (
    job.status !== 'succeeded' ||
    job.jobId !== jobId ||
    job.idempotencyKey !== original.attempt ||
    job.mode !== 'generate' ||
    job.projectId !== projectId ||
    !plate?.startsWith('data:image/png;base64,')
  )
    throw Error('找不到匹配的背景底片，保留原图，未调用模型')
  const master = await makeMaster(p, k, await prepareSubject(p, k), plate)
  return updateResult(c, p.id, k, {
    ...master,
    model: original.model,
    attempt: original.attempt,
    receipt: original.receipt,
    batchId: original.batchId,
    reused: true,
    createdAt: new Date().toISOString(),
    recipe: recipe(p, k, c.style),
    state: 'review',
    ...captureVersions(original),
    versionId: crypto.randomUUID(),
    parentVersionId: versionKey(original),
    prompt: original.prompt,
    refIds: original.refIds,
  })
}
function evidence(p, k, style, context) {
  const refs = isEdit(p, k) ? referencePhotos(p, context, k) : []
  return { prompt: shotPrompt(p, k, style, refs), refIds: refs.map((f) => f.id) }
}
async function send(p, k, style, context, attempt, batch, onStage) {
  const { service, pricing, projectId, model } = context
  const params = requestParams(context, aiEdge(p))
  const refs = isEdit(p, k) ? referencePhotos(p, context, k) : []
  const body = {
    ...requestQuote(pricing, params),
    projectId,
    ...(p.catalog && {catalogProduct: {...p.catalog,sku:p.sku}}),
    commerceBatch: batch,
    idempotencyKey: attempt,
    size: params.size,
    quality: params.quality,
    n: 1,
    prompt: shotPrompt(p, k, style, refs),
    background: k === 'alpha' ? 'transparent' : 'opaque',
  }
  if (isEdit(p, k)) {
    const caps = getModelCapabilities(model.capabilityModel || model.model, service?.customModels)
    if (service?.localModelId || !caps.features?.edit) throw Error('请先在工作台选择支持参考图编辑的模型')
    body.workflow = 'redesign'
    body.images = []
    for (const photo of refs) {
      const { canvas } = await readImage(photo.src)
      body.images.push({ name: `product-${photo.view}.png`, type: 'image/png', dataUrl: canvas.toDataURL('image/png') })
    }
    body.image = body.images[0]
  }
  return executeCloudflareSafeImageJob(isEdit(p, k) ? 'edit' : 'generate', body, { onStage, persistent: true })
}

// Only the user initiates a new attempt. Checkpoint its identity before any billable request.
export async function runProduction(initial, list, context, { save, stage, stopped, recover = false }) {
  const settled = []
  let c = initial,
    done = 0,
    failed = 0
  if (!recover && list.length > 1) {
    c = { ...initial, run: freezeRun(initial, list) }
    await save(c)
  }
  for (const task of list) {
    if (stopped()) break
    const { id, k, ai } = task,
      p = c.items.find((row) => row.id === id)
    const old = p.results[k]
    if (!recover && ai && p.localOnly) throw Error('经济模式不调用 AI，请先切换生产方式')
    if (task.issue && !recover) throw Error(`${p.sku} · ${task.issue}`)
    const original = recover && matchingSource(p, k, c.style)
    if (recover && (!ai || old?.state !== 'uncertain' || !original))
      throw Error('请先恢复提交时的素材和风格，再找回原任务')
    const attempt = recover ? old.attempt : crypto.randomUUID()
    const message = (text) => stage(`${done + failed + 1}/${list.length} · ${p.sku} · ${shots[k].name} · ${text}`)
    message('准备素材')
    if (!recover) c = beginAttempt(c, id, k, attempt, list.length > 1 ? c.run.id : attempt)
    const pending = c.items.find((row) => row.id === id).results[k]
    if (ai && !recover) {
      Object.assign(pending, evidence(p, k, c.style, context))
      c = updateResult(c, id, k, { ...pending, model: context.model.model })
      try {
        await save(c)
      } catch (error) {
        // No request was submitted. Do not strand the row in a running state.
        await save(updateResult(c, id, k, { ...pending, state: 'failed', error: '提交前保存失败，尚未调用模型' }))
        throw error
      }
    }
    let result,
      receipt,
      received = false,
      prepared = false
    try {
      const input = await prepareSubject(p, k, original || undefined)
      prepared = true
      let afterUrl
      if (ai) {
        message(recover ? '查找原任务' : '等待模型')
        const payload = recover
          ? await followJob({ key: attempt, projectId: context.projectId, read: readJob, onStage: message })
          : await send(p, k, c.style, context, attempt, list.length > 1, message)
        received = true
        const delivery = await prepareHistoryResults(payload, 1, async (img) => {
          if (!img.dataUrl?.startsWith('data:image/png;base64,')) throw Error('模型返回内容无效')
          return { afterUrl: img.dataUrl }
        })
        afterUrl = delivery.results[0].afterUrl
        receipt = delivery.receipt
      }
      message('制作母图')
      const master = await makeMaster(p, k, input, afterUrl)
      result = {
        ...pending,
        ...master,
        ...(recover ? { sourceId: original.id } : {}),
        state: 'review',
        receipt,
        error: '',
        model: ai ? pending.model || context.model.model : undefined,
        createdAt: new Date().toISOString(),
      }
      done++
    } catch (error) {
      // A decoded but opaque PNG is a known bad delivery, not a missing job.
      const invalidAlpha = error.code === 'INVALID_ALPHA' && !!receipt
      const uncertain =
        !invalidAlpha &&
        ai &&
        ((recover && !prepared) ||
          received ||
          ['JOB_UNCONFIRMED', 'RECONCILIATION_REQUIRED'].includes(error.code) ||
          error.name === 'TimeoutError')
      result = {
        ...pending,
        model: pending.model || context.model.model,
        state: uncertain ? 'uncertain' : 'failed',
        ...(invalidAlpha ? { receipt: { ...receipt, savedCount: 0, partial: true } } : {}),
        error: String(error.message).slice(0, 500),
      }
      failed++
    } finally {
      // A delivered but unusable transparency result can still be billed. Recovery is never a new charge.
      if (receipt && !recover) settled.push({ receipt })
      if (ai) context.refresh?.()
    }
    c = updateResult(c, id, k, result)
    await save(c)
    if (result.state === 'uncertain') break
  }
  return {
    done,
    failed,
    left: list.length - done - failed,
    charges: confirmedCharges(settled, '已返回结果实扣'),
  }
}

// Checkpoint before admission. A missing response is not proof of a failed submission.
export async function hostBatch(initial, list, context, save, submit) {
  const { projectId, model, pricing } = context
  if (!context.saas || pricing?.billingSource !== 'platform' || context.access?.shared)
    throw Error('仅支持个人项目中的平台模型')
  let c = initial
  const batchId = crypto.randomUUID()
  const rows = list.map(({ id, k, edge }) => {
    const attempt = crypto.randomUUID()
    const { expectedMaxTotalMicros } = requestQuote(pricing, requestParams(context, edge))
    c = beginAttempt(c, id, k, attempt, batchId)
    const p = c.items.find((row) => row.id === id),
      current = p.results[k]
    c = updateResult(c, id, k, {
      ...current,
      ...evidence(p, k, c.style, context),
      state: 'uncertain',
      cloud: true,
      model: model.model,
      error: '待同步云端任务，请勿重复生产',
    })
    return { id, k, attempt, expectedMaxTotalMicros }
  })
  await save(c)
  const response = await submit('/api/commerce/batches', {
    projectId,
    orderId: c.orderId || 'original',
    model: model.model,
    rows,
    expectedMaxTotalMicros: rows.reduce((sum, r) => sum + r.expectedMaxTotalMicros, 0),
  })
  if (!rows.every((r) => response.jobs?.some((j) => j.idempotencyKey === r.attempt && j.jobId)))
    throw Error('未能确认全部任务，请同步原任务，不要重复提交')
}
