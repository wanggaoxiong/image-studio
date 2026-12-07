import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertSafeOutboundUrl, safeUpstreamFetch } from '../lib/ssrf-guard.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const sharedDir = existsSync(path.join(__dirname, '../shared/provider-registry.mjs'))
  ? new URL('../shared/', import.meta.url)
  : new URL('../../web/shared/', import.meta.url)

const { sanitizeExtraParams } = await import(new URL('provider-registry.mjs', sharedDir).href)
const { getModelCapabilities, parseDimensions } = await import(new URL('model-capabilities.mjs', sharedDir).href)

const DEFAULT_PREVIEW_IMAGE_API_VERSION = '2025-04-01-preview'
const MAX_EDIT_INPUT_IMAGES = 48

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function formatFetchFailure(error) {
  const causeMessage =
    error?.cause && typeof error.cause === 'object' && 'message' in error.cause
      ? String(error.cause.message || '').trim()
      : ''
  return [error?.message, causeMessage].filter(Boolean).join(' | ') || 'fetch failed'
}

function isTransientFetchFailure(detail) {
  const normalized = String(detail || '').toLowerCase()
  return Boolean(
    normalized && (
      normalized.includes('econnaborted') ||
      normalized.includes('econnreset') ||
      normalized.includes('socket hang up') ||
      normalized.includes('other side closed') ||
      normalized.includes('terminated') ||
      normalized.includes('timeout') ||
      normalized.includes('fetch failed')
    ),
  )
}

function shouldRetryMultipartResponse(response, data) {
  if (!response || response.ok) return false
  const message = JSON.stringify(data || {}).toLowerCase()
  if (
    message.includes('content_filter') ||
    message.includes('content policy') ||
    message.includes('safety system') ||
    message.includes('responsible ai')
  ) {
    return false
  }
  return response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500
}

export function dataUrlToBuffer(dataUrl) {
  const match = /^data:(.+?);base64,(.+)$/.exec(dataUrl || '')
  if (!match) {
    throw Object.assign(new Error('图片内容格式无效，请重新上传'), { status: 400 })
  }
  return {
    mimeType: match[1],
    base64: match[2],
    buffer: Buffer.from(match[2], 'base64'),
  }
}

export function normalizeMultipartImages(payload) {
  const candidates = Array.isArray(payload.images) && payload.images.length
    ? payload.images
    : payload.image
      ? [payload.image]
      : []
  const deduped = []
  const seen = new Set()
  for (const image of candidates) {
    if (!image?.dataUrl) continue
    const fingerprint = `${image.type || 'image/png'}::${image.dataUrl}`
    if (seen.has(fingerprint)) continue
    seen.add(fingerprint)
    deduped.push(image)
  }
  if (!deduped.length) {
    throw Object.assign(new Error('至少需要上传一张编辑图片'), { status: 400 })
  }
  if (deduped.length > MAX_EDIT_INPUT_IMAGES) {
    throw Object.assign(new Error(`当前一次最多支持 ${MAX_EDIT_INPUT_IMAGES} 张输入图片，请减少参考图后重试。`), { status: 400 })
  }
  return deduped
}

export function normalizeProviderImages(payload) {
  if (!payload || typeof payload !== 'object') return []
  const candidates = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.images)
      ? payload.images
      : Array.isArray(payload.output)
        ? payload.output
        : payload.result?.sample
          ? [{ url: payload.result.sample }]
          : typeof payload.image === 'string'
            ? [{ b64_json: payload.image }]
            : []

  return candidates
    .map((item) => {
      if (typeof item === 'string') {
        return item.startsWith('data:image/') || item.startsWith('http')
          ? (item.startsWith('data:') ? { dataUrl: item, revisedPrompt: '' } : { url: item, revisedPrompt: '' })
          : { dataUrl: `data:image/png;base64,${item}`, revisedPrompt: '' }
      }
      if (typeof item?.b64_json === 'string') {
        return {
          dataUrl: item.b64_json.startsWith('data:') ? item.b64_json : `data:image/png;base64,${item.b64_json}`,
          revisedPrompt: item.revised_prompt || item.revisedPrompt || '',
        }
      }
      if (typeof item?.base64 === 'string') {
        return {
          dataUrl: item.base64.startsWith('data:') ? item.base64 : `data:image/png;base64,${item.base64}`,
          revisedPrompt: item.revised_prompt || '',
        }
      }
      if (typeof item?.url === 'string') {
        return {
          url: item.url,
          revisedPrompt: item.revised_prompt || item.revisedPrompt || '',
        }
      }
      return null
    })
    .filter(Boolean)
}

