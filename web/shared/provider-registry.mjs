// Declarative multi-provider and model registry for Image Studio (Phase 2 + Phase 3).
// Supports OpenAI / Azure OpenAI (GPT Image 2 and Flare / Sunburst deployments), Microsoft MAI Image,
// Black Forest Labs FLUX, and dynamic user-defined Custom HTTP / OpenAI-compatible models.

export const BASE_SIZES = ['1024x1024', '1536x1024', '1024x1536']

// Apply only at request time: the saved API root still defines the credential boundary.
export function imageApiBaseUrl({ baseUrl, provider = 'azure-openai', apiVersion }) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (provider !== 'azure-openai' || (apiVersion && apiVersion !== 'v1')) return base
  return /^https:\/\/[a-z0-9-]+\.(?:services\.ai|openai|cognitiveservices)\.azure\.com(?::443)?$/i.test(base)
    ? `${base}/openai/v1`
    : base
}

export const LARGE_SIZES = [
  ...BASE_SIZES,
  '1536x864', '864x1536',
  '2048x2048', '2048x1152', '1152x2048',
  '2560x1440', '1440x2560',
  '3840x2160', '2160x3840',
]

export const CUSTOM_LIMITS = {
  step: 16,
  maxEdge: 3840,
  minPixels: 655360,
  maxPixels: 8294400,
  maxRatio: 3,
  experimentalPixels: 2560 * 1440,
}

export const PROVIDERS = Object.freeze({
  'azure-openai': Object.freeze({
    id: 'azure-openai',
    label: 'Azure OpenAI',
    status: 'active',
    authMode: 'api-key',
    endpointStyle: 'openai-images-v1',
    supportsByok: true,
    defaultBaseUrlPlaceholder: 'https://your-resource.openai.azure.com/openai/v1',
    description: 'Azure OpenAI 图像生成与编辑接口（支持 GPT Image 2、2.5 / 2.6 的 Flare 和 Sunburst 变体与部署映射）。',
  }),
  'openai': Object.freeze({
    id: 'openai',
    label: 'OpenAI Direct',
    status: 'active',
    authMode: 'bearer',
    endpointStyle: 'openai-images-v1',
    supportsByok: true,
    defaultBaseUrlPlaceholder: 'https://api.openai.com/v1',
    description: '原生 OpenAI Images API（Bearer 鉴权，支持 GPT-Image 全系列与扩展参数透传）。',
  }),
  'mai-image': Object.freeze({
    id: 'mai-image',
    label: 'Microsoft MAI Image',
    status: 'active',
    authMode: 'api-key',
    endpointStyle: 'mai-image',
    supportsByok: true,
    defaultBaseUrlPlaceholder: 'https://your-mai-endpoint.services.ai.azure.com/mai/v1',
    description: 'Microsoft MAI Image 生成与编辑模型适配器。',
  }),
  'bfl-flux': Object.freeze({
    id: 'bfl-flux',
    label: 'Black Forest Labs (FLUX)',
    status: 'active',
    authMode: 'x-key',
    endpointStyle: 'bfl-async-poll',
    supportsByok: true,
    defaultBaseUrlPlaceholder: 'https://api.bfl.ai/v1',
    description: 'FLUX Pro / Kontext 适配器（支持同步响应与 202 异步有界轮询取图）。',
  }),
  'custom-openai': Object.freeze({
    id: 'custom-openai',
    label: 'Custom HTTP / OpenAI 兼容',
    status: 'active',
    authMode: 'bearer',
    endpointStyle: 'custom-http',
    supportsByok: true,
    defaultBaseUrlPlaceholder: 'https://api.example.com/v1',
    description: '支持动态新增自定义或私有模型（自定义能力开关、请求头模式、单价与 extraParams JSON 透传）。',
  }),
})

export const PROVIDER_IDS = Object.freeze(Object.keys(PROVIDERS))

