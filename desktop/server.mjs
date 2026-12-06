import { createServer } from 'node:http'
import { mkdir, readFile, rename, stat, writeFile, realpath } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { URL, fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const sharedPath = existsSync(path.join(__dirname, 'shared/model-capabilities.mjs'))
  ? new URL('./shared/model-capabilities.mjs', import.meta.url)
  : new URL('../web/shared/model-capabilities.mjs', import.meta.url)
const { getModelCapabilities, canonicalModel, validateImageOptions } = await import(sharedPath.href)

const port = Number(process.env.PORT || 8798)
const host = process.env.HOST || '127.0.0.1'
const staticDir =
  process.env.STATIC_DIR || path.resolve(__dirname, '..', 'web', 'dist')
const configPath =
  process.env.CONFIG_PATH || path.resolve(__dirname, '..', '.local', 'image-studio.config.json')
const buildInfoPath =
  process.env.BUILD_INFO_PATH ||
  (existsSync(path.join(__dirname, 'build-info.json'))
    ? path.join(__dirname, 'build-info.json')
    : path.resolve(__dirname, '..', 'build-info.json'))
const packageJsonPath = existsSync(path.join(__dirname, 'package.json'))
  ? path.join(__dirname, 'package.json')
  : path.resolve(__dirname, '..', 'package.json')
const defaultRepository = 'wanggaoxiong/image-studio'
const defaultBaseUrl =
  process.env.AZURE_OPENAI_BASE_URL ||
  ''
const defaultApiKey =
  process.env.AZURE_OPENAI_API_KEY
const defaultModel = process.env.AZURE_OPENAI_IMAGE_MODEL || 'gpt-image-2.5-flare'
const defaultApiVersion = process.env.AZURE_OPENAI_API_VERSION || ''
const defaultPreviewImageApiVersion = '2025-04-01-preview'
const maxEditInputImages = 48
const lockServerConfig = process.env.LOCK_SERVER_CONFIG === '1'
const allowSessionByok = process.env.ALLOW_SESSION_BYOK !== '0'
const studioAccessToken = String(process.env.STUDIO_ACCESS_TOKEN || '').trim()

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(response.allowedOrigin ? {
      'Access-Control-Allow-Origin': response.allowedOrigin,
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,X-Image-Studio-Token,X-Image-New-Token,X-Studio-Access-Token',
      'Vary': 'Origin',
    } : {}),
  })
  response.end(JSON.stringify(payload))
}

function maskSecret(value) {
  if (!value) {
    return ''
  }
  if (value.length <= 8) {
    return `${value.slice(0, 2)}***${value.slice(-2)}`
  }
  return `${value.slice(0, 4)}***${value.slice(-4)}`
}

function normalizeEditableConfig(input = {}) {
  return {
    profileId: String(input.profileId || input.id || '').trim(),
    profileName: String(input.profileName || input.name || '').trim(),
    baseUrl: String(input.baseUrl || '').trim().replace(/\/+$/, ''),
    apiKey: String(input.apiKey || '').trim(),
    model: String(input.model || '').trim() || 'gpt-image-2.5-flare',
    capabilityModel: canonicalModel(input.model || 'gpt-image-2.5-flare') || canonicalModel(input.capabilityModel),
    apiVersion: String(input.apiVersion || '').trim(),
  }
}

function normalizeProfile(input = {}) {
  const normalized = normalizeEditableConfig(input)
  return {
    id: normalized.profileId || crypto.randomUUID(),
    name: normalized.profileName || '默认环境',
    baseUrl: normalized.baseUrl,
    apiKey: normalized.apiKey,
    model: normalized.model,
    capabilityModel: normalized.capabilityModel,
    apiVersion: normalized.apiVersion,
    updatedAt:
      typeof input.updatedAt === 'string' && input.updatedAt
        ? input.updatedAt
        : new Date().toISOString(),
  }
}

function normalizeStoredConfigShape(input = {}) {
  if (Array.isArray(input.profiles)) {
    const profiles = input.profiles
      .map((profile) => normalizeProfile(profile))
      .filter((profile) => profile.baseUrl || profile.apiKey || profile.model)
    return {
      version: 2,
      activeProfileId:
        String(input.activeProfileId || '').trim() || profiles[0]?.id || '',
      profiles,
    }
  }

  if (input.baseUrl || input.apiKey || input.model || input.apiVersion) {
    const legacyProfile = normalizeProfile({
      id: input.profileId || input.id || crypto.randomUUID(),
      name: input.profileName || input.name || '默认环境',
      baseUrl: input.baseUrl,
      apiKey: input.apiKey,
      model: input.model,
      capabilityModel: input.capabilityModel,
      apiVersion: input.apiVersion,
      updatedAt: input.updatedAt,
    })
    return {
      version: 2,
      activeProfileId: legacyProfile.id,
      profiles: [legacyProfile],
    }
  }

  return {
    version: 2,
    activeProfileId: '',
    profiles: [],
  }
}

function getProfileSummary(profile, activeProfileId) {
  return {
    id: profile.id,
    name: profile.name,
    baseUrl: profile.baseUrl,
    model: profile.model,
    capabilityModel: profile.capabilityModel,
    apiVersion: profile.apiVersion || 'v1',
    hasApiKey: Boolean(profile.apiKey),
    maskedApiKey: maskSecret(profile.apiKey),
    updatedAt: profile.updatedAt,
    isActive: profile.id === activeProfileId,
    source: 'saved-config',
  }
}

function getEnvProfile() {
  return {
    id: 'env-default',
    name: '内置默认环境',
    baseUrl: defaultBaseUrl,
    apiKey: defaultApiKey || '',
    model: defaultModel,
    capabilityModel: canonicalModel(defaultModel),
    apiVersion: defaultApiVersion,
    updatedAt: '',
  }
}