function sanitizeTraceHeaders(traceHeaders) {
  if (!traceHeaders || typeof traceHeaders !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(traceHeaders)) {
    if (!/^x-[a-z0-9-]+$/i.test(k)) continue
    const clean = String(v ?? '').replace(/[\r\n]/g, '').trim().slice(0, 120)
    if (clean) out[k] = clean
  }
  return out
}

export function classifyUpstreamError(statusCode, data = {}, fallbackMessage = '') {
  const code = String(
    data?.error?.innererror?.code ||
    data?.error?.code ||
    data?.code ||
    '',
  ).trim()
  const serialized = `${code} ${fallbackMessage} ${JSON.stringify(data || {})}`.toLowerCase()
  const isContentFilter = (
    serialized.includes('content_filter') ||
    serialized.includes('responsibleaipolicyviolation') ||
    serialized.includes('content policy') ||
    serialized.includes('safety system') ||
    serialized.includes('content moderated') ||
    serialized.includes('request moderated')
  )
  if (isContentFilter) {
    return {
      upstreamStatus: Number(statusCode) || 400,
      statusCategory: 'content_filter',
      upstreamErrorCode: code || 'AZURE_CONTENT_FILTER',
      retryableFailover: false,
    }
  }
  if (Number(statusCode) === 429) {
    return {
      upstreamStatus: 429,
      statusCategory: 'rate_limit_429',
      upstreamErrorCode: code || 'HTTP_429_RATE_LIMIT',
      retryableFailover: true,
    }
  }
  if (Number(statusCode) >= 500 || Number(statusCode) === 408 || Number(statusCode) === 425) {
    return {
      upstreamStatus: Number(statusCode),
      statusCategory: 'upstream_error',
      upstreamErrorCode: code || `HTTP_${statusCode}`,
      retryableFailover: true,
    }
  }
  return {
    upstreamStatus: Number(statusCode) || 400,
    statusCategory: 'client_or_config_error',
    upstreamErrorCode: code || `HTTP_${Number(statusCode) || 400}`,
    retryableFailover: false,
  }
}

function createUpstreamHttpError(providerLabel, response, data) {
  const message = data?.error?.message || data?.message || data?.detail || data?.raw || `${providerLabel} 请求失败: ${response.status}`
  const meta = classifyUpstreamError(response.status, data, message)
  return Object.assign(new Error(message), {
    ...meta,
    status: meta.statusCategory === 'content_filter' ? 422 : (response.status === 429 ? 429 : 502),
  })
}

export function buildAuthHeaders(runtimeConfig) {
  const apiKey = String(runtimeConfig?.apiKey || '').trim()
  if (!apiKey) {
    throw Object.assign(new Error('未检测到模型 API Key，请先在连接设置中填写。'), { status: 400 })
  }
  const provider = String(runtimeConfig.provider || 'azure-openai').trim()
  const authMode = String(runtimeConfig.authHeader || '').trim()
  const trace = sanitizeTraceHeaders(runtimeConfig.traceHeaders)

  if (provider === 'bfl-flux' || authMode.toLowerCase() === 'x-key') {
    return { ...trace, 'x-key': apiKey }
  }
  if (provider === 'openai' || authMode.toLowerCase() === 'bearer') {
    return { ...trace, Authorization: `Bearer ${apiKey}` }
  }
  if (authMode && !['api-key', 'bearer', 'x-key'].includes(authMode.toLowerCase())) {
    if (!/^[a-zA-Z0-9-]+$/.test(authMode)) {
      throw Object.assign(new Error('自定义鉴权请求头名称包含非法字符。'), { status: 400 })
    }
    return { ...trace, [authMode]: apiKey }
  }
  return { ...trace, 'api-key': apiKey }
}

