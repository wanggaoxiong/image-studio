import { installedModels, runNative } from '../lib/native-engine.mjs'
import { enterpriseGateway } from './enterprise.mjs'
import { runComfy } from './comfy.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { normalizeProviderImages } from './index.mjs'

function invalid(message) { throw Object.assign(new Error(message), { status: 400 }) }
export function localProfile(input) {
  const kind = input?.kind
  if (kind === 'native') return { kind, model: String(input.model || ''), cpu: input.cpu === true }
  if (!['images', 'comfy'].includes(kind)) invalid('不支持此本地引擎')
  const port = Number(input.port)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) invalid('请输入 1024–65535 的服务端口')
  const model = String(input.model || '').trim()
  if (!model || model.length > 160 || /[\x00-\x1f]/.test(model)) invalid('请输入模型名称')
  return { kind, port, model }
}

// Only desktop bound to loopback may configure a local provider. Never reuse a cloud key.
export function createLocalModels({ dataDir, studioMode, host, locked }) {
  const enabled = studioMode === 'desktop' && host === '127.0.0.1' && !locked
  const file = path.join(dataDir, 'local-model.json')
  let profile = enterpriseGateway(process.env)
  if (enabled && fs.existsSync(file)) {
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!stored.id) invalid('本机模型配置需要重新确认')
    profile = { ...localProfile(stored), id: stored.id }
  }
  return {
    enabled, get current() { return profile },
    async configure(input) {
      if (!enabled) throw Object.assign(new Error('当前部署不允许配置本机引擎'), { status: 403 })
      if (input.action === 'disable') {
        fs.rmSync(file, { force: true }); profile = null
        return { ok: true }
      }
      const draft = localProfile(input)
      const available = draft.kind === 'native' ? await installedModels(dataDir) : await listLocalModels(draft)
      if (input.action === 'probe') return { available }
      if (input.action !== 'enable' || !available.includes(draft.model)) invalid('模型不在推理服务的可用列表中')
      const next = { ...draft, id: randomUUID() }
      const temp = `${file}.${next.id}.tmp`
      fs.writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
      fs.renameSync(temp, file)
      profile = next
      return { ok: true }
    },
  }
}

// Fixed endpoints only. Never resolve an output URL supplied by an inference service.
export async function localRequest(profile, route, { signal, body, binary = false, timeout = 10_000 } = {}) {
  const deadline = AbortSignal.timeout(timeout)
  const enterprise = profile.kind === 'enterprise'
  const base = enterprise ? process.env.STUDIO_ENTERPRISE_IMAGES_URL.replace(/\/v1\/?$/, '') : `http://127.0.0.1:${profile.port}`
  const headers = { 'Content-Type': 'application/json' }
  if (enterprise && process.env.STUDIO_ENTERPRISE_TOKEN) headers.Authorization = `Bearer ${process.env.STUDIO_ENTERPRISE_TOKEN}`
  const response = await fetch(`${base}${route}`, {
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline, redirect: 'error',
    ...(body ? { method: 'POST', headers, body: JSON.stringify(body) } : {}),
  })
  if (!response.ok || !response.body) throw new Error(`本机推理服务请求失败 (${response.status})`)
  const chunks = []
  let total = 0
  for await (const part of response.body) {
    total += part.length
    if (total > 96 * 1024 ** 2) throw new Error('本机模型返回内容过大')
    chunks.push(part)
  }
  const bytes = Buffer.concat(chunks)
  return binary ? bytes : JSON.parse(bytes.toString())
}
export async function listLocalModels(profile) {
  if (profile.kind === 'comfy') {
    const models = await localRequest(profile, '/models/checkpoints')
    return models.filter(name => typeof name === 'string' && /\.safetensors$/i.test(name)).slice(0, 1000)
  }
  const response = await localRequest(profile, '/v1/models')
  return (response.data || []).map(item => item.id).filter(id => typeof id === 'string').slice(0, 1000)
}
export async function generateLocal(profile, payload, signal, stage, root) {
  signal.throwIfAborted()
  const size = payload.size === 'auto' ? '1024x1024' : payload.size
  if (profile.kind === 'native') return runNative(root, profile, { ...payload, size }, signal, stage)
  if (profile.kind === 'comfy') return runComfy(localRequest, profile, { ...payload, size }, signal, stage)
  const response = await localRequest(profile, '/v1/images/generations', {
    body: { model: profile.model, size, n: payload.n, prompt: payload.prompt, response_format: 'b64_json' },
    signal, timeout: 600_000,
  })
  return { images: normalizeProviderImages(response).map(image => image?.dataUrl ? image : null) }
}