function buildExportPayload(stored) {
  const normalized = normalizeStoredConfigShape(stored || {})
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    activeProfileId: normalized.activeProfileId,
    profiles: normalized.profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      baseUrl: profile.baseUrl,
      apiKey: '',
      model: profile.model,
      capabilityModel: profile.capabilityModel,
      apiVersion: profile.apiVersion,
      updatedAt: profile.updatedAt,
    })),
  }
}

function mergeImportedProfiles(currentStored, importedPayload) {
  const current = normalizeStoredConfigShape(currentStored || {})
  const incoming = normalizeStoredConfigShape(importedPayload || {})
  const existingByFingerprint = new Map(
    current.profiles.map((profile) => [
      `${profile.name}::${profile.baseUrl}::${profile.model}`,
      profile,
    ]),
  )

  const mergedProfiles = [...current.profiles]
  const importedIds = new Map()
  for (const imported of incoming.profiles) {
    const fingerprint = `${imported.name}::${imported.baseUrl}::${imported.model}`
    const existing = existingByFingerprint.get(fingerprint)
    if (existing) {
      existing.apiKey = imported.apiKey || existing.apiKey
      importedIds.set(imported.id, existing.id)
      existing.capabilityModel = imported.capabilityModel
      existing.apiVersion = imported.apiVersion
      existing.updatedAt = new Date().toISOString()
      continue
    }
    const next = normalizeProfile({
      ...imported,
      id: crypto.randomUUID(),
      updatedAt: imported.updatedAt || new Date().toISOString(),
    })
    importedIds.set(imported.id, next.id)
    existingByFingerprint.set(fingerprint, next)
    mergedProfiles.push(next)
  }

  return {
    version: 2,
    activeProfileId: importedIds.get(incoming.activeProfileId) || current.activeProfileId || mergedProfiles[0]?.id || '',
    profiles: mergedProfiles,
  }
}

function buildTemplatePayloadFromRuntime(runtimeConfig) {
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    activeProfileId: '',
    profiles: [
      {
        id: '',
        name: runtimeConfig.activeProfileName || '导入环境模板',
        baseUrl: runtimeConfig.baseUrl,
        apiKey: '',
        model: runtimeConfig.model,
        capabilityModel: runtimeConfig.capabilityModel,
        apiVersion: runtimeConfig.apiVersion === 'v1' ? '' : runtimeConfig.apiVersion,
        updatedAt: new Date().toISOString(),
      },
    ],
  }
}

async function readStoredConfig() {
  try {
    const text = await readFile(configPath, 'utf-8')
    return normalizeStoredConfigShape(JSON.parse(text))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw new Error('连接配置读取失败，已保留原文件，请先恢复配置。')
  }
}