function buildStandardEndpoint(pathname, runtimeConfig) {
  const baseUrl = String(runtimeConfig.baseUrl || '').trim().replace(/\/+$/, '')
  const url = new URL(`${baseUrl}${pathname}`)
  const isV1 = /\/v1\/?$/.test(baseUrl)
  if (runtimeConfig.apiVersion && !isV1) {
    url.searchParams.set('api-version', runtimeConfig.apiVersion)
  }
  return url
}

function buildAzurePreviewDeploymentEndpoint(pathname, runtimeConfig) {
  const baseUrl = String(runtimeConfig.baseUrl || '').trim().replace(/\/+$/, '')
  const openaiIndex = baseUrl.indexOf('/openai/')
  const root = openaiIndex >= 0 ? baseUrl.slice(0, openaiIndex) : baseUrl
  const apiVersion = runtimeConfig.apiVersion || DEFAULT_PREVIEW_IMAGE_API_VERSION
  return new URL(
    `${root}/openai/deployments/${encodeURIComponent(runtimeConfig.model)}${pathname}?api-version=${encodeURIComponent(apiVersion)}`,
  )
}

function mergeSafeExtraParams(runtimeConfig, payload) {
  return {
    ...sanitizeExtraParams(runtimeConfig?.extraParams),
    ...sanitizeExtraParams(payload?.extraParams),
  }
}

async function parseJsonOrThrow(response, providerLabel) {
  const contentType = String(response.headers.get('content-type') || '').toLowerCase()
  const text = await response.text()
  if (contentType.includes('text/html') || /^\s*<!doctype html/i.test(text) || /^\s*<html/i.test(text)) {
    throw new Error(`${providerLabel} 返回了 HTML 页面而非 JSON 数据，请检查 Endpoint 是否正确。`)
  }
  let data
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }
  return data
}

// --- Adapter 1: Azure OpenAI / OpenAI Direct / Custom OpenAI-Compatible ---
async function runOpenAiCompatibleGenerate(runtimeConfig, payload, options = {}) {
  const extraParams = mergeSafeExtraParams(runtimeConfig, payload)
  const providerLabel = runtimeConfig.provider === 'openai' ? 'OpenAI' : runtimeConfig.provider === 'custom-openai' ? '自定义模型' : 'Azure'
  const endpoint = buildStandardEndpoint('/images/generations', runtimeConfig)
  const requestBody = {
    model: runtimeConfig.model,
    prompt: payload.prompt,
    size: payload.size || '1024x1024',
    quality: payload.quality || 'auto',
    background: payload.background || 'auto',
    n: payload.n || 1,
    output_format: 'png',
    ...extraParams,
  }
  const response = await safeUpstreamFetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(runtimeConfig),
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(options.timeoutMs || 180000),
  }, { ...options, allowQuery: Boolean(endpoint.search) })

  const data = await parseJsonOrThrow(response, providerLabel)
  if (!response.ok) {
    throw createUpstreamHttpError(providerLabel, response, data)
  }
  return {
    images: normalizeProviderImages(data),
    usage: data?.usage || null,
  }
}

function shouldTryAlternateAzureEdit(runtimeConfig, response, data) {
  if (runtimeConfig.capabilityModel !== 'gpt-image-2') return false
  if (!/\/openai\/v1\/?$/.test(String(runtimeConfig.baseUrl || ''))) return false
  if (!response || response.ok) return false
  const message = JSON.stringify(data || {}).toLowerCase()
  if (message.includes('content_filter') || message.includes('content policy') || message.includes('safety system') || message.includes('responsible ai')) {
    return false
  }
  return (
    response.status >= 500 ||
    response.status === 400 ||
    response.status === 404 ||
    message.includes('resource not found') ||
    message.includes('not found') ||
    message.includes('unsupported') ||
    message.includes('invalid') ||
    message.includes('unknown') ||
    message.includes('route')
  )
}

