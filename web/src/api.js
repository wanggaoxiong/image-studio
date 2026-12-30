import { followJob } from './jobRecovery.mjs'
const ACCESS_STORAGE_KEY = 'image-studio-access-token'
let sessionPromise = null
let memorySessionByok = null
if (typeof window !== 'undefined') window.addEventListener?.('studio:recovered', () => { sessionPromise = null })

function readAccessToken() {
  try {
    return typeof window !== 'undefined' ? (window.sessionStorage.getItem(ACCESS_STORAGE_KEY) || '') : ''
  } catch {
    return ''
  }
}

function writeAccessToken(value) {
  try {
    if (typeof window === 'undefined') return
    if (value) window.sessionStorage.setItem(ACCESS_STORAGE_KEY, value)
    else window.sessionStorage.removeItem(ACCESS_STORAGE_KEY)
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function maskKey(value) {
  const text = String(value || '').trim()
  if (!text) return ''
  if (text.length <= 8) return `${text.slice(0, 2)}***${text.slice(-2)}`
  return `${text.slice(0, 4)}***${text.slice(-4)}`
}

export function setSessionByokConnection(input = {}) {
  const baseUrl = String(input.baseUrl || '').trim().replace(/\/+$/, '')
  const apiKey = String(input.apiKey || '').trim()
  const model = String(input.model || '').trim() || 'gpt-image-2.5-flare'
  const capabilityModel = String(input.capabilityModel || '').trim()
  const apiVersion = String(input.apiVersion || '').trim()
  const provider = String(input.provider || 'azure-openai').trim()
  const extraParams = input.extraParams && typeof input.extraParams === 'object' ? input.extraParams : {}
  const profileName = String(input.profileName || '').trim() || '当前会话密钥'
  if (!baseUrl) throw new Error('请输入 Endpoint（HTTPS）')
  let parsed
  try { parsed = new URL(baseUrl) } catch { throw new Error('Endpoint URL 格式无效。') }
  if (parsed.protocol !== 'https:' && parsed.hostname !== '127.0.0.1') {
    throw new Error('Endpoint 必须使用 HTTPS。')
  }
  if (!apiKey) throw new Error('请输入当前会话使用的 API Key')
  memorySessionByok = { profileName, baseUrl, apiKey, model, capabilityModel, apiVersion, provider, extraParams }
  return getSessionByokSummary()
}

export function clearSessionByokConnection() {
  memorySessionByok = null
}

export function getSessionByokSummary() {
  if (!memorySessionByok) return null
  return {
    activeProfileId: 'session-byok',
    activeProfileName: memorySessionByok.profileName,
    baseUrl: memorySessionByok.baseUrl,
    model: memorySessionByok.model,
    capabilityModel: memorySessionByok.capabilityModel,
    apiVersion: memorySessionByok.apiVersion || 'v1',
    hasApiKey: true,
    maskedApiKey: maskKey(memorySessionByok.apiKey),
    provider: 'session-byok',
    source: 'session-byok',
    requiresSetup: false,
  }
}

let sessionMeta = { studioMode: 'desktop', preferAsyncJobs: false }

// Classify browser transport failures only. HTTP responses still carry the upstream diagnosis.
async function studioFetch(url, options) {
  try { return await fetch(url, options) }
  catch (cause) {
    if (cause?.name !== 'TypeError' || !/failed to fetch|fetch failed|networkerror|load failed|network request failed/i.test(cause.message)) throw cause
    sessionPromise = null
    const host = globalThis.location?.host
    const target = host ? `（${host}）` : ''
    const notice = url.startsWith('/api/config') ? '请保留填写内容，恢复连接后再核对配置。尚未收到服务端确认。' : '请检查网络与服务状态。已提交任务请先找回，不要重复提交。'
    throw Object.assign(new Error(`浏览器未能连接 Image Studio 服务${target}。${notice}`), {code:'STUDIO_UNREACHABLE',cause})
  }
}

export function getSessionToken() {
  sessionPromise ||= (async () => {
    const headers = {}
    const accessToken = readAccessToken()
    if (accessToken) headers['X-Studio-Access-Token'] = accessToken
    const response = await studioFetch('/api/session', { credentials: 'same-origin', headers })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      if (response.status === 401 && payload?.requiresAccessToken) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('studio:access-required', {
            detail: { message: payload.error || '请输入访问口令解锁 Web 工作台' },
          }))
        }
        throw Object.assign(new Error(payload.error || '请输入访问口令解锁 Web 工作台'), { requiresAccessToken: true })
      }
      throw new Error(payload?.error || '本地会话初始化失败，请重新打开应用。')
    }
    sessionMeta = {
      offline: Boolean(payload.offline),
      studioMode: payload.studioMode || 'desktop',
      preferAsyncJobs: Boolean(payload.studioMode === 'saas' || (typeof window !== 'undefined' && window.location.protocol === 'https:')),
    }
    return payload.token
  })().catch((error) => { sessionPromise = null; throw error })
  return sessionPromise
}