async function saveStoredConfig(nextConfig) {
  const normalized = normalizeStoredConfigShape(nextConfig)
  await mkdir(path.dirname(configPath), { recursive: true, mode: 0o700 })
  const tempPath = `${configPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  await writeFile(tempPath, JSON.stringify(normalized, null, 2), { encoding: 'utf8', mode: 0o600 })
  await rename(tempPath, configPath)
  return normalized
}

async function getRuntimeConfig() {
  const stored = await readStoredConfig()
  const activeStoredProfile =
    stored?.profiles?.find((profile) => profile.id === stored.activeProfileId) ||
    stored?.profiles?.[0] ||
    null
  const envProfile = getEnvProfile()
  const effectiveProfile = activeStoredProfile || envProfile
  const profiles = stored?.profiles?.length
    ? stored.profiles.map((profile) => getProfileSummary(profile, stored.activeProfileId))
    : [
        {
          ...getProfileSummary(envProfile, envProfile.id),
          isActive: true,
          source: 'env-default',
        },
      ]

  return {
    baseUrl: effectiveProfile.baseUrl || defaultBaseUrl,
    apiKey: effectiveProfile.apiKey,
    model: effectiveProfile.model || defaultModel,
    capabilityModel: effectiveProfile.capabilityModel || canonicalModel(effectiveProfile.model || defaultModel),
    apiVersion:
      effectiveProfile.apiVersion || defaultApiVersion,
    provider: activeStoredProfile ? 'custom-azure-openai' : 'azure-openai',
    source: activeStoredProfile ? 'saved-config' : 'env-default',
    hasApiKey: Boolean((effectiveProfile.apiKey)),
    maskedApiKey: maskSecret(effectiveProfile.apiKey),
    canEdit: !lockServerConfig,
    allowSessionByok,
    activeProfileId: activeStoredProfile?.id || envProfile.id,
    activeProfileName: activeStoredProfile?.name || envProfile.name,
    profiles,
    requiresSetup: !effectiveProfile.baseUrl || !(effectiveProfile.apiKey),
    configPath,
  }
}

function isPrivateOrReservedIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    if (a >= 224) return true
    return false
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase()
    if (normalized === '::' || normalized === '::1') return true
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) return true
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true
    if (normalized.startsWith('::ffff:')) return true
    return false
  }
  return false
}

function assertSafeEndpointUrl(rawUrl) {
  const value = String(rawUrl || '').trim()
  if (!value) {
    throw Object.assign(new Error('请输入 Azure OpenAI endpoint'), { status: 400 })
  }
  let endpoint
  try {
    endpoint = new URL(value)
  } catch {
    throw Object.assign(new Error('Endpoint URL 格式无效。'), { status: 400 })
  }
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw Object.assign(new Error('Endpoint 不允许嵌入凭据、查询参数或片段。'), { status: 400 })
  }
  const hostname = endpoint.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const allowHttpLoopback = process.env.ALLOW_HTTP_LOOPBACK === '1' && hostname === '127.0.0.1'
  if (endpoint.protocol !== 'https:' && !allowHttpLoopback) {
    throw Object.assign(new Error('Endpoint 必须使用 HTTPS。'), { status: 400 })
  }
  if (!allowHttpLoopback) {
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname === 'metadata' ||
      hostname === 'instance-data' ||
      isPrivateOrReservedIp(hostname)
    ) {
      throw Object.assign(new Error('安全限制：Endpoint 不允许指向本地回环、内网网段或云元数据地址。'), { status: 400 })
    }
  }
  return endpoint
}

function resolveSessionRuntimeOverride(runtimeConfig, sessionConnection) {
  if (!sessionConnection || typeof sessionConnection !== 'object') {
    return runtimeConfig
  }
  if (!allowSessionByok) {
    throw Object.assign(new Error('当前服务端已禁用会话级自定义密钥（BYOK）。'), { status: 403 })
  }
  const normalized = normalizeEditableConfig(sessionConnection)
  assertSafeEndpointUrl(normalized.baseUrl)
  if (!normalized.apiKey) {
    throw Object.assign(new Error('请输入当前会话的 API Key'), { status: 400 })
  }
  if (!normalized.model) {
    throw Object.assign(new Error('请输入当前会话的模型名称'), { status: 400 })
  }
  return {
    ...runtimeConfig,
    baseUrl: normalized.baseUrl,
    apiKey: normalized.apiKey,
    model: normalized.model,
    capabilityModel: normalized.capabilityModel || canonicalModel(normalized.model),
    apiVersion: normalized.apiVersion,
    provider: 'session-byok',
    source: 'session-byok',
  }
}

function getEndpoint(pathname, runtimeConfig) {
  assertSafeEndpointUrl(runtimeConfig.baseUrl)
  const baseUrl = runtimeConfig.baseUrl
  const url = new URL(`${baseUrl}${pathname}`)
  const isV1Endpoint = /\/openai\/v1\/?$/.test(baseUrl)
  if (runtimeConfig.apiVersion && !isV1Endpoint) {
    url.searchParams.set('api-version', runtimeConfig.apiVersion)
  }
  return url
}

function getPreviewDeploymentEndpoint(pathname, runtimeConfig) {
  assertSafeEndpointUrl(runtimeConfig.baseUrl)
  const baseUrl = String(runtimeConfig.baseUrl || '').trim().replace(/\/+$/, '')
  const openaiIndex = baseUrl.indexOf('/openai/')
  const root = openaiIndex >= 0 ? baseUrl.slice(0, openaiIndex) : baseUrl
  const apiVersion = runtimeConfig.apiVersion || defaultPreviewImageApiVersion
  return new URL(
    `${root}/openai/deployments/${encodeURIComponent(runtimeConfig.model)}${pathname}?api-version=${encodeURIComponent(apiVersion)}`,
  )
}

function shouldTryAlternateImageEditEndpoint(runtimeConfig, pathname, response, data) {
  if (pathname !== '/images/edits') {
    return false
  }
  if (runtimeConfig.capabilityModel !== 'gpt-image-2') {
    return false
  }
  if (!/\/openai\/v1\/?$/.test(String(runtimeConfig.baseUrl || ''))) {
    return false
  }
  if (!response || response.ok) {
    return false
  }

  const message = JSON.stringify(data || {}).toLowerCase()
  if (
    message.includes('content_filter') ||
    message.includes('content policy') ||
    message.includes('safety system') ||
    message.includes('responsible ai')
  ) {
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

function dataUrlToBuffer(dataUrl) {
  const match = /^data:(.+?);base64,(.+)$/.exec(dataUrl || '')
  if (!match) {
    throw new Error('图片内容格式无效，请重新上传')
  }
  return {
    mimeType: match[1],
    buffer: Buffer.from(match[2], 'base64'),
  }
}

const maxBodyBytes = Number(process.env.MAX_BODY_BYTES || 128 * 1024 * 1024)
async function readBody(request) {
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > maxBodyBytes) throw Object.assign(new Error('请求内容过大，请减少图片数量或尺寸。'), { status: 413 })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}
async function parseJsonBody(request) {
  try { return JSON.parse((await readBody(request)) || '{}') }
  catch (error) { throw Object.assign(error, { status: error.status || 400 }) }
}
async function parseUrlEncodedBody(request) {
  return Object.fromEntries(new URLSearchParams(await readBody(request)))
}

function sanitizeDownloadFilename(filename, fallback = 'download.bin') {
  const safe = String(filename || fallback)
    .replace(/[/\\?%*:|"<>]/g, '-')
    .trim()
  return safe || fallback
}

function normalizeImages(payload) {
  const images = payload?.data || payload?.output || []
  return images
    .map((item) => {
      if (typeof item?.b64_json === 'string') {
        return {
          dataUrl: `data:image/png;base64,${item.b64_json}`,
          revisedPrompt: item.revised_prompt || '',
        }
      }
      if (typeof item?.url === 'string') {
        return {
          url: item.url,
          revisedPrompt: item.revised_prompt || '',
        }
      }
      return null
    })
    .filter(Boolean)
}

function resolveRequestedBackground(runtimeConfig, requestedBackground) {
  const normalized = String(requestedBackground || 'auto').trim()
  if (!['auto', 'opaque', 'transparent'].includes(normalized)) throw new Error('输出背景参数无效。')
  if (normalized === 'transparent' && !getModelCapabilities(runtimeConfig.capabilityModel).transparent) {
    throw new Error('当前模型不支持透明背景，请选择 GPT Image 2.5 或 GPT Image 1.5。')
  }
  return normalized
}

function normalizeMultipartImages(payload) {
  const candidates = Array.isArray(payload.images) && payload.images.length
    ? payload.images
    : payload.image
      ? [payload.image]
      : []
  const deduped = []
  const seen = new Set()

  for (const image of candidates) {
    if (!image?.dataUrl) {
      continue
    }
    const fingerprint = `${image.type || 'image/png'}::${image.dataUrl}`
    if (seen.has(fingerprint)) {
      continue
    }
    seen.add(fingerprint)
    deduped.push(image)
  }

  if (!deduped.length) {
    throw new Error('至少需要上传一张编辑图片')
  }
  if (deduped.length > maxEditInputImages) {
    throw new Error(`当前一次最多支持 ${maxEditInputImages} 张输入图片，请减少参考图后重试。`)
  }

  return deduped
}

function resolveEditQuality(runtimeConfig, payload) {
  return String(payload.quality || getModelCapabilities(runtimeConfig.capabilityModel).defaultQuality).trim()
}

function logAzureImageResponse(runtimeConfig, pathname, data, endpointOverride = '') {
  if (process.env.DEBUG_AZURE_IMAGE !== '1' || String(runtimeConfig?.model || '').trim() !== 'gpt-image-2') {
    return
  }

  try {
    const endpointUrl = new URL(endpointOverride || getEndpoint(pathname, runtimeConfig).toString())
    const imageCount = Array.isArray(data?.data) ? data.data.length : Array.isArray(data?.output) ? data.output.length : 0
    console.log(
      `[azure-image-debug] model=${runtimeConfig.model} endpoint=${endpointUrl.origin}${endpointUrl.pathname} images=${imageCount} error=${data?.error?.code || 'none'}`,
    )
  } catch (error) {
    console.log(
      `[azure-image-debug] model=${runtimeConfig?.model || ''} summary failed: ${error.message || error}`,
    )
  }
}

function formatFetchFailure(error) {
  const causeMessage =
    error?.cause && typeof error.cause === 'object' && 'message' in error.cause
      ? String(error.cause.message || '').trim()
      : ''
  const detail = [error?.message, causeMessage].filter(Boolean).join(' | ')
  return detail || 'fetch failed'
}

function normalizeImageCount(value) {
  const count = Number.parseInt(String(value ?? '1'), 10)
  if (!Number.isFinite(count) || count < 1) {
    return 1
  }
  return Math.min(10, count)
}

function isTransientFetchFailure(detail) {
  const normalized = String(detail || '').toLowerCase()
  if (!normalized) {
    return false
  }
  return (
    normalized.includes('econnaborted') ||
    normalized.includes('econnreset') ||
    normalized.includes('socket hang up') ||
    normalized.includes('other side closed') ||
    normalized.includes('terminated') ||
    normalized.includes('timeout') ||
    normalized.includes('headers timeout') ||
    normalized.includes('body timeout') ||
    normalized.includes('fetch failed')
  )
}

function shouldRetryMultipartResponse(response, data) {
  if (!response || response.ok) {
    return false
  }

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

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function callAzureJson(pathname, payload, runtimeConfig) {
  if (!runtimeConfig.apiKey) {
    throw new Error('未检测到 Azure API Key，请先在连接设置中填写')
  }
  const response = await fetch(getEndpoint(pathname, runtimeConfig), {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      'api-key': runtimeConfig.apiKey,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(180000),
  })

  const text = await response.text()
  let data
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }

  logAzureImageResponse(runtimeConfig, pathname, data)

  if (!response.ok) {
    throw new Error(data?.error?.message || data?.raw || `Azure 请求失败: ${response.status}`)
  }

  return data
}

async function callAzureMultipart(pathname, payload, runtimeConfig) {
  if (!runtimeConfig.apiKey) {
    throw new Error('未检测到 Azure API Key，请先在连接设置中填写')
  }

  const resolvedQuality = resolveEditQuality(runtimeConfig, payload)
  const resolvedBackground = resolveRequestedBackground(runtimeConfig, payload.background)
  const images = normalizeMultipartImages(payload)

  const appendMultipartFields = (form, options = {}) => {
    if (!options.omitModel) {
      form.set('model', runtimeConfig.model)
    }
    form.set('prompt', payload.prompt)
    form.set('size', payload.size)
    form.set('quality', resolvedQuality)
    form.set('n', String(payload.n || 1))
    form.set('output_format', payload.outputFormat || 'png')
    if (resolvedBackground) {
      form.set('background', resolvedBackground)
    }
    if (runtimeConfig.capabilityModel === 'gpt-image-1.5') {
      form.set('input_fidelity', payload.inputFidelity || 'high')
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
  }

  const isGptImage2EditOnV1 =
    pathname === '/images/edits' &&
    runtimeConfig.capabilityModel === 'gpt-image-2' &&
    /\/openai\/v1\/?$/.test(String(runtimeConfig.baseUrl || ''))

  const attempts = isGptImage2EditOnV1
    ? [
        {
          endpoint: getPreviewDeploymentEndpoint(pathname, runtimeConfig),
          omitModel: true,
          label: 'preview deployment endpoint',
        },
        {
          endpoint: getEndpoint(pathname, runtimeConfig),
          omitModel: false,
          label: 'v1 endpoint',
        },
      ]
    : [
        {
          endpoint: getEndpoint(pathname, runtimeConfig),
          omitModel: false,
          label: 'default endpoint',
        },
      ]

  let lastResponse = null
  let lastData = {}

  for (let index = 0; index < attempts.length; index += 1) {
    const attempt = attempts[index]
    const maxRetries =
      pathname === '/images/edits' && runtimeConfig.capabilityModel === 'gpt-image-2' ? 2 : 0
    let shouldAdvanceToAlternateEndpoint = false

    for (let retryCount = 0; retryCount <= maxRetries; retryCount += 1) {
      const form = new FormData()
      appendMultipartFields(form, { omitModel: attempt.omitModel })
      const startedAt = Date.now()
      if (runtimeConfig.capabilityModel === 'gpt-image-2') {
        console.log(
          `[azure-image-debug] request model=${runtimeConfig.model} workflow=${payload.workflow || ''} quality=${resolvedQuality} attempt=${retryCount + 1}/${maxRetries + 1} endpoint=${attempt.endpoint.toString()}`,
        )
      }

      let response
      try {
        response = await fetch(attempt.endpoint, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'api-key': runtimeConfig.apiKey,
            connection: 'close',
          },
          body: form,
          signal: AbortSignal.timeout(180000),
        })
      } catch (error) {
        const elapsedMs = Date.now() - startedAt
        const detail = formatFetchFailure(error)
        console.log(
          `[azure-image-debug] request failed after ${elapsedMs}ms endpoint=${attempt.endpoint.toString()} detail=${detail}`,
        )

        if (retryCount < maxRetries && isTransientFetchFailure(detail)) {
          const backoffMs = 1500 * (retryCount + 1)
          console.log(
            `[azure-image-debug] retrying transient failure in ${backoffMs}ms endpoint=${attempt.endpoint.toString()}`,
          )
          await wait(backoffMs)
          continue
        }

        if (index < attempts.length - 1) {
          console.log(
            `[azure-image-debug] switching to alternate endpoint after fetch failure: ${attempts[index + 1].endpoint.toString()}`,
          )
          shouldAdvanceToAlternateEndpoint = true
          break
        }

        throw new Error(`Azure 请求失败: ${detail}`)
      }

      const text = await response.text()
      let data
      try {
        data = text ? JSON.parse(text) : {}
      } catch {
        data = { raw: text }
      }

      logAzureImageResponse(runtimeConfig, pathname, data, attempt.endpoint.toString())
      lastResponse = response
      lastData = data
      if (runtimeConfig.capabilityModel === 'gpt-image-2') {
        console.log(
          `[azure-image-debug] response status=${response.status} elapsed=${Date.now() - startedAt}ms endpoint=${attempt.endpoint.toString()}`,
        )
      }

      if (response.ok) {
        return data
      }

      if (retryCount < maxRetries && shouldRetryMultipartResponse(response, data)) {
        const backoffMs = 1500 * (retryCount + 1)
        console.log(
          `[azure-image-debug] retrying transient response status=${response.status} in ${backoffMs}ms endpoint=${attempt.endpoint.toString()}`,
        )
        await wait(backoffMs)
        continue
      }

      const canRetryAlternate =
        index < attempts.length - 1 &&
        shouldTryAlternateImageEditEndpoint(runtimeConfig, pathname, response, data)

      if (canRetryAlternate) {
        console.log(
          `[azure-image-debug] retrying gpt-image-2 edit via ${attempts[index + 1].label}: ${attempts[index + 1].endpoint.toString()}`,
        )
        shouldAdvanceToAlternateEndpoint = true
        break
      }

      throw new Error(
        data?.error?.message || data?.raw || `Azure 请求失败: ${response.status}`,
      )
    }

    if (shouldAdvanceToAlternateEndpoint) {
      continue
    }
  }

  throw new Error(
    lastData?.error?.message || lastData?.raw || `Azure 请求失败: ${lastResponse?.status || 500}`,
  )
}

async function serveStatic(request, response) {
  const requestUrl = new URL(request.url || '/', `http://${host}:${port}`)
  let targetPath = requestUrl.pathname === '/'
    ? path.join(staticDir, 'index.html')
    : path.join(staticDir, decodeURIComponent(requestUrl.pathname))

  const normalizedPath = path.resolve(targetPath)
  const isContained = (root, candidate) => {
    const relative = path.relative(root, candidate)
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  }
  if (!isContained(path.resolve(staticDir), normalizedPath)) {
    response.writeHead(403)
    response.end('Forbidden')
    return true
  }

  try {
    const targetStat = await stat(normalizedPath)
    if (targetStat.isDirectory()) {
      targetPath = path.join(normalizedPath, 'index.html')
    } else {
      targetPath = normalizedPath
    }
    if (!isContained(await realpath(staticDir), await realpath(targetPath))) {
      response.writeHead(403); response.end('Forbidden'); return true
    }
    const body = await readFile(targetPath)
    const relativeStatic = path.relative(path.resolve(staticDir), targetPath).replaceAll(path.sep, '/')
    const cacheControl = relativeStatic.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : path.extname(targetPath) === '.html'
        ? 'no-cache'
        : 'public, max-age=3600'
    response.writeHead(200, {
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': cacheControl,
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https:; frame-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'",
      'Content-Type': mimeTypes[path.extname(targetPath)] || 'application/octet-stream',
    })
    response.end(body)
    return true
  } catch {
    try {
      const indexBody = await readFile(path.join(staticDir, 'index.html'))
      response.writeHead(200, {
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https:; frame-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'",
        'Content-Type': 'text/html; charset=utf-8',
      })
      response.end(indexBody)
      return true
    } catch {
      response.writeHead(404)
      response.end('Not Found')
      return true
    }
  }
}