async function runOpenAiCompatibleEdit(runtimeConfig, payload, options = {}) {
  const providerLabel = runtimeConfig.provider === 'openai' ? 'OpenAI' : runtimeConfig.provider === 'custom-openai' ? '自定义模型' : 'Azure'
  const extraParams = mergeSafeExtraParams(runtimeConfig, payload)
  const images = normalizeMultipartImages(payload)
  const resolvedQuality = String(payload.quality || getModelCapabilities(runtimeConfig.capabilityModel, runtimeConfig.customModels).defaultQuality).trim()

  const buildForm = (omitModel = false) => {
    const form = new FormData()
    if (!omitModel) form.set('model', runtimeConfig.model)
    form.set('prompt', payload.prompt)
    form.set('size', payload.size || '1024x1024')
    form.set('quality', resolvedQuality)
    form.set('n', String(payload.n || 1))
    form.set('output_format', payload.outputFormat || 'png')
    if (payload.background) form.set('background', payload.background)
    if (runtimeConfig.capabilityModel === 'gpt-image-1.5') {
      form.set('input_fidelity', payload.inputFidelity || 'high')
    }
    for (const [k, v] of Object.entries(extraParams)) {
      if (v !== undefined && v !== null) {
        form.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
      }
    }
    const imageFieldName = images.length > 1 ? 'image[]' : 'image'
    images.forEach((image, index) => {
      const source = dataUrlToBuffer(image.dataUrl)
      form.append(
        imageFieldName,
        new File([source.buffer], image.name || `upload-${index + 1}.png`, {
          type: image.type || source.mimeType || 'image/png',
        }),
      )
    })
    if (payload.mask?.dataUrl) {
      const mask = dataUrlToBuffer(payload.mask.dataUrl)
      form.append(
        'mask',
        new File([mask.buffer], payload.mask.name || 'mask.png', {
          type: payload.mask.type || mask.mimeType || 'image/png',
        }),
      )
    }
    return form
  }

  const isGptImage2OnAzureV1 =
    runtimeConfig.capabilityModel === 'gpt-image-2' &&
    /\/openai\/v1\/?$/.test(String(runtimeConfig.baseUrl || ''))

  const attempts = isGptImage2OnAzureV1
    ? [
        { endpoint: buildAzurePreviewDeploymentEndpoint('/images/edits', runtimeConfig), omitModel: true },
        { endpoint: buildStandardEndpoint('/images/edits', runtimeConfig), omitModel: false },
      ]
    : [{ endpoint: buildStandardEndpoint('/images/edits', runtimeConfig), omitModel: false }]

  let lastData = {}
  let lastStatus = 500
  for (let idx = 0; idx < attempts.length; idx += 1) {
    const attempt = attempts[idx]
    const maxRetries = runtimeConfig.capabilityModel === 'gpt-image-2' ? 2 : 0
    let switchEndpoint = false

    for (let retry = 0; retry <= maxRetries; retry += 1) {
      let response
      try {
        response = await safeUpstreamFetch(attempt.endpoint, {
          method: 'POST',
          headers: {
            ...buildAuthHeaders(runtimeConfig),
            connection: 'close',
          },
          body: buildForm(attempt.omitModel),
          signal: AbortSignal.timeout(options.timeoutMs || 180000),
        }, { ...options, allowQuery: Boolean(attempt.endpoint.search) })
      } catch (error) {
        const detail = formatFetchFailure(error)
        if (retry < maxRetries && isTransientFetchFailure(detail)) {
          await wait(1500 * (retry + 1))
          continue
        }
        if (idx < attempts.length - 1) {
          switchEndpoint = true
          break
        }
        throw Object.assign(new Error(`${providerLabel} 请求失败: ${detail}`), {
          upstreamStatus: 0,
          statusCategory: 'upstream_error',
          upstreamErrorCode: 'NETWORK_ERROR',
          retryableFailover: true,
        })
      }

      const data = await parseJsonOrThrow(response, providerLabel)
      lastData = data
      lastStatus = response.status
      if (response.ok) {
        return {
          images: normalizeProviderImages(data),
          usage: data?.usage || null,
        }
      }
      if (retry < maxRetries && shouldRetryMultipartResponse(response, data)) {
        await wait(1500 * (retry + 1))
        continue
      }
      if (idx < attempts.length - 1 && shouldTryAlternateAzureEdit(runtimeConfig, response, data)) {
        switchEndpoint = true
        break
      }
      throw createUpstreamHttpError(providerLabel, response, data)
    }
    if (!switchEndpoint) break
  }

  throw createUpstreamHttpError(providerLabel, { status: lastStatus }, lastData)
}