const BUILTIN_MODEL_DEFINITIONS = [
  // Deployment-specific presets share Studio's 2.6 compatibility envelope. Keep the actual deployment ID on the wire.
  ...['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'].map(id => ({
    id,
    provider: 'azure-openai',
    status: 'active',
    label: `GPT Image 2.6 ${id.endsWith('-flare') ? 'Flare' : 'Sunburst'}`,
    customSize: true,
    transparent: true,
    sizes: [...LARGE_SIZES, 'auto'],
    qualities: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultQuality: 'auto',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: true,
    extraParamsSupported: true,
    features: { generate: true, edit: true, mask: true, multiImageEdit: true, usageReporting: true },
  })),
  {
    id: 'gpt-image-2.5-flare',
    provider: 'azure-openai',
    status: 'active',
    label: 'Flare · 快速创作',
    customSize: true,
    transparent: true,
    sizes: [...LARGE_SIZES, 'auto'],
    qualities: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultQuality: 'auto',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: true,
    extraParamsSupported: true,
    features: { generate: true, edit: true, mask: true, multiImageEdit: true, usageReporting: true },
  },
  {
    id: 'gpt-image-2.5-sunburst',
    provider: 'azure-openai',
    status: 'active',
    label: 'Sunburst · 精细编辑',
    customSize: true,
    transparent: true,
    sizes: [...LARGE_SIZES, 'auto'],
    qualities: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultQuality: 'auto',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: true,
    extraParamsSupported: true,
    features: { generate: true, edit: true, mask: true, multiImageEdit: true, usageReporting: true },
  },
  {
    id: 'gpt-image-2',
    provider: 'azure-openai',
    status: 'active',
    label: 'gpt-image-2',
    customSize: true,
    transparent: false,
    sizes: [...LARGE_SIZES, 'auto'],
    qualities: ['auto', 'low', 'medium', 'high'],
    defaultQuality: 'low',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: true,
    extraParamsSupported: true,
    features: { generate: true, edit: true, mask: true, multiImageEdit: true, usageReporting: true },
  },
  {
    id: 'gpt-image-1.5',
    provider: 'azure-openai',
    status: 'legacy',
    label: 'gpt-image-1.5',
    customSize: false,
    transparent: true,
    sizes: [...BASE_SIZES, 'auto'],
    qualities: ['auto', 'low', 'medium', 'high'],
    defaultQuality: 'high',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: true,
    extraParamsSupported: false,
    features: { generate: true, edit: true, mask: true, multiImageEdit: true, usageReporting: true },
  },
  {
    id: 'mai-image-1',
    provider: 'mai-image',
    status: 'active',
    label: 'Microsoft MAI Image 1',
    customSize: true,
    transparent: false,
    sizes: [...LARGE_SIZES, 'auto'],
    qualities: ['auto', 'low', 'medium', 'high'],
    defaultQuality: 'auto',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: true,
    extraParamsSupported: true,
    features: { generate: true, edit: true, mask: true, multiImageEdit: false, usageReporting: true },
  },
  {
    id: 'flux-1.1-pro',
    provider: 'bfl-flux',
    status: 'active',
    label: 'FLUX 1.1 Pro',
    customSize: true,
    transparent: false,
    sizes: [...LARGE_SIZES, 'auto'],
    qualities: ['auto', 'medium', 'high'],
    defaultQuality: 'auto',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: false,
    extraParamsSupported: true,
    features: { generate: true, edit: true, mask: true, multiImageEdit: false, usageReporting: false },
  },
  {
    id: 'flux-kontext-pro',
    provider: 'bfl-flux',
    status: 'active',
    label: 'FLUX Kontext Pro · 语境编辑',
    customSize: true,
    transparent: false,
    sizes: [...LARGE_SIZES, 'auto'],
    qualities: ['auto', 'medium', 'high'],
    defaultQuality: 'auto',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: false,
    extraParamsSupported: true,
    features: { generate: true, edit: true, mask: true, multiImageEdit: true, usageReporting: false },
  },
]

// Legacy definitions resolve saved connections but are never offered as presets.
const LEGACY_MODELS = BUILTIN_MODEL_DEFINITIONS.filter((item) => item.status === 'legacy')
export const MODEL_REGISTRY = Object.freeze(BUILTIN_MODEL_DEFINITIONS.filter((item) => item.status !== 'legacy'))
export const ACTIVE_MODEL_IDS = Object.freeze(MODEL_REGISTRY.filter((item) => item.status === 'active').map((item) => item.id))

export function sanitizeExtraParams(raw) {
  if (!raw) return {}
  let obj = raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return {}
    obj = JSON.parse(trimmed)
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('扩展参数 extraParams 必须是 JSON 对象。')
  }
  const clean = {}
  for (const [key, val] of Object.entries(obj)) {
    if (['__proto__', 'constructor', 'prototype', 'apiKey', 'api_key'].includes(key)) continue
    clean[key] = val
  }
  return clean
}