export async function unlockStudioAccess(rawToken) {
  const token = String(rawToken || '').trim()
  if (!token) throw new Error('请输入访问口令')
  writeAccessToken(token)
  sessionPromise = null
  try {
    await getSessionToken()
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('studio:access-unlocked'))
    }
  } catch (error) {
    writeAccessToken('')
    throw error
  }
}

export async function isLocalOnly() { await getSessionToken(); return Boolean(sessionMeta.offline) }

export async function apiFetch(url, options = {}) {
  const token = await getSessionToken()
  const headers = new Headers(options.headers)
  headers.set('X-Image-Studio-Token', token)
  let nextOptions = { ...options, headers, credentials: 'same-origin' }
  if (memorySessionByok && (url === '/api/images/generate' || url === '/api/images/edit' || url === '/api/images/compare' || url === '/api/jobs' || url === '/api/audio/transcribe' || url === '/api/layers/plan') && typeof options.body === 'string') {
    try {
      const parsed = JSON.parse(options.body)
      nextOptions = {
        ...nextOptions,
        body: JSON.stringify({
          ...parsed,
          sessionConnection: {
            profileName: memorySessionByok.profileName,
            provider: memorySessionByok.provider,
            baseUrl: memorySessionByok.baseUrl,
            apiKey: memorySessionByok.apiKey,
            model: memorySessionByok.model,
            capabilityModel: memorySessionByok.capabilityModel,
            apiVersion: memorySessionByok.apiVersion,
            extraParams: memorySessionByok.extraParams,
          },
        }),
      }
    } catch {
      // Leave non-JSON bodies untouched.
    }
  }
  const response = await studioFetch(url, nextOptions)
  if (response.status === 401) sessionPromise = null
  return response
}

function generationError(data, fallback) {
  if (data.errorCode === 'RATES_UPDATED' && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('studio:rates-updated'))
  }
  return Object.assign(new Error(data.error || fallback), { code: data.errorCode })
}

/**
 * Cloudflare-Tunnel Safe Generation Caller:
 * In SaaS / HTTPS public mode, uses `<1s` HTTP 202 `/api/jobs` + bounded polling (`/api/jobs/:id`)
 * to prevent Cloudflare's 100-second HTTP 524 proxy timeout on 4K / multi-image runs.
 * In local loopback desktop mode, calls `/api/images/${kind}` directly for 0-overhead compatibility.
 */
export async function executeCloudflareSafeImageJob(kind, bodyObj, { onStage, persistent = false } = {}) {
  await getSessionToken()
  if (!persistent && !bodyObj.localModelId && !sessionMeta.preferAsyncJobs && !(sessionMeta.studioMode === 'web' && bodyObj.projectId)) {
    const res = await apiFetch(`/api/images/${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw generationError(data, '图片请求失败')
    return data
  }

  const key = bodyObj.idempotencyKey || crypto.randomUUID()
  let data
  try {
    const res = await apiFetch('/api/jobs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({ ...bodyObj, idempotencyKey: key, kind }),
    })
    if (res.status >= 400 && res.status < 500 && res.status !== 408) {
      throw Object.assign(generationError(await res.json().catch(() => ({})), '提交生成任务失败'), { rejected: true })
    }
    if (res.ok) data = await res.json()
  } catch (error) {
    if (error.rejected) throw error
    // Response lost, not necessarily the request. Look up the same idempotency key.
  }
  if (data?.status === 'succeeded' && data.result) return data.result
  if (data?.status === 'failed') throw generationError(data, '图片生成失败')
  return followJob({ timeout: bodyObj.localModelId ? 1800_000 : undefined, jobId: data?.jobId, key, projectId: bodyObj.projectId, read: readJob, onStage })
}

export async function readJob(url, method = 'GET') {
  const res = await apiFetch(url, { method, cache: 'no-store', signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw Object.assign(new Error('无法读取云端任务，请核对登录状态和网络。'), { status: res.status })
  return res.json()
}