// --- Adapter 2: Microsoft MAI Image ---
async function runMaiImage(mode, runtimeConfig, payload, options = {}) {
  const extraParams = mergeSafeExtraParams(runtimeConfig, payload)
  const pathname = mode === 'edit' ? '/images/edits' : '/images/generations'
  const endpoint = buildStandardEndpoint(pathname, runtimeConfig)
  const dims = parseDimensions(payload.size) || { width: 1024, height: 1024 }
  const body = {
    model: runtimeConfig.model || 'mai-image-1',
    prompt: payload.prompt,
    size: `${dims.width}x${dims.height}`,
    width: dims.width,
    height: dims.height,
    quality: payload.quality || 'auto',
    n: payload.n || 1,
    output_format: 'png',
    ...extraParams,
  }
  if (mode === 'edit') {
    const images = normalizeMultipartImages(payload)
    body.image = dataUrlToBuffer(images[0].dataUrl).base64
    if (payload.mask?.dataUrl) {
      body.mask = dataUrlToBuffer(payload.mask.dataUrl).base64
    }
  }
  const response = await safeUpstreamFetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(runtimeConfig),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs || 180000),
  }, { ...options, allowQuery: Boolean(endpoint.search) })

  const data = await parseJsonOrThrow(response, 'Microsoft MAI Image')
  if (!response.ok) {
    throw createUpstreamHttpError('MAI Image', response, data)
  }
  return {
    images: normalizeProviderImages(data),
    usage: data?.usage || null,
  }
}

// --- Adapter 3: Black Forest Labs FLUX (Sync + Async 202 Bounded Polling) ---
async function materializeFluxSample(sample, runtimeConfig, options = {}) {
  if (typeof sample !== 'string' || !sample) return null
  if (sample.startsWith('data:image/')) return { dataUrl: sample, revisedPrompt: '' }
  if (!/^https?:\/\//i.test(sample)) {
    return { dataUrl: `data:image/png;base64,${sample}`, revisedPrompt: '' }
  }
  // Fetch remote FLUX sample URL on server side (with SSRF protection) so browser gets safe base64 dataUrl.
  const res = await safeUpstreamFetch(sample, {
    method: 'GET',
    signal: AbortSignal.timeout(options.timeoutMs || 60000),
  }, { ...options, allowQuery: true })
  if (!res.ok) throw new Error(`FLUX 结果图拉取失败: ${res.status}`)
  const mime = String(res.headers.get('content-type') || 'image/png').split(';')[0].trim() || 'image/png'
  const buf = Buffer.from(await res.arrayBuffer())
  return {
    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    revisedPrompt: '',
  }
}