async function readSystemVersionPayload() {
  let buildInfo = null
  try {
    buildInfo = JSON.parse(await readFile(buildInfoPath, 'utf-8'))
  } catch {
    buildInfo = null
  }
  let pkg = null
  if (!buildInfo) {
    try {
      pkg = JSON.parse(await readFile(packageJsonPath, 'utf-8'))
    } catch {
      pkg = null
    }
  }
  const repository = String(buildInfo?.repository || defaultRepository).trim() || defaultRepository
  const version = String(buildInfo?.version || pkg?.version || '0.0.0').trim()
  const gitTag = String(buildInfo?.gitTag || '').trim()
  const gitCommitSha = String(buildInfo?.gitCommitSha || '').trim()
  const gitShortSha = String(buildInfo?.gitShortSha || (gitCommitSha ? gitCommitSha.slice(0, 7) : '')).trim()
  const branch = String(buildInfo?.branch || '').trim()
  const buildTime = String(buildInfo?.buildTime || '').trim()
  const channel = String(buildInfo?.channel || 'dev').trim()
  const repositoryUrl = `https://github.com/${repository}`
  const releasesUrl = `${repositoryUrl}/releases`
  const latestReleaseUrl = `${releasesUrl}/latest`
  const tagReleaseUrl = gitTag ? `${releasesUrl}/tag/${encodeURIComponent(gitTag)}` : latestReleaseUrl
  const bundleLabel = gitTag ? gitTag.replace(/^v/, '') : version

  return {
    name: String(buildInfo?.name || pkg?.name || 'image-studio'),
    productName: String(buildInfo?.productName || pkg?.build?.productName || 'Image Studio'),
    version,
    gitTag,
    gitCommitSha,
    gitShortSha,
    branch,
    buildTime,
    channel,
    repository,
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    releases: {
      repositoryUrl,
      releasesUrl,
      latestReleaseUrl,
      tagReleaseUrl,
      sourceBundleFilename: `Image-Studio-source-${bundleLabel}.zip`,
      checksumsFilename: 'SHA256SUMS.txt',
    },
    buildCommands: [
      {
        id: 'mac-arm64',
        label: 'macOS · Apple Silicon (ARM64)',
        category: 'desktop',
        gitCommand: `git clone ${repositoryUrl}.git && cd image-studio && bash scripts/build-mac.sh --arch arm64`,
        sourceCommand: `unzip Image-Studio-source-*.zip && cd Image-Studio && bash scripts/build-mac.sh --arch arm64`,
        notes: '新机器无 Node 时追加 --install-node --install-homebrew；默认生成 .app + ZIP，需 DMG 可加 --targets dir,zip,dmg。',
      },
      {
        id: 'mac-x64',
        label: 'macOS · Intel (x64)',
        category: 'desktop',
        gitCommand: `git clone ${repositoryUrl}.git && cd image-studio && bash scripts/build-mac.sh --arch x64`,
        sourceCommand: `unzip Image-Studio-source-*.zip && cd Image-Studio && bash scripts/build-mac.sh --arch x64`,
        notes: '在 macOS 主机构建 Intel x64 安装包；解压后可运行 node scripts/verify-source.mjs 校验源码完整性。',
      },
      {
        id: 'win-x64',
        label: 'Windows · Intel / AMD (x64)',
        category: 'desktop',
        gitCommand: `git clone ${repositoryUrl}.git && cd image-studio && .\\scripts\\build-win.cmd -Arch x64`,
        sourceCommand: `Expand-Archive Image-Studio-source-*.zip -DestinationPath . ; cd Image-Studio ; .\\scripts\\build-win.cmd -Arch x64`,
        notes: '新电脑无 Node 时追加 -InstallNode；默认输出 NSIS .exe 安装器。',
      },
      {
        id: 'win-arm64',
        label: 'Windows · Surface / ARM64',
        category: 'desktop',
        gitCommand: `git clone ${repositoryUrl}.git && cd image-studio && .\\scripts\\build-win.cmd -Arch arm64`,
        sourceCommand: `Expand-Archive Image-Studio-source-*.zip -DestinationPath . ; cd Image-Studio ; .\\scripts\\build-win.cmd -Arch arm64`,
        notes: '支持 ARM64 原生打包；新电脑无 Node 时追加 -InstallNode。',
      },
      {
        id: 'ubuntu-selfhost',
        label: 'Ubuntu VM · Docker 容器一键部署（推荐）',
        category: 'server',
        gitCommand: `git clone ${repositoryUrl}.git && cd image-studio && cp .env.docker.example .env && docker compose up -d --build`,
        sourceCommand: `unzip Image-Studio-source-*.zip && cd Image-Studio && cp .env.docker.example .env && docker compose up -d --build`,
        notes: '支持 linux/amd64 与 linux/arm64；默认监听 127.0.0.1:8798，对外网/局域网开放前请在 .env 设置 STUDIO_ACCESS_TOKEN 与 ALLOWED_HOSTS。也可用 npm run install:web && npm run build:web && node desktop/server.mjs 裸机启动。',
      },
    ],
  }
}

