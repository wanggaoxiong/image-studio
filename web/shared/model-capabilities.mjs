// Verified against official OpenAI model pages and image-generation guide on 2026-09-16.
// Azure deployment names may differ: persist capabilityModel separately from model.
export const MODEL_IDS = [
  'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst',
  'gpt-image-2',
  'gpt-image-1.5',
]
export const BASE_SIZES = ['1024x1024', '1536x1024', '1024x1536']
export const CUSTOM_LIMITS = {
  step: 16, maxEdge: 3840, minPixels: 655360, maxPixels: 8294400, maxRatio: 3,
  experimentalPixels: 2560 * 1440,
}
const largeSizes = [...BASE_SIZES, '1536x864', '864x1536', '2048x2048',
  '2048x1152', '1152x2048', '2560x1440', '1440x2560', '3840x2160', '2160x3840']

export function canonicalModel(model = '') {
  model = String(model || '').trim()
  return MODEL_IDS.find((id) => model === id ||
    new RegExp(`^${id.replaceAll('.', '\\.')}\\-\\d{4}-\\d{2}-\\d{2}$`).test(model)) || ''
}

export function getModelCapabilities(model = '') {
  const id = canonicalModel(model)
  const is25 = id.startsWith('gpt-image-2.5-')
  const customSize = is25 || id === 'gpt-image-2'
  return {
    id, known: Boolean(id), customSize, limits: CUSTOM_LIMITS,
    transparent: is25 || id === 'gpt-image-1.5',
    sizes: [...(customSize ? largeSizes : BASE_SIZES), 'auto'],
    qualities: is25 ? ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] : ['auto', 'low', 'medium', 'high'],
    defaultQuality: is25 ? 'auto' : id === 'gpt-image-2' ? 'low' : 'high',
    label: id === 'gpt-image-2.5-flare' ? 'Flare · 快速创作'
      : id === 'gpt-image-2.5-sunburst' ? 'Sunburst · 精细编辑' : id || '未识别模型',
  }
}

export function parseDimensions(size) {
  const match = /^(\d+)x(\d+)$/.exec(size || '')
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null
}

export function validateSize(model, size) {
  if (size === 'auto') return ''
  const caps = getModelCapabilities(model)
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

export function validateImageOptions(model, payload) {
  const caps = getModelCapabilities(model)
  const error = validateSize(model, payload.size || '1024x1024')
  if (error) return error
  if (!caps.qualities.includes(payload.quality || caps.defaultQuality)) return '当前模型不支持所选质量档位。'
  if (!['auto', 'transparent', 'opaque'].includes(payload.background || 'auto')) return '输出背景参数无效。'
  if (payload.background === 'transparent' && !caps.transparent) return '当前模型不支持透明背景。'
  return ''
}

// Switching a connection never rewrites a project's output settings.
export function outputCompatibilityErrors(model, {size, quality, background, customSize = false}) {
  const caps=getModelCapabilities(model),errors=[]
  if(customSize && !caps.customSize)errors.push('当前模型不支持自定义尺寸，请手动选择标准尺寸或切换连接。')
  else {const error=validateSize(model,size);if(error)errors.push(`尺寸：${error}`)}
  if(!caps.qualities.includes(quality))errors.push(`当前模型不支持质量 ${quality}，请手动选择支持的质量档位。`)
  if(background==='transparent' && !caps.transparent)errors.push('当前模型不支持透明背景，请手动选择其他背景或切换连接。')
  return errors
}