async function runBflFlux(mode, runtimeConfig, payload, options = {}) {
  const extraParams = mergeSafeExtraParams(runtimeConfig, payload)
  const baseUrl = String(runtimeConfig.baseUrl || '').trim().replace(/\/+$/, '')
  const modelSlug = String(runtimeConfig.model || 'flux-1.1-pro').trim().replace(/^\/+/, '')
  const submitUrl = new URL(`${baseUrl}/${encodeURIComponent(modelSlug)}`)
  const dims = parseDimensions(payload.size) || { width: 1024, height: 1024 }

  const body = {
    prompt: payload.prompt,
    width: dims.width,
    height: dims.height,
    output_format: 'png',
    ...extraParams,
  }
  if (mode === 'edit') {
    const images = normalizeMultipartImages(payload)
    const primaryB64 = dataUrlToBuffer(images[0].dataUrl).base64
    body.image = primaryB64
    body.input_image = primaryB64
    if (payload.mask?.dataUrl) {
      body.mask = dataUrlToBuffer(payload.mask.dataUrl).base64
    }
  }

  const submitRes = await safeUpstreamFetch(submitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(runtimeConfig),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs || 60000),
  }, options)

  const submitData = await parseJsonOrThrow(submitRes, 'BFL FLUX')
  if (!submitRes.ok && submitRes.status !== 202) {
    throw createUpstreamHttpError('FLUX', submitRes, submitData)
  }

  // Immediate synchronous result
  const directImages = normalizeProviderImages(submitData)
  if (directImages.length) {
    const resolved = []
    for (const img of directImages) {
      if (img.dataUrl) resolved.push(img)
      else if (img.url) resolved.push(await materializeFluxSample(img.url, runtimeConfig, options))
    }
    return { images: resolved.filter(Boolean), usage: submitData?.usage || null }
  }

  // Async polling flow (HTTP 202 or { id, polling_url })
  const taskId = String(submitData?.id || '').trim()
  const rawPollUrl = submitData?.polling_url
    ? String(submitData.polling_url).trim()
    : taskId
      ? `${baseUrl}/get_result?id=${encodeURIComponent(taskId)}`
      : ''

  if (!rawPollUrl) {
    throw new Error('FLUX 未返回图像结果或异步轮询地址（polling_url / id）。')
  }

  await assertSafeOutboundUrl(rawPollUrl, { ...options, allowQuery: true })
  const maxPollMs = Number.isFinite(options.maxPollMs) ? Number(options.maxPollMs) : 90_000
  const pollIntervalMs = Number.isFinite(options.pollIntervalMs) ? Number(options.pollIntervalMs) : 1200
  const deadline = Date.now() + maxPollMs

  while (Date.now() <= deadline) {
    const pollRes = await safeUpstreamFetch(rawPollUrl, {
      method: 'GET',
      headers: buildAuthHeaders(runtimeConfig),
      signal: AbortSignal.timeout(15000),
    }, { ...options, allowQuery: true })
    const pollData = await parseJsonOrThrow(pollRes, 'BFL FLUX Poll')
    if (!pollRes.ok && pollRes.status !== 202) {
      throw new Error(pollData?.error?.message || pollData?.detail || `FLUX 轮询失败: ${pollRes.status}`)
    }
    const status = String(pollData?.status || '').toLowerCase()
    if (status === 'ready' || status === 'succeeded' || pollData?.result?.sample) {
      const sample = pollData?.result?.sample || pollData?.output?.[0] || pollData?.data?.[0]?.b64_json
      const item = await materializeFluxSample(sample, runtimeConfig, options)
      if (!item) throw new Error('FLUX 状态已完成，但未包含有效图像载荷。')
      return { images: [item], usage: pollData?.usage || null }
    }
    if (['error', 'failed', 'request moderated', 'content moderated', 'task not found'].includes(status)) {
      const moderated = status.includes('moderated')
      throw Object.assign(new Error(`FLUX 生成被拒绝或失败（${pollData?.status || status}）`), {
        upstreamStatus: moderated ? 422 : 502,
        statusCategory: moderated ? 'content_filter' : 'upstream_error',
        upstreamErrorCode: moderated ? 'FLUX_CONTENT_MODERATED' : 'FLUX_TASK_FAILED',
        retryableFailover: false,
        status: moderated ? 422 : 502,
      })
    }
    if (Date.now() + pollIntervalMs > deadline) break
    await wait(pollIntervalMs)
  }

  throw Object.assign(new Error(`FLUX 异步生成轮询超时（超过 ${Math.round(maxPollMs / 1000)} 秒），请稍后重试。`), { status: 504 })
}