export function normalizeCustomModelDefinition(input = {}) {
  const id = String(input.id || '').trim()
  if (!id || !/^[\w.:/-]{2,80}$/.test(id)) {
    throw new Error('自定义模型 ID 需为 2~80 位字母、数字、点、横线或斜杠。')
  }
  const provider = PROVIDERS[input.provider] ? input.provider : 'custom-openai'
  const customSize = Boolean(input.customSize)
  const transparent = Boolean(input.transparent)
  const allowedQualities = ['auto', 'low', 'medium', 'high', 'xhigh', 'max']
  const qualities = Array.isArray(input.qualities) && input.qualities.length
    ? [...new Set(input.qualities.filter((q) => allowedQualities.includes(q)))]
    : ['auto', 'low', 'medium', 'high']
  const defaultQuality = qualities.includes(input.defaultQuality) ? input.defaultQuality : qualities[0]
  const basePriceMicros = Number.isFinite(Number(input.basePriceMicros)) && Number(input.basePriceMicros) >= 0
    ? Math.round(Number(input.basePriceMicros))
    : 30_000
  return {
    id,
    provider,
    status: 'active',
    isCustom: true,
    label: String(input.label || id).trim().slice(0, 60) || id,
    customSize,
    transparent,
    sizes: [...(customSize ? LARGE_SIZES : BASE_SIZES), 'auto'],
    qualities,
    defaultQuality,
    limits: CUSTOM_LIMITS,
    allowDatedAlias: false,
    extraParamsSupported: true,
    basePriceMicros,
    authHeader: String(input.authHeader || 'bearer').trim(),
    extraParams: sanitizeExtraParams(input.extraParams),
    features: {
      generate: input.features?.generate !== false,
      edit: input.features?.edit !== false,
      mask: input.features?.mask !== false,
      multiImageEdit: Boolean(input.features?.multiImageEdit),
      usageReporting: Boolean(input.features?.usageReporting),
    },
  }
}

export function getProviderDefinition(providerId = '') {
  return PROVIDERS[String(providerId || '').trim()] || null
}

export function listModels({ includePlanned = false, provider = '', customModels = [] } = {}) {
  const providerFilter = String(provider || '').trim()
  const normalizedCustom = Array.isArray(customModels)
    ? customModels.map((item) => { try { return normalizeCustomModelDefinition(item) } catch { return null } }).filter(Boolean)
    : []
  const merged = [
    ...MODEL_REGISTRY,
    ...normalizedCustom.filter((cm) => !BUILTIN_MODEL_DEFINITIONS.some((bm) => bm.id === cm.id)),
  ]
  return merged.filter((entry) => {
    if (!includePlanned && entry.status !== 'active') return false
    if (providerFilter && entry.provider !== providerFilter) return false
    return true
  })
}

export function findModelDefinition(model = '', { includePlanned = false, customModels = [] } = {}) {
  const normalized = String(model || '').trim()
  if (!normalized) return null
  const pool = listModels({ includePlanned, customModels })
  pool.push(...LEGACY_MODELS)
  return pool.find((entry) => {
    if (normalized === entry.id) return true
    if (!entry.allowDatedAlias) return false
    return new RegExp(`^${entry.id.replaceAll('.', '\\.')}\\-\\d{4}-\\d{2}-\\d{2}$`).test(normalized)
  }) || null
}

export function resolveModelCapabilities(model = '', customModels = []) {
  const entry = findModelDefinition(model, { includePlanned: false, customModels })
  if (!entry) {
    return {
      id: '',
      provider: 'azure-openai',
      known: false,
      customSize: false,
      limits: CUSTOM_LIMITS,
      transparent: false,
      sizes: [...BASE_SIZES, 'auto'],
      qualities: ['auto', 'low', 'medium', 'high'],
      defaultQuality: 'high',
      label: '未识别模型',
    }
  }
  return {
    id: entry.id,
    provider: entry.provider,
    known: true,
    isCustom: Boolean(entry.isCustom),
    features: { ...entry.features },
    customSize: entry.customSize,
    limits: entry.limits,
    transparent: entry.transparent,
    sizes: [...entry.sizes],
    qualities: [...entry.qualities],
    defaultQuality: entry.defaultQuality,
    label: entry.label,
    basePriceMicros: entry.basePriceMicros,
  }
}
