import { openSecret, sealSecret } from './secret-vault.mjs'
import { assertSafeEndpointUrl } from './ssrf-guard.mjs'
import { visionConfigured } from './commerce-director.mjs'

const storageKey = 'commerce_vision_connection_v1'
function invalid(message, status = 400) {
  throw Object.assign(new Error(message), { status })
}

// Do not let an endpoint change redirect an existing server-side credential.
export function visionEndpoint(raw, auth) {
  if (typeof raw !== 'string' || raw.length > 2048) invalid('请填写有效的视觉服务地址。')
  const url = assertSafeEndpointUrl(raw, { allowHttpLoopback: false })
  let path = url.pathname.replace(/\/+$/, '')
  if (!path) path = auth === 'api-key' ? '/openai/v1' : '/v1'
  if (/\/v1$/.test(path)) path += '/chat/completions'
  if (!path.endsWith('/chat/completions'))
    invalid('请填写资源根地址、v1 基址或完整的 /chat/completions 地址，不要填生图接口。')
  url.pathname = path
  return url.href
}
function model(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 160 || /[\s/?#]/.test(value.trim()))
    invalid('请填写有效的多模态模型或部署名称，不是 URL。')
  return value.trim()
}
export function visionSettings(db, vault, env = process.env) {
  const managed = visionConfigured(env)
  function read() {
    if (managed)
      return {
        endpoint: env.STUDIO_VISION_ENDPOINT,
        model: env.STUDIO_VISION_MODEL,
        reviewModel: env.STUDIO_VISION_REVIEW_MODEL || '',
        auth: env.STUDIO_VISION_AUTH === 'api-key' ? 'api-key' : 'bearer',
        key: env.STUDIO_VISION_KEY,
      }
    const saved = db.getMeta(storageKey, '')
    return saved ? JSON.parse(openSecret(saved, vault)) : null
  }
  function summary() {
    const config = read()
    if (!config) return { available: false }
    const { endpoint, model, reviewModel, auth } = config
    return { available: true, managed, endpoint, model, reviewModel, auth }
  }
  function draft(input) {
    if (managed) invalid('当前连接由服务端环境变量管理。', 403)
    if (!['api-key', 'bearer'].includes(input?.auth)) invalid('请选择认证方式。')
    const endpoint = visionEndpoint(input.endpoint, input.auth)
    let key = typeof input.key === 'string' ? input.key.trim() : ''
    if (!key) {
      const old = read()
      if (!old || endpoint !== old.endpoint || input.auth !== old.auth)
        invalid('首次设置或更换地址、认证方式时，请重新填写视觉服务密钥。')
      key = old.key
    }
    if (key.length > 4096 || !/^[\x21-\x7e]+$/.test(key)) invalid('密钥格式无效。')
    return {
      endpoint,
      key,
      auth: input.auth,
      model: model(input.model),
      reviewModel: input.reviewModel ? model(input.reviewModel) : '',
    }
  }
  function save(input) {
    if (managed) invalid('当前连接由服务端环境变量管理。', 403)
    if (input?.action === 'clear') db.setMeta(storageKey, '')
    else if (input?.action === 'save') db.setMeta(storageKey, sealSecret(JSON.stringify(draft(input)), vault))
    else invalid('不支持的视觉设置操作。')
    return summary()
  }
  function runtime(mode, config = read()) {
    if (!config) return {}
    return {
      STUDIO_VISION_ENDPOINT: config.endpoint,
      STUDIO_VISION_KEY: config.key,
      STUDIO_VISION_AUTH: config.auth,
      STUDIO_VISION_MODEL: (mode === 'review' && config.reviewModel) || config.model,
    }
  }
  return { summary, save, runtime, draft }
}