export async function executeProviderGenerate(runtimeConfig, payload, options = {}) {
  const provider = String(runtimeConfig.provider || 'azure-openai').trim()
  if (provider === 'bfl-flux') return runBflFlux('generate', runtimeConfig, payload, options)
  if (provider === 'mai-image') return runMaiImage('generate', runtimeConfig, payload, options)
  return runOpenAiCompatibleGenerate(runtimeConfig, payload, options)
}

export async function executeProviderEdit(runtimeConfig, payload, options = {}) {
  const provider = String(runtimeConfig.provider || 'azure-openai').trim()
  if (provider === 'bfl-flux') return runBflFlux('edit', runtimeConfig, payload, options)
  if (provider === 'mai-image') return runMaiImage('edit', runtimeConfig, payload, options)
  return runOpenAiCompatibleEdit(runtimeConfig, payload, options)
}

/**
 * Real Anti-Fake-200 Connection Probe (`POST /api/config/test`).
 * Zero billable generation calls: probes the read-only models/health endpoint,
 * rejects HTML login pages / malformed payloads / error bodies even on HTTP 200.
 */
export async function probeProviderConnection(runtimeConfig, options = {}) {
  const startedAt = Date.now()
  const baseUrl = String(runtimeConfig.baseUrl || '').trim().replace(/\/+$/, '')
  await assertSafeOutboundUrl(baseUrl, options)
  const headers = buildAuthHeaders(runtimeConfig)
  const provider = String(runtimeConfig.provider || 'azure-openai').trim()

  const probeUrl = buildStandardEndpoint(provider === 'bfl-flux' ? '/models' : '/models', runtimeConfig)
  let response
  try {
    response = await safeUpstreamFetch(probeUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(options.timeoutMs || 12000),
    }, { ...options, allowQuery: Boolean(probeUrl.search) })
  } catch (error) {
    throw Object.assign(new Error(`连接探测失败：${formatFetchFailure(error)}`), { status: 502 })
  }

  const latencyMs = Date.now() - startedAt
  if (response.status === 401 || response.status === 403) {
    throw Object.assign(new Error(`鉴权未通过 (${response.status})：请核对 API Key 与资源权限。`), { status: 400 })
  }

  const data = await parseJsonOrThrow(response, provider)
  if (!response.ok) {
    throw Object.assign(
      new Error(data?.error?.message || data?.detail || data?.raw || `上游探测返回 HTTP ${response.status}`),
      { status: 400 },
    )
  }

  // Anti-Fake-200: must be a non-empty JSON object without an error envelope,
  // and must carry a recognizable API schema field (`data`, `models`, `object`, `ok`, or `status`).
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.error) {
    throw Object.assign(
      new Error(data?.error?.message || '上游虽返回 HTTP 200，但响应体非有效模型服务 JSON 结构（疑似网关拦截页）。'),
      { status: 400 },
    )
  }
  const hasValidShape =
    Array.isArray(data.data) ||
    Array.isArray(data.models) ||
    data.object === 'list' ||
    data.ok === true ||
    typeof data.status === 'string'

  if (!hasValidShape) {
    throw Object.assign(
      new Error('上游返回 HTTP 200，但缺少模型列表或服务状态字段，无法确认有效连接。'),
      { status: 400 },
    )
  }

  return {
    ok: true,
    verified: true,
    provider,
    model: runtimeConfig.model,
    latencyMs,
    modelCount: Array.isArray(data.data) ? data.data.length : Array.isArray(data.models) ? data.models.length : null,
  }
}
