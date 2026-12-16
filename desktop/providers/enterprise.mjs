import { createHash } from 'node:crypto'

// This is an operator-provisioned private gateway, never a tenant-supplied URL.
export function enterpriseGateway(env) {
  const endpoint = env.STUDIO_ENTERPRISE_IMAGES_URL
  if (!endpoint) return null
  const model = env.STUDIO_ENTERPRISE_MODEL?.trim()
  if (env.STUDIO_MODE !== 'web' || !model || env.LOCK_SERVER_CONFIG !== '1' || env.ALLOW_SESSION_BYOK !== '0') {
    throw new Error('企业网关必须使用 web 模式、固定模型、锁定连接并关闭会话 BYOK')
  }
  const url = new URL(endpoint)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.match(/\/v1\/?$/)) {
    throw new Error('企业网关必须使用 HTTPS 和 /v1 路径')
  }
  const id = createHash('sha256').update(JSON.stringify([endpoint, model])).digest('hex')
  return { id, kind: 'enterprise', model }
}