const sessionToken = process.env.SESSION_TOKEN || randomBytes(32).toString('hex')
const trustedOrigins = new Set((process.env.ALLOWED_ORIGINS || '').split(',').map((item) => item.trim()).filter(Boolean))
const configuredAllowedHosts = new Set((process.env.ALLOWED_HOSTS || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean))

function constantTimeEquals(input, expected) {
  const a = Buffer.from(String(input || ''))
  const b = Buffer.from(String(expected || ''))
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b)
}

function validToken(token) {
  return constantTimeEquals(token, sessionToken)
}

function validAccessToken(token) {
  if (!studioAccessToken) return true
  return constantTimeEquals(token, studioAccessToken)
}

function isLoopbackHostHeader(rawHost, actualPort) {
  const normalized = String(rawHost || '').trim().toLowerCase()
  const loopbackHosts = new Set([
    `127.0.0.1:${actualPort}`,
    `localhost:${actualPort}`,
    `[::1]:${actualPort}`,
  ])
  if (actualPort === 80 || actualPort === 443) {
    loopbackHosts.add('127.0.0.1')
    loopbackHosts.add('localhost')
    loopbackHosts.add('[::1]')
  }
  return loopbackHosts.has(normalized)
}

function isAllowedHostHeader(rawHost, actualPort) {
  const normalized = String(rawHost || '').trim().toLowerCase()
  if (!normalized || /[/?#@\\\s]/.test(normalized)) return false
  if (isLoopbackHostHeader(normalized, actualPort)) return true
  if (host && host !== '0.0.0.0' && host !== '::' && normalized === `${host.toLowerCase()}:${actualPort}`) {
    return true
  }
  if (configuredAllowedHosts.has('*') || configuredAllowedHosts.has(normalized)) return true
  const bareHost = normalized.startsWith('[')
    ? normalized.slice(0, normalized.indexOf(']') + 1)
    : normalized.split(':')[0]
  return Boolean(bareHost && configuredAllowedHosts.has(bareHost))
}

function hasPublicProxyHeaders(headers) {
  return Boolean(
    headers['cf-connecting-ip'] ||
    headers['x-forwarded-for'] ||
    headers['x-real-ip'] ||
    headers['forwarded'],
  )
}

function formatConfigPayload(runtimeConfig, extra = {}) {
  return {
    ...extra,
    provider: runtimeConfig.provider,
    model: runtimeConfig.model,
    capabilityModel: runtimeConfig.capabilityModel,
    baseUrl: runtimeConfig.baseUrl,
    apiVersion: runtimeConfig.apiVersion || 'v1',
    hasApiKey: runtimeConfig.hasApiKey,
    maskedApiKey: runtimeConfig.maskedApiKey,
    source: runtimeConfig.source,
    canEdit: runtimeConfig.canEdit,
    allowSessionByok: runtimeConfig.allowSessionByok,
    activeProfileId: runtimeConfig.activeProfileId,
    activeProfileName: runtimeConfig.activeProfileName,
    profiles: runtimeConfig.profiles,
    requiresSetup: runtimeConfig.requiresSetup,
  }
}

function assertServerConfigEditable() {
  if (lockServerConfig) {
    throw Object.assign(
      new Error('服务端已锁定全局连接配置，请切换为「仅当前浏览器会话生效」使用自定义密钥。'),
      { status: 403 },
    )
  }
}

async function handleRequest(request, response) {
  try {
    const actualPort = server.address().port
    const requestHost = String(request.headers.host || '').trim()
    if (!isAllowedHostHeader(requestHost, actualPort)) {
      sendJson(response, 403, { error: '不允许的 Host' }); return
    }
    if (request.method === 'GET' && request.url === '/api/health') {
      if (isLoopbackHostHeader(requestHost, actualPort) && hasPublicProxyHeaders(request.headers)) {
        sendJson(response, 403, { error: '不允许通过代理头伪造本地健康探针' }); return
      }
      sendJson(response, 200, { ok: true }); return
    }
    const requestPathname = new URL(request.url || '/', 'http://localhost').pathname
    const isApiRequest = requestPathname === '/api' || requestPathname.startsWith('/api/')
    const origin = request.headers.origin
    const sameHostHttp = `http://${requestHost}`
    const sameHostHttps = `https://${requestHost}`
    const isSameHostOrigin = origin === sameHostHttp || origin === sameHostHttps
    if (isApiRequest && ((origin && !isSameHostOrigin && !trustedOrigins.has(origin)) || request.headers['sec-fetch-site'] === 'cross-site')) {
      sendJson(response, 403, { error: '不允许跨站访问本地服务' }); return
    }
    if (isApiRequest && origin && trustedOrigins.has(origin)) response.allowedOrigin = origin
    if (request.method === 'OPTIONS') { sendJson(response, 204, {}); return }
    if (request.method === 'GET' && request.url === '/api/session') {
      if (!validAccessToken(request.headers['x-studio-access-token'])) {
        sendJson(response, 401, {
          error: '请输入访问口令以解锁 Image Studio Web 工作台',
          requiresAccessToken: true,
        })
        return
      }
      sendJson(response, 200, { token: sessionToken, accessProtected: Boolean(studioAccessToken) }); return
    }
    let downloadBody
    if (request.url === '/api/download-file' && request.method === 'POST') {
      downloadBody = await parseUrlEncodedBody(request)
    }
    if (request.url.startsWith('/api/') && !validToken(request.headers['x-image-studio-token'] || request.headers['x-image-new-token'] || downloadBody?.sessionToken)) {
      sendJson(response, 401, { error: '本地会话无效，请重新打开应用' }); return
    }
    if (request.method === 'GET' && request.url === '/api/system/version') {
      sendJson(response, 200, await readSystemVersionPayload())
      return
    }
    if (request.method === 'GET' && request.url === '/api/config') {
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig))
      return
    }

    if (request.method === 'POST' && request.url === '/api/config') {
      assertServerConfigEditable()
      const body = await parseJsonBody(request)
      const stored = (await readStoredConfig()) || normalizeStoredConfigShape({})
      const incoming = normalizeEditableConfig(body)
      const currentProfile = stored.profiles.find((profile) => profile.id === incoming.profileId)
      const shouldCreateNew = Boolean(body.saveAsNew || !incoming.profileId || !currentProfile)
      const nextProfile = normalizeProfile({
        id: shouldCreateNew ? crypto.randomUUID() : currentProfile.id,
        name:
          incoming.profileName ||
          currentProfile?.name ||
          `环境 ${stored.profiles.length + 1}`,
        baseUrl: incoming.baseUrl,
        apiKey: incoming.apiKey || currentProfile?.apiKey || '',
        model: incoming.model,
        capabilityModel: incoming.capabilityModel,
        apiVersion: incoming.apiVersion,
        updatedAt: new Date().toISOString(),
      })

      assertSafeEndpointUrl(nextProfile.baseUrl)
      if (!nextProfile.apiKey) {
        throw Object.assign(new Error('请输入 Azure OpenAI API Key'), { status: 400 })
      }
      if (!nextProfile.model) {
        throw Object.assign(new Error('请输入模型名称'), { status: 400 })
      }

      const profiles = shouldCreateNew
        ? [nextProfile, ...stored.profiles]
        : stored.profiles.map((profile) =>
            profile.id === currentProfile.id ? nextProfile : profile,
          )

      await saveStoredConfig({
        version: 2,
        activeProfileId: nextProfile.id,
        profiles,
      })
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }))
      return
    }

    if (request.method === 'POST' && request.url === '/api/config/select') {
      assertServerConfigEditable()
      const body = await parseJsonBody(request)
      const stored = (await readStoredConfig()) || normalizeStoredConfigShape({})
      const profileId = String(body.profileId || '').trim()
      const exists = stored.profiles.find((profile) => profile.id === profileId)
      if (!exists) {
        throw Object.assign(new Error('未找到对应的连接环境'), { status: 404 })
      }

      await saveStoredConfig({
        version: 2,
        activeProfileId: profileId,
        profiles: stored.profiles,
      })
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }))
      return
    }

    if (request.method === 'POST' && request.url === '/api/config/delete') {
      assertServerConfigEditable()
      const body = await parseJsonBody(request)
      const stored = (await readStoredConfig()) || normalizeStoredConfigShape({})
      const profileId = String(body.profileId || '').trim()
      const profiles = stored.profiles.filter((profile) => profile.id !== profileId)

      if (profiles.length === stored.profiles.length) {
        throw Object.assign(new Error('未找到需要删除的连接环境'), { status: 404 })
      }

      await saveStoredConfig({
        version: 2,
        activeProfileId: profiles.some((profile) => profile.id === stored.activeProfileId) ? stored.activeProfileId : profiles[0]?.id || '',
        profiles,
      })
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }))
      return
    }

    if (request.method === 'GET' && request.url === '/api/config/export') {
      const stored = await readStoredConfig()
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, {
        ...(stored?.profiles?.length
          ? buildExportPayload(stored)
          : buildTemplatePayloadFromRuntime(runtimeConfig)),
      })
      return
    }

    if (request.method === 'POST' && request.url === '/api/config/import') {
      assertServerConfigEditable()
      const body = await parseJsonBody(request)
      const incoming = normalizeStoredConfigShape(body || {})
      for (const imported of incoming.profiles) {
        if (imported.baseUrl) {
          assertSafeEndpointUrl(imported.baseUrl)
        }
      }
      const stored = await readStoredConfig()
      const merged = mergeImportedProfiles(stored, body)
      await saveStoredConfig(merged)
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }))
      return
    }

    if (request.method === 'POST' && request.url === '/api/images/generate') {
      const body = await parseJsonBody(request)
      const runtimeConfig = resolveSessionRuntimeOverride(await getRuntimeConfig(), body.sessionConnection)
      const validationError = validateImageOptions(runtimeConfig.capabilityModel, body)
      if (validationError) throw Object.assign(new Error(validationError), { status: 400 })
      const resultCount = normalizeImageCount(body.n)
      const data = await callAzureJson('/images/generations', {
        model: runtimeConfig.model,
        prompt: body.prompt,
        size: body.size || '1024x1024',
        quality: body.quality || getModelCapabilities(runtimeConfig.capabilityModel).defaultQuality,
        background: resolveRequestedBackground(runtimeConfig, body.background),
        n: resultCount,
        output_format: 'png',
      }, runtimeConfig)

      sendJson(response, 200, {
        images: normalizeImages(data),
      })
      return
    }

    if (request.method === 'POST' && request.url === '/api/images/edit') {
      const body = await parseJsonBody(request)
      const runtimeConfig = resolveSessionRuntimeOverride(await getRuntimeConfig(), body.sessionConnection)
      const validationError = validateImageOptions(runtimeConfig.capabilityModel, body)
      if (validationError) throw Object.assign(new Error(validationError), { status: 400 })
      const resultCount = normalizeImageCount(body.n)
      const data = await callAzureMultipart('/images/edits', {
        workflow: body.workflow,
        prompt: body.prompt,
        size: body.size || '1024x1024',
        quality: body.quality || getModelCapabilities(runtimeConfig.capabilityModel).defaultQuality,
        background: resolveRequestedBackground(runtimeConfig, body.background),
        n: resultCount,
        outputFormat: 'png',
        inputFidelity: 'high',
        images: body.images,
        image: body.image,
        mask: body.mask,
      }, runtimeConfig)

      sendJson(response, 200, {
        images: normalizeImages(data),
      })
      return
    }

    if (request.method === 'POST' && request.url === '/api/download-file') {
      const body = downloadBody
      const base64Data = body.base64Data || ''
      const mimeType = body.mimeType || 'application/octet-stream'
      const filename = sanitizeDownloadFilename(body.filename, 'download.bin')

      if (!base64Data) {
        throw new Error('下载内容为空')
      }

      const buffer = Buffer.from(base64Data, 'base64')
      response.writeHead(200, {
        'Content-Type': mimeType,
        'Content-Length': buffer.byteLength,
        'Content-Disposition': `attachment; filename=\"${encodeURIComponent(filename)}\"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'Cache-Control': 'no-store',
      })
      response.end(buffer)
      return
    }

    if (request.method === 'GET') {
      await serveStatic(request, response)
      return
    }

    sendJson(response, 404, {
      error: '未找到对应接口',
    })
  } catch (error) {
    sendJson(response, error.status || 500, {
      error: error.message || '服务异常',
    })
  }
}

let configQueue = Promise.resolve()
const server = createServer((request, response) => {
  if (request.method === 'POST' && request.url.startsWith('/api/config')) {
    configQueue = configQueue.catch(() => {}).then(() => handleRequest(request, response))
  } else {
    handleRequest(request, response)
  }
})

// Exit on parent disconnect, including a crashed Electron main process.
if (process.send) process.on('disconnect', () => process.exit(0))

server.listen(port, host, () => {
  const actualPort = server.address().port
  console.log(`Image Studio desktop server ready on http://${host}:${actualPort}`)
  if ((host === '0.0.0.0' || host === '::') && !studioAccessToken) {
    console.warn('[security] Server is listening on all interfaces without STUDIO_ACCESS_TOKEN. Keep Docker port bound to 127.0.0.1 or set STUDIO_ACCESS_TOKEN before exposing on a network.')
  }
})
