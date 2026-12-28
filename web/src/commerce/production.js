import { shots, categories, beginAttempt, updateResult, recipe } from '../../shared/commerce.mjs'
import { getModelCapabilities } from '../../shared/model-capabilities.mjs'
import { requestQuote, estimateGeneration, prepareHistoryResults, confirmedCharges } from '../generationReceipt.mjs'
import { executeCloudflareSafeImageJob, readJob } from '../api.js'
import { followJob } from '../jobRecovery.mjs'
import { prepareSubject, makeMaster } from './imaging.js'
import { readImage } from '../imageDelivery.js'

function requestParams({ service, model }) {
  const caps = getModelCapabilities(model.capabilityModel || model.model, service?.customModels)
  return { ...model, size: '1024x1024', quality: caps.qualities.includes('high') ? 'high' : caps.defaultQuality, n: 1 }
}
export function planCost(list, context) {
  const requests = list.filter((t) => t.ai).map(() => requestParams(context))
  if (!requests.length) return '本地处理 · 不扣算力'
  const quote = estimateGeneration(context.pricing, requests, context.rates)
  if (!quote) return null
  return quote.label || `${requests.length} 次模型调用 · 供应商另计费`
}
function prompt(p, k, style) {
  if (k === 'wear')
    return `商业摄影，成年虚拟模特${p.category === 'shoes' ? '穿鞋上脚特写' : '上身穿搭展示'}。参考图均为同一件商品。严格保持原款式、数量、纹理、结构和商标，不添加文字，不虚构配件。商品：${p.name} ${p.color}。风格：${style}`
  return `为${categories[p.category]}商品摄影制作一张空背景底片，${k === 'scene' ? '真实生活环境' : '静物摄影棚'}。${style}。只拍空场景，平视镜头，中央和下方留空，平整承托面，柔和光线。画面内不能出现商品、人物、文字或标志。`
}
async function send(p, k, style, context, attempt, batch, onStage) {
  const { service, pricing, projectId, model } = context
  const params = requestParams(context)
  const body = {
    ...requestQuote(pricing, params),
    projectId,
    commerceBatch: batch,
    idempotencyKey: attempt,
    size: params.size,
    quality: params.quality,
    n: 1,
    prompt: prompt(p, k, style),
    background: 'opaque',
  }
  if (k === 'wear') {
    const caps = getModelCapabilities(model.capabilityModel || model.model, service?.customModels)
    if (service?.localModelId || !caps.features?.edit) throw Error('请先在工作台选择支持参考图编辑的模型')
    const refs = caps.features.multiImageEdit ? p.photos : [p.photos[0]]
    body.workflow = 'redesign'
    body.images = []
    for (const photo of refs) {
      const { canvas } = await readImage(photo.src)
      body.images.push({ name: `product-${photo.view}.png`, type: 'image/png', dataUrl: canvas.toDataURL('image/png') })
    }
    body.image = body.images[0]
  }
  return executeCloudflareSafeImageJob(shots[k].ai, body, { onStage, persistent: true })
}

// Only the user initiates a new attempt. Checkpoint its identity before any billable request.
export async function runProduction(initial, list, context, { save, stage, stopped, recover = false }) {
  const settled = []
  let c = initial,
    done = 0,
    failed = 0
  for (const task of list) {
    if (stopped()) break
    const { id, k, ai } = task,
      p = c.items.find((row) => row.id === id)
    const old = p.results[k]
    if (task.issue && !recover) throw Error(`${p.sku} · ${task.issue}`)
    if (recover && (!ai || old?.state !== 'uncertain' || old.recipe !== recipe(p, k, c.style)))
      throw Error('请先恢复提交时的素材和风格，再找回原任务')
    const attempt = recover ? old.attempt : crypto.randomUUID()
    const message = (text) => stage(`${done + failed + 1}/${list.length} · ${p.sku} · ${shots[k].name} · ${text}`)
    message('准备素材')
    if (!recover) c = beginAttempt(c, id, k, attempt)
    const pending = c.items.find((row) => row.id === id).results[k]
    if (ai && !recover) {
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
      received = false
    try {
      const input = await prepareSubject(p, k)
      let afterUrl, receipt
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
        state: 'review',
        receipt,
        error: '',
        model: ai ? pending.model || context.model.model : undefined,
        createdAt: new Date().toISOString(),
      }
      // Looking up a previous job is not another charge for this batch.
      if (receipt && !recover) settled.push({ receipt })
      done++
    } catch (error) {
      const uncertain =
        ai &&
        (received ||
          ['JOB_UNCONFIRMED', 'RECONCILIATION_REQUIRED'].includes(error.code) ||
          error.name === 'TimeoutError')
      result = {
        ...pending,
        model: pending.model || context.model.model,
        state: uncertain ? 'uncertain' : 'failed',
        error: String(error.message).slice(0, 500),
      }
      failed++
    } finally {
      if (ai) context.refresh?.()
    }
    c = updateResult(c, id, k, result)
    await save(c)
    if (result.state === 'uncertain') break
  }
  return { done, failed, left: list.length - done - failed, charges: confirmedCharges(settled) }
}
