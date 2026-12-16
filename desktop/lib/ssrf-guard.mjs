import dns from 'node:dns/promises'
import net from 'node:net'

export function isPrivateOrReservedIp(ip) {
  const clean = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0]
  if (net.isIPv4(clean)) {
    const [a, b] = clean.split('.').map(Number)
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true // AWS/Azure/GCP IMDS 169.254.169.254 & link-local
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT & Alibaba Cloud IMDS 100.100.100.200
    if (a >= 224) return true
    return false
  }
  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true
    if (/^fe[89ab][0-9a-f]*:/.test(clean)) return true // fe80::/10 link-local
    if (/^f[cd][0-9a-f]{2}:/.test(clean)) return true // fc00::/7 ULA
    if (clean.startsWith('::ffff:')) {
      const tail = clean.slice('::ffff:'.length)
      if (net.isIPv4(tail)) return isPrivateOrReservedIp(tail)
      return true
    }
    return false
  }
  return false
}

export function assertSafeEndpointUrl(rawUrl, options = {}) {
  if (process.env.STUDIO_OFFLINE === '1') throw Object.assign(new Error('纯本地模式已禁用外部模型请求'), { status: 403 })
  const value = String(rawUrl || '').trim()
  if (!value) {
    throw Object.assign(new Error('请输入模型服务 Endpoint'), { status: 400 })
  }
  let endpoint
  try {
    endpoint = new URL(value)
  } catch {
    throw Object.assign(new Error('Endpoint URL 格式无效。'), { status: 400 })
  }
  if (endpoint.username || endpoint.password || endpoint.hash || (!options.allowQuery && endpoint.search)) {
    throw Object.assign(new Error('Endpoint 不允许嵌入凭据、查询参数或片段。'), { status: 400 })
  }
  const hostname = endpoint.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const allowHttpLoopback =
    (options.allowHttpLoopback ?? process.env.ALLOW_HTTP_LOOPBACK === '1') &&
    hostname === '127.0.0.1'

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

export async function assertSafeOutboundUrl(rawUrl, options = {}) {
  const endpoint = assertSafeEndpointUrl(rawUrl, options)
  const hostname = endpoint.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const allowHttpLoopback =
    (options.allowHttpLoopback ?? process.env.ALLOW_HTTP_LOOPBACK === '1') &&
    hostname === '127.0.0.1'

  if (allowHttpLoopback || net.isIP(hostname) || hostname.endsWith('.invalid')) {
    return endpoint
  }

  const lookup = options.lookupFn || ((host) => dns.lookup(host, { all: true, verbatim: true }))
  let records
  try {
    records = await lookup(hostname)
  } catch (error) {
    throw Object.assign(new Error(`无法解析 Endpoint 域名 (${hostname})：${error.message || error}`), { status: 502 })
  }

  const list = Array.isArray(records) ? records : records ? [records] : []
  if (!list.length) {
    throw Object.assign(new Error(`Endpoint 域名 (${hostname}) 未返回有效解析记录。`), { status: 502 })
  }

  for (const entry of list) {
    const address = typeof entry === 'string' ? entry : entry?.address
    if (!address || isPrivateOrReservedIp(address)) {
      throw Object.assign(
        new Error(`安全限制：Endpoint 域名解析结果 (${address || 'unknown'}) 指向受限内网或云元数据地址，已阻断请求。`),
        { status: 400 },
      )
    }
  }

  return endpoint
}

export async function safeUpstreamFetch(url, init = {}, options = {}) {
  const target = await assertSafeOutboundUrl(url instanceof URL ? url.toString() : String(url), options)
  const fetchImpl = options.fetchFn || globalThis.fetch
  return fetchImpl(target, {
    ...init,
    redirect: 'error',
  })
}
