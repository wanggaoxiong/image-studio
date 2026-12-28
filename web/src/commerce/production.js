import { freezeRun } from '../../shared/commerce-orders.mjs'
import {
  shots,
  categories,
  beginAttempt,
  updateResult,
  recipe,
  isEdit,
  looks,
  models,
  views,
  canRecompose,
  aiEdge,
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
export function modelProblem(list, { service, model }) {
  const id = model.capabilityModel || model.model
  const caps = getModelCapabilities(id, service?.customModels)
  if (list.some((t) => t.ai === 'edit') && (service?.localModelId || !caps.features?.edit))
    return 'AI 直出或穿搭需要支持参考图编辑的模型，请切换模型或改用原图合成'
  if (
    list.some((t) => t.ai && t.edge === 2048) &&
    (service?.localModelId || validateSize(id, '2048x2048', service?.customModels))
  )
    return '当前模型预设不支持 2K 方图，请改为 1K 或切换模型'
  return ''
}
export function referencePhotos(p, { model, service }) {
  const caps = getModelCapabilities(model.capabilityModel || model.model, service?.customModels)
  return caps.features?.multiImageEdit ? p.photos : p.photos.slice(0, 1)
}

const details = {
  shoes: '锁定鞋头弧度、鞋面拼片与走线、鞋带孔位、侧标方向、外底厚度和分色。',
  apparel: '锁定领型、袖长、门襟、印花位置和面料质感，褶皱须符合重力。',
  goods: '锁定部件数量、接口位置、长宽比例、表面纹理和材质反光。',
}
const settings = {
  shoes: '低机位，真实路面纹理向远处渐虚，接地阴影紧贴外底受力点，足弓自然留空',
  apparel: '自然采光的衣帽间，衣物自然平铺在干净的木质台面上，完整展示版型',
  goods: '在符合商品实际用途的空间中展示，周边物件提供真实尺度，背景柔和虚化',
}
export function shotPrompt(p, k, style, refs) {
  const stage = k === 'scene' ? '真实生活环境' : '商业静物摄影棚'
  if (!isEdit(p, k))
    return `为${categories[p.category]}商品摄影制作一张空背景底片，${stage}。${style}。只拍空场景，平视镜头，下方 40% 必须为连续平整的承托面，中央留空。不能出现商品、人物、文字或标志。`
  const subject = [p.name, p.color].filter(Boolean).join(' ') || categories[p.category]
  const angles = refs.map((photo, i) => `图${i + 1}：${views[photo.view]}`).join('，')
  const shot =
    k === 'wear'
      ? `虚拟${p.modelType && p.modelType !== 'any' ? models[p.modelType] : '成年模特'}，${looks[p.look || 'default']}。` +
        (p.category === 'shoes'
          ? '上脚特写，主脚鞋头到后跟完整清晰，鞋口贴合脚踝，左右脚结构正确，支撑脚踩实地面。'
          : '穿搭实拍感，衣料随身体自然垂坠，手臂、头发和配饰不遮挡关键设计。')
      : `${stage}。${k === 'scene' ? settings[p.category] : '无缝影棚台面，侧上方大柔光箱勾勒材质，反侧柔和补光'}。` +
        '保留首图商品数量和视角，轮廓完整，四周留白，不出现人物。接触处有柔和短阴影，反射、光向和透视统一，不悬浮、不留白边。'
  return [
    `直接拍成一张方形电商成片，商品是${subject}。${angles}。以图1为主体依据，不照搬原背景。`,
    refs.length > 1 && '其余图片仅补充同款细节，不增加商品数量，不做拼图。',
    shot,
    `保留实物原色、结构和已有标识，不能镜像、虚构配件、添加文案或水印。${details[p.category]}`,
    style.trim() && `系列风格：${style.trim()}`,
    p[`${k}Brief`]?.trim() && `本图拍摄要求（场景与光线优先按此执行，商品保持不变）：${p[`${k}Brief`].trim()}`,
  ]
    .filter(Boolean)
    .join('\n')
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
    reused: true,
    createdAt: new Date().toISOString(),
    recipe: recipe(p, k, c.style),
    state: 'review',
    previous: { ...original, previous: undefined },
  })
}
async function send(p, k, style, context, attempt, batch, onStage) {
  const { service, pricing, projectId, model } = context
  const params = requestParams(context, aiEdge(p))
  const refs = isEdit(p, k) ? referencePhotos(p, context) : []
  const body = {
    ...requestQuote(pricing, params),
    projectId,
    commerceBatch: batch,
    idempotencyKey: attempt,
    size: params.size,
    quality: params.quality,
    n: 1,
    prompt: shotPrompt(p, k, style, refs),
    background: 'opaque',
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
