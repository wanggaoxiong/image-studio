// Declarative provider and model registry for Image Studio.
// Phase 1 carries verified GPT-Image 1.5 / 2 / 2.5 capabilities and reserves
// clean extension points for Phase 2 multi-model adapters (GPT-Image 2.6, MAI Image, FLUX, Custom HTTP).

export const BASE_SIZES = ['1024x1024', '1536x1024', '1024x1536']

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
    label: 'Azure OpenAI / OpenAI Compatible',
    status: 'active',
    authMode: 'api-key',
    endpointStyle: 'openai-images-v1',
    supportsByok: true,
    description: '支持 Azure OpenAI v1 / 部署路由的文生图与图像编辑接口。',
  }),
  'openai': Object.freeze({
    id: 'openai',
    label: 'OpenAI Direct',
    status: 'planned',
    authMode: 'bearer',
    endpointStyle: 'openai-images-v1',
    supportsByok: true,
    description: 'Phase 2：原生 OpenAI Images API 适配器。',
  }),
  'mai-image': Object.freeze({
    id: 'mai-image',
    label: 'Microsoft MAI Image',
    status: 'planned',
    authMode: 'api-key',
    endpointStyle: 'mai-image',
    supportsByok: true,
    description: 'Phase 2：Microsoft MAI Image 生成模型适配器预留。',
  }),
  'bfl-flux': Object.freeze({
    id: 'bfl-flux',
    label: 'Black Forest Labs (FLUX)',
    status: 'planned',
    authMode: 'x-key',
    endpointStyle: 'bfl-async-poll',
    supportsByok: true,
    description: 'Phase 2：FLUX 系列异步轮询生图与编辑适配器预留。',
  }),
  'custom-openai': Object.freeze({
    id: 'custom-openai',
    label: 'Custom HTTP / OpenAI Compatible',
    status: 'planned',
    authMode: 'custom-header',
    endpointStyle: 'custom-http',
    supportsByok: true,
    description: 'Phase 2：自定义 HTTP 或 OpenAI 兼容图像端点（带严格 SSRF 校验）。',
  }),
})

export const PROVIDER_IDS = Object.freeze(Object.keys(PROVIDERS))

const ACTIVE_MODEL_DEFINITIONS = [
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
    features: { generate: true, edit: true, mask: true, multiImageEdit: true, usageReporting: true },
  },
  {
    id: 'gpt-image-1.5',
    provider: 'azure-openai',
    status: 'active',
    label: 'gpt-image-1.5',
    customSize: false,
    transparent: true,
    sizes: [...BASE_SIZES, 'auto'],
    qualities: ['auto', 'low', 'medium', 'high'],
    defaultQuality: 'high',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: true,
    features: { generate: true, edit: true, mask: true, multiImageEdit: true, usageReporting: true },
  },
]

// Reserved Phase 2 model slots; kept inactive so Phase 1 conservative gates remain strict.
const PLANNED_MODEL_DEFINITIONS = [
  {
    id: 'gpt-image-2.6',
    provider: 'azure-openai',
    status: 'planned',
    label: 'GPT Image 2.6（Phase 2 透传预留）',
    customSize: true,
    transparent: true,
    sizes: [...LARGE_SIZES, 'auto'],
    qualities: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultQuality: 'auto',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: true,
    features: { generate: true, edit: true, mask: true, multiImageEdit: true, usageReporting: true },
  },
  {
    id: 'mai-image-1',
    provider: 'mai-image',
    status: 'planned',
    label: 'Microsoft MAI Image（Phase 2 预留）',
    customSize: false,
    transparent: false,
    sizes: [...BASE_SIZES, 'auto'],
    qualities: ['auto', 'medium', 'high'],
    defaultQuality: 'auto',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: false,
    features: { generate: true, edit: false, mask: false, multiImageEdit: false, usageReporting: true },
  },
  {
    id: 'flux-1.1-pro',
    provider: 'bfl-flux',
    status: 'planned',
    label: 'FLUX 1.1 Pro（Phase 2 预留）',
    customSize: true,
    transparent: false,
    sizes: [...BASE_SIZES, 'auto'],
    qualities: ['auto', 'high'],
    defaultQuality: 'auto',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: false,
    features: { generate: true, edit: true, mask: true, multiImageEdit: false, usageReporting: true },
  },
  {
    id: 'custom-http-image',
    provider: 'custom-openai',
    status: 'planned',
    label: '自定义 HTTP / OpenAI 兼容模型（Phase 2 预留）',
    customSize: false,
    transparent: false,
    sizes: [...BASE_SIZES, 'auto'],
    qualities: ['auto', 'low', 'medium', 'high'],
    defaultQuality: 'auto',
    limits: CUSTOM_LIMITS,
    allowDatedAlias: false,
    features: { generate: true, edit: true, mask: false, multiImageEdit: false, usageReporting: false },
  },
]

export const MODEL_REGISTRY = Object.freeze([
  ...ACTIVE_MODEL_DEFINITIONS,
  ...PLANNED_MODEL_DEFINITIONS,
])

export const ACTIVE_MODEL_IDS = Object.freeze(ACTIVE_MODEL_DEFINITIONS.map((item) => item.id))

export function getProviderDefinition(providerId = '') {
  return PROVIDERS[String(providerId || '').trim()] || null
}

export function listModels({ includePlanned = false, provider = '' } = {}) {
  const providerFilter = String(provider || '').trim()
  return MODEL_REGISTRY.filter((entry) => {
    if (!includePlanned && entry.status !== 'active') return false
    if (providerFilter && entry.provider !== providerFilter) return false
    return true
  })
}

export function findModelDefinition(model = '', { includePlanned = false } = {}) {
  const normalized = String(model || '').trim()
  if (!normalized) return null
  const pool = includePlanned ? MODEL_REGISTRY : ACTIVE_MODEL_DEFINITIONS
  return pool.find((entry) => {
    if (normalized === entry.id) return true
    if (!entry.allowDatedAlias) return false
    return new RegExp(`^${entry.id.replaceAll('.', '\\.')}\\-\\d{4}-\\d{2}-\\d{2}$`).test(normalized)
  }) || null
}

export function resolveModelCapabilities(model = '') {
  const entry = findModelDefinition(model, { includePlanned: false })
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
    customSize: entry.customSize,
    limits: entry.limits,
    transparent: entry.transparent,
    sizes: [...entry.sizes],
    qualities: [...entry.qualities],
    defaultQuality: entry.defaultQuality,
    label: entry.label,
  }
}
