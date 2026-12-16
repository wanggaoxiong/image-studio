// Verified against official OpenAI model pages and image-generation guide on 2026-09-16.
// Azure deployment names may differ: persist capabilityModel separately from model.
// Delegates canonical model capability definitions to web/shared/provider-registry.mjs.
import {
  ACTIVE_MODEL_IDS,
  BASE_SIZES as REGISTRY_BASE_SIZES,
  CUSTOM_LIMITS as REGISTRY_CUSTOM_LIMITS,
  findModelDefinition,
  resolveModelCapabilities,
} from './provider-registry.mjs'

export const MODEL_IDS = [...ACTIVE_MODEL_IDS]
export const BASE_SIZES = [...REGISTRY_BASE_SIZES]
export const CUSTOM_LIMITS = REGISTRY_CUSTOM_LIMITS

export function canonicalModel(model = '', customModels = []) {
  return findModelDefinition(model, { includePlanned: false, customModels })?.id || ''
}

export function getModelCapabilities(model = '', customModels = []) {
  if (model === 'studio-byom') return {
    id: model, label: '自有推理 · 文生图', known: true, customSize: false, transparent: false,
    sizes: [...BASE_SIZES, 'auto'], qualities: ['auto','low','medium','high'], defaultQuality: 'auto', limits: CUSTOM_LIMITS,
  }
  return resolveModelCapabilities(model, customModels)
}

export function parseDimensions(size) {
  const match = /^(\d+)x(\d+)$/.exec(size || '')
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null
}

export function validateSize(model, size, customModels = []) {
  if (size === 'auto') return ''
  const caps = getModelCapabilities(model, customModels)
  if (!caps.customSize) return BASE_SIZES.includes(size) ? '' : '当前模型仅支持标准尺寸或自动尺寸。'
  const dimensions = parseDimensions(size)
  if (!dimensions) return '请输入完整的宽度和高度。'
  const { width, height } = dimensions
  if (!width || !height || width % 16 || height % 16) return '宽度和高度必须是大于 0 的 16 的倍数。'
  if (Math.max(width, height) > CUSTOM_LIMITS.maxEdge) return '任意单边不能超过 3840 px。'
  if (Math.max(width, height) / Math.min(width, height) > 3) return '宽高比必须在 1:3～3:1 之间。'
  const pixels = width * height
  if (pixels < CUSTOM_LIMITS.minPixels || pixels > CUSTOM_LIMITS.maxPixels) {
    return '总像素必须在 655,360～8,294,400 之间（不是 3840 × 3840）。'
  }
  return ''
}

export function isExperimentalSize(size) {
  const dimensions = parseDimensions(size)
  return Boolean(dimensions && dimensions.width * dimensions.height > CUSTOM_LIMITS.experimentalPixels)
}

// Only used for the explicit "fit original" action; manual input is never silently clamped.
export function fitDimensions(width, height) {
  const ratio = Math.min(3, Math.max(1 / 3, (Number(width) || 1024) / (Number(height) || 1024)))
  const pixels = Math.min(CUSTOM_LIMITS.maxPixels, Math.max(CUSTOM_LIMITS.minPixels,
    (Number(width) || 1024) * (Number(height) || 1024)))
  let best = { width: 1024, height: 1024 }
  let score = Infinity
  for (let w = 16; w <= 3840; w += 16) {
    for (const h of [Math.floor(w / ratio / 16) * 16, Math.ceil(w / ratio / 16) * 16]) {
      if (validateSize('gpt-image-2.5-flare', `${w}x${h}`)) continue
      const value = Math.abs(Math.log((w / h) / ratio)) * 4 + Math.abs(Math.log(w * h / pixels))
      if (value < score) { score = value; best = { width: w, height: h } }
    }
  }
  return best
}

export function validateImageOptions(model, payload, customModels = []) {
  const caps = getModelCapabilities(model, customModels)
  const error = validateSize(model, payload.size || '1024x1024', customModels)
  if (error) return error
  if (!caps.qualities.includes(payload.quality || caps.defaultQuality)) return '当前模型不支持所选质量档位。'
  if (!['auto', 'transparent', 'opaque'].includes(payload.background || 'auto')) return '输出背景参数无效。'
  if (payload.background === 'transparent' && !caps.transparent) return '当前模型不支持透明背景。'
  return ''
}

// Compare slots may have different fallbacks. Quote exactly what the server will submit.
export function resolveComparisonOptions(model, { size, quality, background }, customModels = []) {
  const caps = getModelCapabilities(model, customModels)
  const supported = caps.sizes.includes(size) || (caps.customSize && !validateSize(model, size, customModels))
  return {
    size: supported && size ? size : '1024x1024',
    quality: caps.qualities.includes(quality) ? quality : caps.defaultQuality,
    background: background === 'transparent' && !caps.transparent ? 'opaque' : (background || 'auto'),
  }
}

// Switching a connection never rewrites a project's output settings.
export function outputCompatibilityErrors(model, {size, quality, background, customSize = false}, customModels = []) {
  const caps=getModelCapabilities(model, customModels),errors=[]
  if(customSize && !caps.customSize)errors.push('当前模型不支持自定义尺寸，请手动选择标准尺寸或切换连接。')
  else {const error=validateSize(model,size,customModels);if(error)errors.push(`尺寸：${error}`)}
  if(!caps.qualities.includes(quality))errors.push(`当前模型不支持质量 ${quality}，请手动选择支持的质量档位。`)
  if(background==='transparent' && !caps.transparent)errors.push('当前模型不支持透明背景，请手动选择其他背景或切换连接。')
  return errors
}
