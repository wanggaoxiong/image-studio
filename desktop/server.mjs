import { createServer } from 'node:http'
import { mkdir, readFile, rename, stat, writeFile, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { URL, fileURLToPath } from 'node:url'
import { assertSafeEndpointUrl, safeUpstreamFetch } from './lib/ssrf-guard.mjs'
import { maskSecret, openSecret, sealSecret } from './lib/secret-vault.mjs'
import { scanOrphanAssets, sweepOrphanAssets } from './lib/asset-gc.mjs'
import { createStudioDatabases, describeDeploymentTopology, generateSortableId } from './lib/db-core.mjs'
import { createAuthRbacController, formatSessionCookie, parseCookies, SESSION_COOKIE_NAME } from './lib/auth-rbac.mjs'
import { renderReadOnlyShareHtml, renderShareNotFoundHtml } from './lib/share-page.mjs'
import { signGuardianRequest, verifyGuardianSignature } from './lib/guardian-hmac.mjs'
import { buildPlatformScript } from './lib/build-scripts.mjs'
import { renderStudioIconPngBuffer } from './lib/png-icon.mjs'
import { dataUrlToBuffer, executeProviderEdit, executeProviderGenerate, probeProviderConnection } from './providers/index.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const sharedDir = existsSync(path.join(__dirname, 'shared/model-capabilities.mjs'))
  ? new URL('./shared/', import.meta.url)
  : new URL('../web/shared/', import.meta.url)

const { getModelCapabilities, canonicalModel, validateImageOptions } = await import(new URL('model-capabilities.mjs', sharedDir).href)
const { PROVIDERS, listModels, normalizeCustomModelDefinition, sanitizeExtraParams } = await import(new URL('provider-registry.mjs', sharedDir).href)
const { MODEL_BASE_PRICE_MICROS, estimateTaskCost, reconcileUsageCost, singleImageEstimateMicros } = await import(new URL('finops-estimator.mjs', sharedDir).href)
const { sanitizeWorkspace } = await import(new URL('project-schema.mjs', sharedDir).href)
const { compileLayeredSceneSpec } = await import(new URL('layered-canvas.mjs', sharedDir).href)
const { renderDefaultStudioMarkSvg } = await import(new URL('brand-logo.mjs', sharedDir).href)

const port = Number(process.env.PORT || 8798)
const host = process.env.HOST || '127.0.0.1'
const studioMode = process.env.STUDIO_MODE === 'web' ? 'web' : 'desktop'
const staticDir = process.env.STATIC_DIR || path.resolve(__dirname, '..', 'web', 'dist')
const configPath = process.env.CONFIG_PATH || path.resolve(__dirname, '..', '.local', 'image-studio.config.json')
const dataDir = process.env.DATA_DIR || process.env.USER_DATA_DIR || path.dirname(configPath)
const vaultOptions = { keyDir: dataDir }
const buildInfoPath =
  process.env.BUILD_INFO_PATH ||
  (existsSync(path.join(__dirname, 'build-info.json'))
    ? path.join(__dirname, 'build-info.json')
    : path.resolve(__dirname, '..', 'build-info.json'))
const packageJsonPath = existsSync(path.join(__dirname, 'package.json'))
  ? path.join(__dirname, 'package.json')
  : path.resolve(__dirname, '..', 'package.json')
const defaultRepository = 'wanggaoxiong/image-studio'
const defaultBaseUrl = process.env.AZURE_OPENAI_BASE_URL || ''
const defaultApiKey = process.env.AZURE_OPENAI_API_KEY
const defaultModel = process.env.AZURE_OPENAI_IMAGE_MODEL || 'gpt-image-2.5-flare'
const defaultApiVersion = process.env.AZURE_OPENAI_API_VERSION || ''
const defaultProvider = process.env.IMAGE_STUDIO_PROVIDER || 'azure-openai'
const lockServerConfig = process.env.LOCK_SERVER_CONFIG === '1'
const allowSessionByokEnv = process.env.ALLOW_SESSION_BYOK !== '0'
const studioAccessToken = String(process.env.STUDIO_ACCESS_TOKEN || '').trim()
const guardianSidecarUrl = String(process.env.GUARDIAN_SIDECAR_URL || '').trim().replace(/\/+$/, '')
const guardianSharedSecret = String(process.env.GUARDIAN_SHARED_SECRET || '').trim()

const studioDb = createStudioDatabases(dataDir)
const authRbac = createAuthRbacController(studioDb, vaultOptions)
if (process.env.SEED_DEMO_DATA === '1') {
  studioDb.seedDemoDataIfAllowed('demo')
}

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

function sendJson(response, status, payload, extraHeaders = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(response.allowedOrigin ? {
      'Access-Control-Allow-Origin': response.allowedOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,X-Image-Studio-Token,X-Image-New-Token,X-Studio-Access-Token',
      'Vary': 'Origin',
    } : {}),
    ...extraHeaders,
  })
  response.end(JSON.stringify(payload))
}

function getCustomModels() {
  return studioDb.listCustomModels()
}

function inferProviderFromModel(model, explicitProvider = '', customModels = []) {
  const cleanProvider = String(explicitProvider || '').trim()
  if (cleanProvider && PROVIDERS[cleanProvider]) return cleanProvider
  const caps = getModelCapabilities(model, customModels)
  if (caps.known && caps.provider && PROVIDERS[caps.provider]) return caps.provider
  return 'azure-openai'
}

function normalizeEditableConfig(input = {}, customModels = getCustomModels()) {
  const model = String(input.model || '').trim() || 'gpt-image-2.5-flare'
  const capabilityModel = canonicalModel(model, customModels) || canonicalModel(input.capabilityModel, customModels)
  const provider = inferProviderFromModel(capabilityModel || model, input.provider, customModels)
  let extraParams = {}
  if (input.extraParams !== undefined) {
    extraParams = sanitizeExtraParams(input.extraParams)
  }
  return {
    profileId: String(input.profileId || input.id || '').trim(),
    profileName: String(input.profileName || input.name || '').trim(),
    provider,
    baseUrl: String(input.baseUrl || '').trim().replace(/\/+$/, ''),
    apiKey: String(input.apiKey || '').trim(),
    model,
    capabilityModel,
    apiVersion: String(input.apiVersion || '').trim(),
    authHeader: String(input.authHeader || '').trim(),
    extraParams,
  }
}

function normalizeProfile(input = {}, customModels = getCustomModels()) {
  const normalized = normalizeEditableConfig(input, customModels)
  return {
    id: normalized.profileId || crypto.randomUUID(),
    name: normalized.profileName || '默认环境',
    provider: normalized.provider,
    baseUrl: normalized.baseUrl,
    apiKey: normalized.apiKey,
    model: normalized.model,
    capabilityModel: normalized.capabilityModel,
    apiVersion: normalized.apiVersion,
    authHeader: normalized.authHeader,
    extraParams: normalized.extraParams,
    updatedAt:
      typeof input.updatedAt === 'string' && input.updatedAt
        ? input.updatedAt
        : new Date().toISOString(),
  }
}

function normalizeStoredConfigShape(input = {}, { unseal = false } = {}) {
  const customModels = getCustomModels()
  const decodeProfile = (raw) => {
    const plainKey = unseal && raw?.apiKey ? openSecret(raw.apiKey, vaultOptions) : String(raw?.apiKey || '').trim()
    return normalizeProfile({ ...raw, apiKey: plainKey }, customModels)
  }

  if (Array.isArray(input.profiles)) {
    const profiles = input.profiles
      .map(decodeProfile)
      .filter((profile) => profile.baseUrl || profile.apiKey || profile.model)
    return {
      version: 2,
      activeProfileId: String(input.activeProfileId || '').trim() || profiles[0]?.id || '',
      profiles,
    }
  }

  if (input.baseUrl || input.apiKey || input.model || input.apiVersion) {
    const legacyProfile = decodeProfile({
      id: input.profileId || input.id || crypto.randomUUID(),
      name: input.profileName || input.name || '默认环境',
      provider: input.provider,
      baseUrl: input.baseUrl,
      apiKey: input.apiKey,
      model: input.model,
      capabilityModel: input.capabilityModel,
      apiVersion: input.apiVersion,
      authHeader: input.authHeader,
      extraParams: input.extraParams,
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
    provider: profile.provider || 'azure-openai',
    baseUrl: profile.baseUrl,
    model: profile.model,
    capabilityModel: profile.capabilityModel,
    apiVersion: profile.apiVersion || 'v1',
    authHeader: profile.authHeader || '',
    extraParams: profile.extraParams || {},
    hasApiKey: Boolean(profile.apiKey),
    maskedApiKey: maskSecret(profile.apiKey),
    updatedAt: profile.updatedAt,
    isActive: profile.id === activeProfileId,
    source: 'saved-config',
  }
}

function getEnvProfile() {
  const customModels = getCustomModels()
  return {
    id: 'env-default',
    name: '内置默认环境',
    provider: defaultProvider,
    baseUrl: defaultBaseUrl,
    apiKey: defaultApiKey || '',
    model: defaultModel,
    capabilityModel: canonicalModel(defaultModel, customModels),
    apiVersion: defaultApiVersion,
    authHeader: '',
    extraParams: {},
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
      provider: profile.provider || 'azure-openai',
      baseUrl: profile.baseUrl,
      apiKey: '',
      model: profile.model,
      capabilityModel: profile.capabilityModel,
      apiVersion: profile.apiVersion,
      authHeader: profile.authHeader || '',
      extraParams: profile.extraParams || {},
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
      existing.provider = imported.provider || existing.provider
      existing.capabilityModel = imported.capabilityModel
      existing.apiVersion = imported.apiVersion
      existing.authHeader = imported.authHeader || existing.authHeader
      existing.extraParams = imported.extraParams || existing.extraParams
      existing.updatedAt = new Date().toISOString()
      importedIds.set(imported.id, existing.id)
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
        provider: runtimeConfig.provider || 'azure-openai',
        baseUrl: runtimeConfig.baseUrl,
        apiKey: '',
        model: runtimeConfig.model,
        capabilityModel: runtimeConfig.capabilityModel,
        apiVersion: runtimeConfig.apiVersion === 'v1' ? '' : runtimeConfig.apiVersion,
        authHeader: runtimeConfig.authHeader || '',
        extraParams: runtimeConfig.extraParams || {},
        updatedAt: new Date().toISOString(),
      },
    ],
  }
}

async function readStoredConfig() {
  try {
    const text = await readFile(configPath, 'utf-8')
    return normalizeStoredConfigShape(JSON.parse(text), { unseal: true })
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw new Error('连接配置读取失败，已保留原文件，请先恢复配置。')
  }
}

async function saveStoredConfig(nextConfig) {
  const normalized = normalizeStoredConfigShape(nextConfig)
  const sealedDiskPayload = {
    version: 2,
    encryption: 'aes-256-gcm',
    activeProfileId: normalized.activeProfileId,
    profiles: normalized.profiles.map((profile) => ({
      ...profile,
      apiKey: profile.apiKey ? sealSecret(profile.apiKey, vaultOptions) : '',
    })),
  }
  await mkdir(path.dirname(configPath), { recursive: true, mode: 0o700 })
  const tempPath = `${configPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  await writeFile(tempPath, JSON.stringify(sealedDiskPayload, null, 2), { encoding: 'utf8', mode: 0o600 })
  await rename(tempPath, configPath)
  return normalized
}

async function getRuntimeConfig() {
  const customModels = getCustomModels()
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

  const sysSettings = studioDb.getSystemSettings()
  const effectiveAllowByok = allowSessionByokEnv && sysSettings.allowByok

  return {
    baseUrl: effectiveProfile.baseUrl || defaultBaseUrl,
    apiKey: effectiveProfile.apiKey,
    model: effectiveProfile.model || defaultModel,
    capabilityModel:
      effectiveProfile.capabilityModel ||
      canonicalModel(effectiveProfile.model || defaultModel, customModels),
    apiVersion: effectiveProfile.apiVersion || defaultApiVersion,
    provider: effectiveProfile.provider || 'azure-openai',
    authHeader: effectiveProfile.authHeader || '',
    extraParams: effectiveProfile.extraParams || {},
    source: activeStoredProfile ? 'saved-config' : 'env-default',
    hasApiKey: Boolean(effectiveProfile.apiKey),
    maskedApiKey: maskSecret(effectiveProfile.apiKey),
    canEdit: !lockServerConfig,
    allowSessionByok: effectiveAllowByok,
    activeProfileId: activeStoredProfile?.id || envProfile.id,
    activeProfileName: activeStoredProfile?.name || envProfile.name,
    profiles,
    storedProfilesRaw: stored?.profiles || [],
    customModels,
    requiresSetup: !effectiveProfile.baseUrl || !effectiveProfile.apiKey,
    configPath,
  }
}

function resolveSessionRuntimeOverride(runtimeConfig, sessionConnection) {
  if (!sessionConnection || typeof sessionConnection !== 'object') {
    return null
  }
  if (!runtimeConfig.allowSessionByok) {
    throw Object.assign(new Error('当前服务端已禁用会话级自定义密钥（BYOK）。'), { status: 403 })
  }
  const normalized = normalizeEditableConfig(sessionConnection, runtimeConfig.customModels)
  assertSafeEndpointUrl(normalized.baseUrl)
  if (!normalized.apiKey) {
    throw Object.assign(new Error('请输入当前会话的 API Key'), { status: 400 })
  }
  if (!normalized.model) {
    throw Object.assign(new Error('请输入当前会话的模型名称'), { status: 400 })
  }
  return {
    ...runtimeConfig,
    provider: normalized.provider || 'azure-openai',
    baseUrl: normalized.baseUrl,
    apiKey: normalized.apiKey,
    model: normalized.model,
    capabilityModel: normalized.capabilityModel || canonicalModel(normalized.model, runtimeConfig.customModels),
    apiVersion: normalized.apiVersion,
    authHeader: normalized.authHeader,
    extraParams: normalized.extraParams,
    source: 'session-byok',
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

function resolveRequestedBackground(runtimeConfig, requestedBackground) {
  const normalized = String(requestedBackground || 'auto').trim()
  if (!['auto', 'opaque', 'transparent'].includes(normalized)) throw new Error('输出背景参数无效。')
  const caps = getModelCapabilities(runtimeConfig.capabilityModel, runtimeConfig.customModels)
  if (normalized === 'transparent' && !caps.transparent) {
    throw new Error('当前模型不支持透明背景，请选择支持透明通道的模型。')
  }
  return normalized
}

function normalizeImageCount(value) {
  const count = Number.parseInt(String(value ?? '1'), 10)
  if (!Number.isFinite(count) || count < 1) return 1
  return Math.min(10, count)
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
    targetPath = targetStat.isDirectory() ? path.join(normalizedPath, 'index.html') : normalizedPath
    if (!isContained(await realpath(staticDir), await realpath(targetPath))) {
      response.writeHead(403); response.end('Forbidden'); return true
    }
    const body = await readFile(targetPath)
    const relativeStatic = path.relative(path.resolve(staticDir), targetPath).replaceAll(path.sep, '/')
    const isNoCacheFile =
      path.extname(targetPath) === '.html' ||
      relativeStatic === 'sw.js' ||
      relativeStatic === 'manifest.webmanifest'
    const cacheControl = relativeStatic.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : isNoCacheFile
        ? 'no-cache'
        : 'public, max-age=3600'
    response.writeHead(200, {
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': cacheControl,
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https:; frame-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'; worker-src 'self'",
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
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https:; frame-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'; worker-src 'self'",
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

function computeBrandHash(brand) {
  if (!brand || typeof brand !== 'object') return 'default'
  const raw = JSON.stringify([brand.brandName || '', brand.accentColor || '', brand.geometry || '', (brand.svgDataUrl || '').slice(0, 240), (brand.icon192DataUrl || '').slice(-64)])
  return createHash('sha256').update(raw).digest('hex').slice(0, 12)
}

function listLocalLanUrls(listenPort) {
  const urls = []
  try {
    const nets = os.networkInterfaces()
    for (const entries of Object.values(nets)) {
      for (const net of entries || []) {
        if (net && net.family === 'IPv4' && !net.internal && net.address) {
          urls.push(`http://${net.address}:${listenPort}`)
        }
      }
    }
  } catch {}
  return urls
}

async function readSystemVersionPayload() {
  let buildInfo = null
  try { buildInfo = JSON.parse(await readFile(buildInfoPath, 'utf-8')) } catch { buildInfo = null }
  let pkg = null
  if (!buildInfo) {
    try { pkg = JSON.parse(await readFile(packageJsonPath, 'utf-8')) } catch { pkg = null }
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
  const activePort = server.address()?.port || port
  const brandSettings = studioDb.getSystemSettings()?.brandSettings || null

  return {
    name: String(buildInfo?.name || pkg?.name || 'image-studio'),
    productName: String(brandSettings?.brandName || buildInfo?.productName || pkg?.build?.productName || 'Image Studio'),
    brandHash: computeBrandHash(brandSettings),
    version,
    gitTag,
    gitCommitSha,
    gitShortSha,
    branch,
    buildTime,
    channel,
    repository,
    studioMode,
    listenHost: host,
    lanUrls: listLocalLanUrls(activePort),
    topology: describeDeploymentTopology(process.env),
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
        label: 'Ubuntu VM · Docker Compose + Guardian 自愈部署（推荐）',
        category: 'server',
        gitCommand: `git clone ${repositoryUrl}.git && cd image-studio && bash deploy/ubuntu-install.sh`,
        sourceCommand: `unzip Image-Studio-source-*.zip && cd Image-Studio && bash deploy/ubuntu-install.sh`,
        notes: '自动清理 root 缓存、持久化阻断容器访问 169.254.169.254 IMDS、生成加密主密钥并启动 Web + Guardian Sidecar；也可执行 cp .env.docker.example .env && docker compose up -d --build。',
      },
      {
        id: 'aca-cloud',
        label: 'Azure Container Apps · 云原生弹性部署',
        category: 'cloud',
        gitCommand: `git clone ${repositoryUrl}.git && cd image-studio && az containerapp up --name image-studio-web --resource-group rg-image-studio --environment env-image-studio --yaml deploy/aca/container-app.yaml`,
        sourceCommand: `unzip Image-Studio-source-*.zip && cd Image-Studio && az containerapp up --name image-studio-web --resource-group rg-image-studio --environment env-image-studio --yaml deploy/aca/container-app.yaml`,
        notes: '使用同一多架构 GHCR 镜像，支持 PostgreSQL + Azure Blob + System-Assigned Managed Identity 无密连接。',
      },
    ],
  }
}

async function callGuardianSidecar(method, pathname, bodyObj = null) {
  if (!guardianSidecarUrl || !guardianSharedSecret) {
    return null
  }
  const bodyText = bodyObj ? JSON.stringify(bodyObj) : ''
  const ts = String(Date.now())
  const sig = signGuardianRequest(guardianSharedSecret, ts, method, pathname, bodyText)
  const res = await fetch(`${guardianSidecarUrl}${pathname}`, {
    method,
    headers: {
      ...(bodyText ? { 'Content-Type': 'application/json' } : {}),
      'X-Guardian-Timestamp': ts,
      'X-Guardian-Signature': sig,
    },
    ...(bodyText ? { body: bodyText } : {}),
    signal: AbortSignal.timeout(4800), // Bounded <5s wait to prevent NAT silent drop
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok && res.status !== 202) {
    throw Object.assign(new Error(payload.error || `Guardian Sidecar HTTP ${res.status}`), { status: res.status })
  }
  return payload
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

function formatConfigPayload(runtimeConfig, extra = {}, webUser = null) {
  const isPlatformKeyManager = studioMode !== 'web' || webUser?.role === 'owner'
  const userByok = studioMode === 'web' && webUser ? authRbac.getUserByokSummary(webUser.id) : null

  return {
    ...extra,
    studioMode,
    provider: runtimeConfig.provider,
    model: runtimeConfig.model,
    capabilityModel: runtimeConfig.capabilityModel,
    baseUrl: isPlatformKeyManager ? runtimeConfig.baseUrl : '',
    apiVersion: runtimeConfig.apiVersion || 'v1',
    authHeader: isPlatformKeyManager ? runtimeConfig.authHeader || '' : '',
    extraParams: isPlatformKeyManager ? runtimeConfig.extraParams || {} : {},
    hasApiKey: runtimeConfig.hasApiKey || Boolean(userByok?.configured),
    maskedApiKey: isPlatformKeyManager ? runtimeConfig.maskedApiKey : (userByok?.maskedApiKey || ''),
    source: userByok?.configured && !isPlatformKeyManager ? 'user-byok-vault' : runtimeConfig.source,
    canEdit: isPlatformKeyManager ? runtimeConfig.canEdit : false,
    allowSessionByok: runtimeConfig.allowSessionByok,
    activeProfileId: runtimeConfig.activeProfileId,
    activeProfileName: runtimeConfig.activeProfileName,
    profiles: isPlatformKeyManager
      ? runtimeConfig.profiles
      : runtimeConfig.profiles.map((p) => ({
          id: p.id,
          name: p.name,
          provider: p.provider,
          baseUrl: '',
          model: p.model,
          capabilityModel: p.capabilityModel,
          apiVersion: p.apiVersion,
          hasApiKey: p.hasApiKey,
          maskedApiKey: '',
          isActive: p.isActive,
          source: p.source,
        })),
    customModels: runtimeConfig.customModels || [],
    userByok,
    requiresSetup: !runtimeConfig.hasApiKey && !userByok?.configured,
  }
}

function assertServerConfigEditable(webAuth) {
  if (studioMode === 'web') {
    authRbac.assertPermission(webAuth, 'keys:manage')
  }
  if (lockServerConfig) {
    throw Object.assign(
      new Error('服务端已锁定全局连接配置，请切换为「仅当前浏览器会话生效」使用自定义密钥。'),
      { status: 403 },
    )
  }
}

function resolveEffectiveGenerationContext(runtimeConfig, body, webAuth) {
  // Priority 1: Ephemeral per-request Session BYOK
  const sessionOverride = resolveSessionRuntimeOverride(runtimeConfig, body.sessionConnection)
  if (sessionOverride) {
    return {
      effectiveConfig: sessionOverride,
      billingSource: 'byok',
      userId: webAuth?.user?.id || 'local',
      userQuotaMicros: 0,
    }
  }

  // Priority 2: Encrypted personal BYOK vault in Web mode (when user opted into useUserByok !== false)
  if (studioMode === 'web' && webAuth?.user && body.useUserByok !== false) {
    const personalByok = authRbac.resolveUserByokRuntime(webAuth.user.id)
    if (personalByok && runtimeConfig.allowSessionByok) {
      return {
        effectiveConfig: {
          ...runtimeConfig,
          ...personalByok,
          capabilityModel: personalByok.capabilityModel || canonicalModel(personalByok.model, runtimeConfig.customModels),
        },
        billingSource: 'byok',
        userId: webAuth.user.id,
        userQuotaMicros: 0,
      }
    }
  }

  // Priority 3: Platform managed pool / Desktop local profile
  return {
    effectiveConfig: runtimeConfig,
    billingSource: studioMode === 'web' ? 'platform' : 'local',
    userId: webAuth?.user?.id || 'local',
    userQuotaMicros: studioMode === 'web' ? (webAuth?.user?.monthlyQuotaMicros || 0) : 0,
  }
}

const idempotencyInFlight = new Map()
const idempotencyCompleted = new Map()
const asyncGenerationJobs = new Map()

function rememberIdempotentResult(cacheKey, outcome) {
  if (!cacheKey) return
  if (idempotencyCompleted.size >= 120) {
    const oldest = idempotencyCompleted.keys().next().value
    if (oldest) idempotencyCompleted.delete(oldest)
  }
  idempotencyCompleted.set(cacheKey, { at: Date.now(), outcome })
}

async function executeTrackedGeneration({ mode, effectiveConfig, payload, billingSource, userId, userQuotaMicros, traceId }) {
  const explicitIdem = typeof payload.idempotencyKey === 'string' && payload.idempotencyKey.trim()
    ? `${userId}::${payload.idempotencyKey.trim()}`
    : ''

  if (explicitIdem) {
    const completed = idempotencyCompleted.get(explicitIdem)
    if (completed && Date.now() - completed.at < 3600_000) {
      return { ...completed.outcome, deduped: true }
    }
    if (idempotencyInFlight.has(explicitIdem)) {
      const shared = await idempotencyInFlight.get(explicitIdem)
      return { ...shared, deduped: true }
    }
  }

  const runPromise = (async () => {
    const rateOverrides = studioDb.getSystemSettings()?.rateOverrides || {}
    const customDef = (effectiveConfig.customModels || []).find((m) => m.id === effectiveConfig.model)
    const customPricingMicros = customDef?.basePriceMicros ?? null
    const imageCount = normalizeImageCount(payload.n)
    const resolvedSize = payload.size || '1024x1024'
    const resolvedQuality = payload.quality || getModelCapabilities(effectiveConfig.capabilityModel, effectiveConfig.customModels).defaultQuality
    const resolvedBg = resolveRequestedBackground(effectiveConfig, payload.background)

    const reservedMicros = singleImageEstimateMicros({
      model: effectiveConfig.model,
      capabilityModel: effectiveConfig.capabilityModel,
      size: resolvedSize,
      quality: resolvedQuality,
      customPricingMicros,
      rateOverrides,
    }) * imageCount

    const ledger = studioDb.reserveLedger({
      idempotencyKey: payload.idempotencyKey || generateSortableId('idem'),
      traceId,
      userId,
      billingSource,
      provider: effectiveConfig.provider,
      model: effectiveConfig.model,
      workflow: payload.workflow || mode,
      imageCount,
      size: resolvedSize,
      quality: resolvedQuality,
      reservedMicros,
      userQuotaMicros,
    })

    try {
      const providerPayload = {
        ...payload,
        size: resolvedSize,
        quality: resolvedQuality,
        background: resolvedBg,
        n: imageCount,
        outputFormat: 'png',
        inputFidelity: 'high',
      }
      const result = mode === 'edit'
        ? await executeProviderEdit(effectiveConfig, providerPayload)
        : await executeProviderGenerate(effectiveConfig, providerPayload)

      const reconciled = reconcileUsageCost({
        model: effectiveConfig.model,
        capabilityModel: effectiveConfig.capabilityModel,
        size: resolvedSize,
        quality: resolvedQuality,
        count: result.images?.length || imageCount,
        upstreamUsage: result.usage,
        customPricingMicros,
        rateOverrides,
      })

      studioDb.settleLedger(ledger.id, {
        settledMicros: reconciled.settledMicros,
        costSource: reconciled.costSource,
        usageSummary: reconciled.usageSummary,
      })

      studioDb.recordBusinessEvent({
        traceId,
        actorId: userId,
        eventName: mode === 'edit' ? 'image_edited' : 'image_generated',
        meta: { model: effectiveConfig.model, count: result.images?.length || 0, costSource: reconciled.costSource },
      })

      const outcome = {
        images: result.images,
        usage: result.usage || null,
        cost: {
          micros: reconciled.settledMicros,
          formatted: reconciled.formatted,
          costSource: reconciled.costSource,
          billingSource,
        },
      }
      rememberIdempotentResult(explicitIdem, outcome)
      return outcome
    } catch (error) {
      studioDb.releaseLedger(ledger.id, error.message || 'provider_error')
      throw error
    }
  })()

  if (explicitIdem) {
    idempotencyInFlight.set(explicitIdem, runPromise)
  }
  try {
    return await runPromise
  } finally {
    if (explicitIdem) idempotencyInFlight.delete(explicitIdem)
  }
}

async function handleRequest(request, response) {
  const reqStartedAt = Date.now()
  const traceId = generateSortableId('tr')
  let loggedEndpoint = ''
  try {
    const actualPort = server.address().port
    const requestHost = String(request.headers.host || '').trim()
    if (!isAllowedHostHeader(requestHost, actualPort)) {
      sendJson(response, 403, { error: '不允许的 Host' }); return
    }

    const parsedUrl = new URL(request.url || '/', `http://${requestHost}`)
    const requestPathname = parsedUrl.pathname
    loggedEndpoint = requestPathname

    // 1. Container & Sidecar Health Probe (blocks spoofed public proxy headers on loopback)
    if (request.method === 'GET' && requestPathname === '/api/health') {
      if (isLoopbackHostHeader(requestHost, actualPort) && hasPublicProxyHeaders(request.headers)) {
        sendJson(response, 403, { error: '不允许通过代理头伪造本地健康探针' }); return
      }
      if (parsedUrl.searchParams.get('deep') === '1') {
        const versionInfo = await readSystemVersionPayload()
        const quick = studioDb.coreDb.prepare('PRAGMA quick_check').get()
        sendJson(response, 200, {
          ok: quick?.quick_check === 'ok',
          dbHealthy: quick?.quick_check === 'ok',
          version: versionInfo.version,
          gitShortSha: versionInfo.gitShortSha,
        })
        return
      }
      sendJson(response, 200, { ok: true }); return
    }

    // 2. Internal Guardian Sidecar Pre-Upgrade WAL Checkpoint
    if (request.method === 'POST' && requestPathname === '/api/internal/checkpoint') {
      if (hasPublicProxyHeaders(request.headers)) {
        sendJson(response, 403, { error: '禁止外部代理调用内部快照接口' }); return
      }
      const rawBody = await readBody(request)
      if (!verifyGuardianSignature(guardianSharedSecret, request.headers['x-guardian-timestamp'], request.headers['x-guardian-signature'], 'POST', requestPathname, rawBody)) {
        sendJson(response, 401, { error: '内部签名校验失败' }); return
      }
      sendJson(response, 200, studioDb.checkpointAll()); return
    }

    // 3. Public Read-Only WeChat Share Snapshot (`/s/:token` & `/s/:token/og.png`)
    if (request.method === 'GET' && requestPathname.startsWith('/s/')) {
      const rest = requestPathname.slice(3)
      const isOgImage = rest.endsWith('/og.png')
      const shareToken = decodeURIComponent(isOgImage ? rest.slice(0, -'/og.png'.length) : rest.replace(/\/+$/, ''))
      const record = studioDb.getActiveShareLink(shareToken, !isOgImage)
      if (!record) {
        response.writeHead(404, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'private, no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff',
        })
        response.end(renderShareNotFoundHtml())
        return
      }
      if (isOgImage) {
        const decoded = dataUrlToBuffer(record.after_data_url)
        response.writeHead(200, {
          'Content-Type': decoded.mimeType || 'image/png',
          'Content-Length': decoded.buffer.byteLength,
          'Cache-Control': 'private, no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff',
        })
        response.end(decoded.buffer)
        return
      }
      studioDb.recordOpsReach({ channel: 'wechat_share', actionName: 'view_share', savedSecondsEst: 30 })
      const proto = request.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
      const brandName = studioDb.getSystemSettings()?.brandSettings?.brandName || 'Image Studio'
      const html = renderReadOnlyShareHtml(record, `${proto}://${requestHost}`, brandName)
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store, max-age=0',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      })
      response.end(html)
      return
    }

    // 3.5 Dynamic Custom-Branded PWA Manifest & App Icons (`/manifest.webmanifest`, `/apple-touch-icon.png`, `/api/brand/icon-*`)
    if (request.method === 'GET' && requestPathname === '/manifest.webmanifest') {
      const brand = studioDb.getSystemSettings()?.brandSettings || null
      const appTitle = String(brand?.brandName || 'Image Studio').trim() || 'Image Studio'
      const vHash = computeBrandHash(brand)
      const proto = request.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
      const manifestPayload = {
        id: '/',
        name: appTitle,
        short_name: appTitle.slice(0, 18),
        description: `${appTitle} · 多模型 AI 视觉生成、专业蒙版精修与协同工作台`,
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#14161B',
        theme_color: '#14161B',
        icons: [
          {
            src: `/api/brand/icon-192.png?v=${vHash}`,
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: `/api/brand/icon-512.png?v=${vHash}`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: `/api/brand/icon.svg?v=${vHash}`,
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
        related_applications: [
          {
            platform: 'webapp',
            url: `${proto}://${requestHost}/manifest.webmanifest`,
          },
        ],
      }
      const buf = Buffer.from(JSON.stringify(manifestPayload, null, 2), 'utf8')
      response.writeHead(200, {
        'Content-Type': 'application/manifest+json; charset=utf-8',
        'Content-Length': buf.byteLength,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      })
      response.end(buf)
      return
    }

    if (request.method === 'GET' && (
      requestPathname === '/apple-touch-icon.png' ||
      requestPathname === '/api/brand/icon-192.png' ||
      requestPathname === '/api/brand/icon-512.png' ||
      requestPathname === '/api/brand/icon.svg' ||
      requestPathname === '/favicon.svg'
    )) {
      const brand = studioDb.getSystemSettings()?.brandSettings || null
      if (requestPathname.endsWith('.svg')) {
        let svgBody = ''
        if (brand?.customSvgRaw && brand.customSvgRaw.includes('<svg')) {
          svgBody = brand.customSvgRaw
        } else if (typeof brand?.svgDataUrl === 'string' && brand.svgDataUrl.startsWith('data:image/svg+xml;utf8,')) {
          svgBody = decodeURIComponent(brand.svgDataUrl.slice('data:image/svg+xml;utf8,'.length))
        } else {
          svgBody = renderDefaultStudioMarkSvg(brand?.accentColor || '#4B7BF5', 'dark')
        }
        const buf = Buffer.from(svgBody, 'utf8')
        response.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Content-Length': buf.byteLength,
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'X-Content-Type-Options': 'nosniff',
        })
        response.end(buf)
        return
      }

      const want512 = requestPathname.includes('512')
      const targetSize = want512 ? 512 : (requestPathname === '/apple-touch-icon.png' ? 180 : 192)
      const storedPngUrl = want512
        ? (brand?.icon512DataUrl || brand?.icon192DataUrl)
        : (brand?.icon192DataUrl || brand?.icon512DataUrl)

      let pngBuffer = null
      if (typeof storedPngUrl === 'string' && storedPngUrl.startsWith('data:image/png;base64,')) {
        try { pngBuffer = dataUrlToBuffer(storedPngUrl).buffer } catch { pngBuffer = null }
      }
      if (!pngBuffer) {
        pngBuffer = renderStudioIconPngBuffer(targetSize, brand?.accentColor || '#4B7BF5')
      }
      response.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': pngBuffer.byteLength,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      })
      response.end(pngBuffer)
      return
    }

    // 4. Cross-Origin & Fetch-Metadata Protection for `/api/*`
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

    // 5. Session Bootstrap & Optional Access Passcode Gate
    if (request.method === 'GET' && requestPathname === '/api/session') {
      if (!validAccessToken(request.headers['x-studio-access-token'])) {
        sendJson(response, 401, {
          error: '请输入访问口令以解锁 Image Studio Web 工作台',
          requiresAccessToken: true,
        })
        return
      }
      const webAuth = studioMode === 'web' ? authRbac.authenticateRequest(request) : null
      sendJson(response, 200, {
        token: sessionToken,
        studioMode,
        accessProtected: Boolean(studioAccessToken),
        ownerInitialized: studioMode === 'web' ? authRbac.hasOwnerInitialized() : true,
        authenticated: studioMode === 'web' ? Boolean(webAuth) : true,
        user: webAuth?.user || null,
      })
      return
    }

    let downloadBody
    if (requestPathname === '/api/download-file' && request.method === 'POST') {
      downloadBody = await parseUrlEncodedBody(request)
    }
    if (isApiRequest && !validToken(request.headers['x-image-studio-token'] || request.headers['x-image-new-token'] || downloadBody?.sessionToken)) {
      sendJson(response, 401, { error: '本地会话无效，请重新打开应用' }); return
    }

    // 6. Web Mode Authentication Endpoints (`/api/auth/*`)
    const webAuth = studioMode === 'web' ? authRbac.authenticateRequest(request) : null
    const isSecureReq = request.headers['x-forwarded-proto'] === 'https'

    if (requestPathname === '/api/auth/status' && request.method === 'GET') {
      const settings = studioDb.getSystemSettings()
      sendJson(response, 200, {
        studioMode,
        initialized: studioMode === 'web' ? authRbac.hasOwnerInitialized() : true,
        authenticated: studioMode === 'web' ? Boolean(webAuth) : true,
        user: webAuth?.user || { id: 'local', username: 'local', displayName: '本机工作台', role: 'owner', status: 'active', monthlyQuotaMicros: 0 },
        allowByok: settings.allowByok,
        brandSettings: settings.brandSettings,
        oauthConfigured: Boolean(process.env.OAUTH_ISSUER_URL),
      })
      return
    }

    if (requestPathname === '/api/auth/bootstrap-owner' && request.method === 'POST') {
      if (studioMode !== 'web') throw Object.assign(new Error('仅 Web 团队模式需要初始化 Owner 账号。'), { status: 400 })
      const body = await parseJsonBody(request)
      const session = authRbac.bootstrapOwner(body, {
        ipHint: request.socket.remoteAddress || '',
        userAgent: request.headers['user-agent'] || '',
      })
      studioDb.recordBusinessEvent({ traceId, actorId: session.user.id, actorRole: 'owner', eventName: 'owner_bootstrapped' })
      sendJson(response, 200, { ok: true, user: session.user }, {
        'Set-Cookie': formatSessionCookie(session.rawSessionToken, { secure: isSecureReq }),
      })
      return
    }

    if (requestPathname === '/api/auth/login' && request.method === 'POST') {
      if (studioMode !== 'web') throw Object.assign(new Error('当前为桌面单机免登模式。'), { status: 400 })
      const body = await parseJsonBody(request)
      const session = authRbac.login(body, {
        ipHint: request.socket.remoteAddress || '',
        userAgent: request.headers['user-agent'] || '',
      })
      studioDb.recordBusinessEvent({ traceId, actorId: session.user.id, actorRole: session.user.role, eventName: 'user_login' })
      sendJson(response, 200, { ok: true, user: session.user }, {
        'Set-Cookie': formatSessionCookie(session.rawSessionToken, { secure: isSecureReq }),
      })
      return
    }

    if (requestPathname === '/api/auth/logout' && request.method === 'POST') {
      const cookies = parseCookies(request.headers.cookie || '')
      authRbac.logout(cookies[SESSION_COOKIE_NAME])
      sendJson(response, 200, { ok: true }, {
        'Set-Cookie': formatSessionCookie('', { secure: isSecureReq, maxAgeSeconds: 0 }),
      })
      return
    }

    // 7. Central Default-Deny RBAC Gate for Web Mode
    if (studioMode === 'web' && isApiRequest) {
      if (!webAuth?.user) {
        sendJson(response, 401, { error: '登录已过期或账号已冻结，请重新登录。', requiresLogin: true })
        return
      }
      authRbac.assertPermission(webAuth, 'read')
    }

    // 8. System Version, Brand Sync, Providers & Custom Models
    if (request.method === 'GET' && requestPathname === '/api/system/version') {
      sendJson(response, 200, await readSystemVersionPayload())
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/brand') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'admin:console')
      const body = await parseJsonBody(request)
      const updated = studioDb.updateSystemSettings({ brandSettings: body.brandSettings || null })
      sendJson(response, 200, {
        ok: true,
        brandSettings: updated.brandSettings,
        brandHash: computeBrandHash(updated.brandSettings),
      })
      return
    }

    if (request.method === 'GET' && requestPathname === '/api/providers') {
      const customModels = getCustomModels()
      sendJson(response, 200, {
        providers: PROVIDERS,
        models: listModels({ customModels }),
        customModels,
      })
      return
    }

    if (requestPathname === '/api/models/custom' && request.method === 'POST') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'keys:manage')
      const body = await parseJsonBody(request)
      const normalized = normalizeCustomModelDefinition(body)
      const customModels = studioDb.saveCustomModel(normalized, webAuth?.user?.id || 'local')
      sendJson(response, 200, { ok: true, model: normalized, customModels, models: listModels({ customModels }) })
      return
    }

    if (requestPathname === '/api/models/custom' && request.method === 'DELETE') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'keys:manage')
      const body = await parseJsonBody(request)
      const customModels = studioDb.deleteCustomModel(body.id)
      sendJson(response, 200, { ok: true, customModels, models: listModels({ customModels }) })
      return
    }

    // 9. Personal BYOK Vault (`/api/user/byok`)
    if (requestPathname === '/api/user/byok') {
      const uid = webAuth?.user?.id || 'local'
      if (request.method === 'GET') {
        sendJson(response, 200, { userByok: authRbac.getUserByokSummary(uid) }); return
      }
      if (request.method === 'POST') {
        const body = await parseJsonBody(request)
        const saved = authRbac.saveUserByok(uid, body)
        sendJson(response, 200, { ok: true, userByok: saved }); return
      }
      if (request.method === 'DELETE') {
        sendJson(response, 200, authRbac.clearUserByok(uid)); return
      }
    }

    // 10. Tenant-Isolated Web Projects (`/api/web-projects*`)
    if (requestPathname.startsWith('/api/web-projects')) {
      const uid = webAuth?.user?.id || 'local'
      if (request.method === 'GET' && requestPathname === '/api/web-projects') {
        const includeBytes = parsedUrl.searchParams.get('includeBytes') === '1'
        sendJson(response, 200, { projects: authRbac.listWebProjects(uid, includeBytes) }); return
      }
      if (request.method === 'GET' && requestPathname.startsWith('/api/web-projects/')) {
        const projectId = decodeURIComponent(requestPathname.slice('/api/web-projects/'.length))
        sendJson(response, 200, authRbac.loadWebProject(uid, projectId)); return
      }
      if (request.method === 'POST' && requestPathname === '/api/web-projects') {
        if (studioMode === 'web') authRbac.assertPermission(webAuth, 'project:write')
        const body = await parseJsonBody(request)
        sendJson(response, 200, authRbac.saveWebProject(uid, body, sanitizeWorkspace)); return
      }
      if (request.method === 'POST' && requestPathname === '/api/web-projects/mutate') {
        if (studioMode === 'web') authRbac.assertPermission(webAuth, 'project:write')
        const body = await parseJsonBody(request)
        sendJson(response, 200, authRbac.mutateWebProject(uid, body)); return
      }
    }

    // 11. Connection Config & Real Anti-Fake-200 Connection Probe
    if (request.method === 'GET' && requestPathname === '/api/config') {
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig, {}, webAuth?.user))
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/config/test') {
      if (studioMode === 'web' && !bodyHasByokProbePermission(webAuth)) {
        authRbac.assertPermission(webAuth, 'image:generate')
      }
      const body = await parseJsonBody(request)
      const runtimeConfig = await getRuntimeConfig()
      const draft = normalizeEditableConfig(body, runtimeConfig.customModels)
      const existingProfile = runtimeConfig.storedProfilesRaw.find((p) => p.id === draft.profileId)
      const effectiveKey = draft.apiKey || (studioMode !== 'web' || webAuth?.user?.role === 'owner' ? existingProfile?.apiKey || runtimeConfig.apiKey : '')
      assertSafeEndpointUrl(draft.baseUrl)
      const probeResult = await probeProviderConnection({
        provider: draft.provider,
        baseUrl: draft.baseUrl,
        apiKey: effectiveKey,
        model: draft.model,
        apiVersion: draft.apiVersion,
        authHeader: draft.authHeader,
      })
      sendJson(response, 200, probeResult)
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/config') {
      assertServerConfigEditable(webAuth)
      const body = await parseJsonBody(request)
      const stored = (await readStoredConfig()) || normalizeStoredConfigShape({})
      const incoming = normalizeEditableConfig(body)
      const currentProfile = stored.profiles.find((profile) => profile.id === incoming.profileId)
      const shouldCreateNew = Boolean(body.saveAsNew || !incoming.profileId || !currentProfile)
      const nextProfile = normalizeProfile({
        id: shouldCreateNew ? crypto.randomUUID() : currentProfile.id,
        name: incoming.profileName || currentProfile?.name || `环境 ${stored.profiles.length + 1}`,
        provider: incoming.provider,
        baseUrl: incoming.baseUrl,
        apiKey: incoming.apiKey || currentProfile?.apiKey || '',
        model: incoming.model,
        capabilityModel: incoming.capabilityModel,
        apiVersion: incoming.apiVersion,
        authHeader: incoming.authHeader,
        extraParams: incoming.extraParams,
        updatedAt: new Date().toISOString(),
      })

      assertSafeEndpointUrl(nextProfile.baseUrl)
      if (!nextProfile.apiKey) {
        throw Object.assign(new Error('请输入模型 API Key'), { status: 400 })
      }
      if (!nextProfile.model) {
        throw Object.assign(new Error('请输入模型名称'), { status: 400 })
      }

      const profiles = shouldCreateNew
        ? [nextProfile, ...stored.profiles]
        : stored.profiles.map((profile) => (profile.id === currentProfile.id ? nextProfile : profile))

      await saveStoredConfig({ version: 2, activeProfileId: nextProfile.id, profiles })
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }, webAuth?.user))
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/config/select') {
      assertServerConfigEditable(webAuth)
      const body = await parseJsonBody(request)
      const stored = (await readStoredConfig()) || normalizeStoredConfigShape({})
      const profileId = String(body.profileId || '').trim()
      const exists = stored.profiles.find((profile) => profile.id === profileId)
      if (!exists) throw Object.assign(new Error('未找到对应的连接环境'), { status: 404 })

      await saveStoredConfig({ version: 2, activeProfileId: profileId, profiles: stored.profiles })
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }, webAuth?.user))
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/config/delete') {
      assertServerConfigEditable(webAuth)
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
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }, webAuth?.user))
      return
    }

    if (request.method === 'GET' && requestPathname === '/api/config/export') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'keys:manage')
      const stored = await readStoredConfig()
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, {
        ...(stored?.profiles?.length
          ? buildExportPayload(stored)
          : buildTemplatePayloadFromRuntime(runtimeConfig)),
      })
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/config/import') {
      assertServerConfigEditable(webAuth)
      const body = await parseJsonBody(request)
      const incoming = normalizeStoredConfigShape(body || {})
      for (const imported of incoming.profiles) {
        if (imported.baseUrl) assertSafeEndpointUrl(imported.baseUrl)
      }
      const stored = await readStoredConfig()
      const merged = mergeImportedProfiles(stored, body)
      await saveStoredConfig(merged)
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }, webAuth?.user))
      return
    }

    // 12. FinOps Pre-Flight Estimate, Customizable Model Rate Card & Today Summary
    if (request.method === 'GET' && requestPathname === '/api/finops/today') {
      const uid = studioMode === 'web' ? webAuth?.user?.id : null
      const summary = studioDb.getTodaySummary(uid)
      const rateOverrides = studioDb.getSystemSettings()?.rateOverrides || {}
      sendJson(response, 200, { ...summary, rateOverrides })
      return
    }

    if (requestPathname === '/api/finops/rates') {
      if (request.method === 'GET') {
        const settings = studioDb.getSystemSettings()
        const customModels = getCustomModels()
        const customDefaults = Object.fromEntries(customModels.map((m) => [m.id, m.basePriceMicros ?? 30_000]))
        const defaultRates = { ...MODEL_BASE_PRICE_MICROS, ...customDefaults }
        const rateOverrides = settings.rateOverrides || {}
        sendJson(response, 200, {
          defaultRates,
          rateOverrides,
          effectiveRates: { ...defaultRates, ...rateOverrides },
          canEdit: studioMode !== 'web' || ['owner', 'admin'].includes(webAuth?.user?.role),
        })
        return
      }
      if (request.method === 'POST') {
        if (studioMode === 'web') authRbac.assertPermission(webAuth, 'users:manage')
        const body = await parseJsonBody(request)
        const updated = studioDb.updateSystemSettings({ rateOverrides: body.rateOverrides || {} })
        const customModels = getCustomModels()
        const customDefaults = Object.fromEntries(customModels.map((m) => [m.id, m.basePriceMicros ?? 30_000]))
        const defaultRates = { ...MODEL_BASE_PRICE_MICROS, ...customDefaults }
        sendJson(response, 200, {
          ok: true,
          defaultRates,
          rateOverrides: updated.rateOverrides,
          effectiveRates: { ...defaultRates, ...updated.rateOverrides },
        })
        return
      }
    }

    if (request.method === 'POST' && requestPathname === '/api/finops/estimate') {
      const body = await parseJsonBody(request)
      const uid = studioMode === 'web' ? webAuth?.user?.id : null
      const today = studioDb.getTodaySummary(uid)
      const rateOverrides = studioDb.getSystemSettings()?.rateOverrides || {}
      const estimate = estimateTaskCost({
        requests: Array.isArray(body.requests) ? body.requests : [],
        rateOverrides,
        singlePeakWarnMicros: today.singlePeakWarnMicros,
        dailySpentMicros: today.todayMicros,
        dailyBudgetMicros: today.dailyBudgetMicros,
        monthlySpentMicros: today.monthMicros,
        monthlyBudgetMicros: today.monthlyBudgetMicros,
      })
      sendJson(response, 200, estimate)
      return
    }

    // 12.5 Hybrid Cloud Voice Transcription (`gpt-4o-transcribe`) + Layered Poster Plan + Async Idempotent Jobs
    if (request.method === 'POST' && requestPathname === '/api/audio/transcribe') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'image:generate')
      const body = await parseJsonBody(request)
      const audioBase64 = String(body.audioBase64 || '').trim()
      if (!audioBase64) throw Object.assign(new Error('缺少音频数据。'), { status: 400 })
      const transcribeUrl = String(process.env.AZURE_OPENAI_TRANSCRIBE_URL || '').trim()
      const transcribeKey = String(process.env.AZURE_OPENAI_TRANSCRIBE_KEY || '').trim()
      const runtimeConfig = await getRuntimeConfig()
      const canReuseRuntime = !transcribeUrl && process.env.AZURE_OPENAI_TRANSCRIBE_ENABLED === '1' && runtimeConfig.baseUrl && runtimeConfig.apiKey
      const targetEndpoint = transcribeUrl || (canReuseRuntime ? `${runtimeConfig.baseUrl.replace(/\/+$/, '')}/audio/transcriptions` : '')
      const targetKey = transcribeKey || (canReuseRuntime ? runtimeConfig.apiKey : '')

      if (!targetEndpoint || !targetKey) {
        sendJson(response, 200, { ok: false, fallback: 'local', reason: 'not_configured' })
        return
      }

      const audioBuf = Buffer.from(audioBase64, 'base64')
      if (audioBuf.byteLength > 10 * 1024 * 1024) {
        throw Object.assign(new Error('单段语音片段不能超过 10MB。'), { status: 413 })
      }
      const form = new FormData()
      form.set('model', process.env.AZURE_OPENAI_TRANSCRIBE_MODEL || 'gpt-4o-transcribe')
      if (body.language) form.set('language', String(body.language).slice(0, 12))
      if (body.promptHint) form.set('prompt', String(body.promptHint).slice(0, 240))
      form.append('file', new File([audioBuf], 'voice-draft.webm', { type: body.mimeType || 'audio/webm' }))

      const isBearer = runtimeConfig.provider === 'openai' && !transcribeKey
      const upstreamRes = await safeUpstreamFetch(targetEndpoint, {
        method: 'POST',
        headers: isBearer ? { Authorization: `Bearer ${targetKey}` } : { 'api-key': targetKey },
        body: form,
        signal: AbortSignal.timeout(25000),
      }, { allowQuery: targetEndpoint.includes('?') })
      const data = await upstreamRes.json().catch(() => ({}))
      if (!upstreamRes.ok) {
        sendJson(response, 200, { ok: false, fallback: 'local', reason: data?.error?.message || `HTTP ${upstreamRes.status}` })
        return
      }
      studioDb.recordOpsReach({ channel: 'voice_draft', actionName: 'cloud_transcribe', actorId: webAuth?.user?.id || 'local', savedSecondsEst: 25 })
      sendJson(response, 200, { ok: true, text: String(data?.text || '').trim(), source: 'gpt-4o-transcribe' })
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/layers/plan') {
      const body = await parseJsonBody(request)
      const spec = compileLayeredSceneSpec({
        prompt: body.prompt,
        size: body.size,
        industryScene: body.industryScene,
        brandName: body.brandName,
        placement: body.placement,
      })
      studioDb.recordBusinessEvent({ traceId, actorId: webAuth?.user?.id || 'local', eventName: 'layered_plan_compiled' })
      sendJson(response, 200, { ok: true, ...spec })
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/jobs') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'image:generate')
      const body = await parseJsonBody(request)
      const mode = body.kind === 'edit' ? 'edit' : 'generate'
      const runtimeConfig = await getRuntimeConfig()
      const { effectiveConfig, billingSource, userId, userQuotaMicros } = resolveEffectiveGenerationContext(runtimeConfig, body, webAuth)
      const validationError = validateImageOptions(effectiveConfig.capabilityModel || effectiveConfig.model, body, runtimeConfig.customModels)
      if (validationError) throw Object.assign(new Error(validationError), { status: 400 })

      const idem = String(body.idempotencyKey || generateSortableId('idem')).trim()
      const existingJob = [...asyncGenerationJobs.values()].find((j) => j.userId === userId && j.idempotencyKey === idem)
      if (existingJob) {
        sendJson(response, existingJob.status === 'running' ? 202 : 200, { ...existingJob, deduped: true })
        return
      }

      const jobId = generateSortableId('job')
      const jobRecord = {
        jobId,
        idempotencyKey: idem,
        userId,
        mode,
        status: 'running',
        stage: '生成处理中',
        createdAt: new Date().toISOString(),
        result: null,
        error: '',
      }
      if (asyncGenerationJobs.size >= 200) {
        const oldestKey = asyncGenerationJobs.keys().next().value
        if (oldestKey) asyncGenerationJobs.delete(oldestKey)
      }
      asyncGenerationJobs.set(jobId, jobRecord)

      ;(async () => {
        try {
          const outcome = await executeTrackedGeneration({
            mode,
            effectiveConfig,
            payload: { ...body, idempotencyKey: idem },
            billingSource,
            userId,
            userQuotaMicros,
            traceId,
          })
          jobRecord.status = 'succeeded'
          jobRecord.stage = '已完成'
          jobRecord.result = outcome
          jobRecord.finishedAt = new Date().toISOString()
        } catch (err) {
          jobRecord.status = 'failed'
          jobRecord.stage = '已失败'
          jobRecord.error = err.message || '生成失败'
          jobRecord.finishedAt = new Date().toISOString()
        }
      })()

      sendJson(response, 202, {
        jobId: jobRecord.jobId,
        idempotencyKey: jobRecord.idempotencyKey,
        status: jobRecord.status,
        stage: jobRecord.stage,
      })
      return
    }

    if (request.method === 'GET' && requestPathname.startsWith('/api/jobs/')) {
      const jobId = decodeURIComponent(requestPathname.slice('/api/jobs/'.length))
      const jobRecord = asyncGenerationJobs.get(jobId)
      const userId = webAuth?.user?.id || 'local'
      if (!jobRecord || jobRecord.userId !== userId) {
        sendJson(response, 404, { error: '未找到对应异步任务。' })
        return
      }
      sendJson(response, 200, {
        jobId: jobRecord.jobId,
        idempotencyKey: jobRecord.idempotencyKey,
        status: jobRecord.status,
        stage: jobRecord.stage,
        result: jobRecord.result,
        error: jobRecord.error,
      })
      return
    }

    // 13. Image Generation, Edit & Multi-Model Parallel Compare Arena
    if (request.method === 'POST' && requestPathname === '/api/images/generate') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'image:generate')
      const body = await parseJsonBody(request)
      const runtimeConfig = await getRuntimeConfig()
      const { effectiveConfig, billingSource, userId, userQuotaMicros } = resolveEffectiveGenerationContext(runtimeConfig, body, webAuth)
      const validationError = validateImageOptions(effectiveConfig.capabilityModel || effectiveConfig.model, body, runtimeConfig.customModels)
      if (validationError) throw Object.assign(new Error(validationError), { status: 400 })

      const outcome = await executeTrackedGeneration({
        mode: 'generate',
        effectiveConfig,
        payload: body,
        billingSource,
        userId,
        userQuotaMicros,
        traceId,
      })
      sendJson(response, 200, outcome)
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/images/edit') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'image:generate')
      const body = await parseJsonBody(request)
      const runtimeConfig = await getRuntimeConfig()
      const { effectiveConfig, billingSource, userId, userQuotaMicros } = resolveEffectiveGenerationContext(runtimeConfig, body, webAuth)
      const validationError = validateImageOptions(effectiveConfig.capabilityModel || effectiveConfig.model, body, runtimeConfig.customModels)
      if (validationError) throw Object.assign(new Error(validationError), { status: 400 })

      const outcome = await executeTrackedGeneration({
        mode: 'edit',
        effectiveConfig,
        payload: body,
        billingSource,
        userId,
        userQuotaMicros,
        traceId,
      })
      sendJson(response, 200, outcome)
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/images/compare') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'image:generate')
      const body = await parseJsonBody(request)
      const runtimeConfig = await getRuntimeConfig()
      const allCandidates = runtimeConfig.storedProfilesRaw.length
        ? runtimeConfig.storedProfilesRaw
        : [getEnvProfile()]
      const activeGateway = allCandidates.find((p) => p.id === runtimeConfig.activeProfileId) || allCandidates[0]

      let resolvedTargets = []
      if (Array.isArray(body.targets) && body.targets.length > 0) {
        if (body.targets.length < 2 || body.targets.length > 4) {
          throw Object.assign(new Error('多模型并行对比请选择 2 至 4 个画图模型。'), { status: 400 })
        }
        resolvedTargets = body.targets.map((t, idx) => {
          const baseProf = t.profileId ? (allCandidates.find((p) => p.id === t.profileId) || activeGateway) : activeGateway
          if (!baseProf || !baseProf.baseUrl || !baseProf.apiKey) {
            throw Object.assign(new Error('请先在连接设置中配置有效的模型网关 Endpoint 与 API Key。'), { status: 400 })
          }
          const targetModel = String(t.model || baseProf.model || '').trim()
          const capModel = t.capabilityModel || canonicalModel(targetModel, runtimeConfig.customModels) || baseProf.capabilityModel || targetModel
          return {
            slotId: String(t.id || `slot_${idx + 1}`),
            id: baseProf.id || `slot_${idx + 1}`,
            name: String(t.label || baseProf.name || targetModel),
            provider: t.provider || baseProf.provider || 'azure-openai',
            baseUrl: baseProf.baseUrl,
            apiKey: baseProf.apiKey,
            model: targetModel,
            capabilityModel: capModel,
            apiVersion: baseProf.apiVersion,
            authHeader: baseProf.authHeader,
            extraParams: baseProf.extraParams,
          }
        })
      } else {
        const profileIds = Array.isArray(body.profileIds) ? [...new Set(body.profileIds.map(String))] : []
        if (profileIds.length < 2 || profileIds.length > 4) {
          throw Object.assign(new Error('多模型并行对比请选择 2 至 4 个模型环境。'), { status: 400 })
        }
        resolvedTargets = profileIds.map((pid) => {
          const found = allCandidates.find((p) => p.id === pid)
          if (!found) throw Object.assign(new Error(`未找到对比环境 (${pid})。`), { status: 400 })
          return { ...found, slotId: found.id }
        })
      }

      const isEditMode = Boolean(body.image?.dataUrl || (Array.isArray(body.images) && body.images.length))
      const userId = webAuth?.user?.id || 'local'
      const userQuotaMicros = studioMode === 'web' ? (webAuth?.user?.monthlyQuotaMicros || 0) : 0
      const billingSource = studioMode === 'web' ? 'platform' : 'local'

      studioDb.recordBusinessEvent({ traceId, actorId: userId, eventName: 'compare_arena_run', meta: { count: resolvedTargets.length } })

      const settled = await Promise.all(resolvedTargets.map(async (prof) => {
        const startMs = Date.now()
        const capModel = prof.capabilityModel || canonicalModel(prof.model, runtimeConfig.customModels)
        const caps = getModelCapabilities(capModel || prof.model, runtimeConfig.customModels)
        const chosenSize = caps.sizes.includes(body.size) || (caps.customSize && !validateImageOptions(capModel || prof.model, { size: body.size, quality: caps.defaultQuality }, runtimeConfig.customModels))
          ? (body.size || '1024x1024')
          : '1024x1024'
        const chosenQuality = caps.qualities.includes(body.quality) ? body.quality : caps.defaultQuality
        const chosenBg = body.background === 'transparent' && !caps.transparent ? 'opaque' : (body.background || 'auto')

        try {
          const outcome = await executeTrackedGeneration({
            mode: isEditMode ? 'edit' : 'generate',
            effectiveConfig: {
              ...runtimeConfig,
              provider: prof.provider || 'azure-openai',
              baseUrl: prof.baseUrl,
              apiKey: prof.apiKey,
              model: prof.model,
              capabilityModel: capModel,
              apiVersion: prof.apiVersion,
              authHeader: prof.authHeader,
              extraParams: prof.extraParams,
            },
            payload: {
              ...body,
              n: 1,
              size: chosenSize,
              quality: chosenQuality,
              background: chosenBg,
              idempotencyKey: `${traceId}_${prof.slotId}`,
            },
            billingSource,
            userId,
            userQuotaMicros,
            traceId,
          })
          return {
            slotId: prof.slotId,
            profileId: prof.id,
            profileName: prof.name,
            provider: prof.provider || 'azure-openai',
            model: prof.model,
            size: chosenSize,
            quality: chosenQuality,
            status: 'succeeded',
            latencyMs: Date.now() - startMs,
            image: outcome.images?.[0] || null,
            cost: outcome.cost,
          }
        } catch (err) {
          return {
            slotId: prof.slotId,
            profileId: prof.id,
            profileName: prof.name,
            provider: prof.provider || 'azure-openai',
            model: prof.model,
            size: chosenSize,
            quality: chosenQuality,
            status: 'failed',
            latencyMs: Date.now() - startMs,
            error: err.message || '生成失败',
          }
        }
      }))

      sendJson(response, 200, { traceId, results: settled })
      return
    }

    // 14. Read-Only Share Links (`/api/shares*`) & UX Telemetry
    if (requestPathname === '/api/shares' && request.method === 'GET') {
      const uid = webAuth?.user?.id || 'local'
      const isAdmin = ['owner', 'admin'].includes(webAuth?.user?.role)
      sendJson(response, 200, { shares: studioDb.listShareLinks(uid, studioMode !== 'web' || isAdmin) })
      return
    }

    if (requestPathname === '/api/shares' && request.method === 'POST') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'share:write')
      const body = await parseJsonBody(request)
      const uid = webAuth?.user?.id || 'local'
      const created = studioDb.createShareLink({
        projectId: body.projectId,
        ownerUserId: uid,
        title: body.title,
        workflowLabel: body.workflowLabel,
        promptExcerpt: body.promptExcerpt,
        beforeDataUrl: body.beforeDataUrl,
        afterDataUrl: body.afterDataUrl,
        width: body.width,
        height: body.height,
        ttlHours: Number.isFinite(Number(body.ttlHours)) ? Number(body.ttlHours) : 168,
      })
      studioDb.recordBusinessEvent({ traceId, actorId: uid, eventName: 'share_created', entityId: created.token })
      const proto = request.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
      sendJson(response, 200, {
        ok: true,
        token: created.token,
        expiresAt: created.expiresAt,
        shareUrl: `${proto}://${requestHost}/s/${created.token}`,
      })
      return
    }

    if (requestPathname === '/api/shares/revoke' && request.method === 'POST') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'share:write')
      const body = await parseJsonBody(request)
      const uid = webAuth?.user?.id || 'local'
      const isAdmin = studioMode !== 'web' || ['owner', 'admin'].includes(webAuth?.user?.role)
      sendJson(response, 200, studioDb.revokeShareLink(body.token, uid, isAdmin))
      return
    }

    if (requestPathname === '/api/telemetry/event' && request.method === 'POST') {
      const body = await parseJsonBody(request)
      const uid = webAuth?.user?.id || 'local'
      if (body.channel) {
        studioDb.recordOpsReach({
          channel: String(body.channel).slice(0, 40),
          actionName: String(body.actionName || 'used').slice(0, 40),
          actorId: uid,
          savedSecondsEst: Number(body.savedSecondsEst) || 0,
        })
      } else if (body.eventName) {
        studioDb.recordBusinessEvent({
          traceId,
          actorId: uid,
          actorRole: webAuth?.user?.role || 'creator',
          eventName: String(body.eventName).slice(0, 40),
        })
      }
      sendJson(response, 200, { ok: true })
      return
    }

    // 15. Orphan Asset Garbage Collection (`/api/assets/gc-*`)
    if (requestPathname === '/api/assets/gc-scan' && request.method === 'GET') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'admin:console')
      const minAgeMs = parsedUrl.searchParams.has('minAgeMs') ? Number(parsedUrl.searchParams.get('minAgeMs')) : 3600_000
      sendJson(response, 200, await scanOrphanAssets(dataDir, { minAgeMs }))
      return
    }

    if (requestPathname === '/api/assets/gc-sweep' && request.method === 'POST') {
      if (studioMode === 'web') authRbac.assertPermission(webAuth, 'admin:console')
      const body = await parseJsonBody(request)
      const minAgeMs = body.minAgeMs !== undefined ? Number(body.minAgeMs) : 3600_000
      sendJson(response, 200, await sweepOrphanAssets(dataDir, { minAgeMs }))
      return
    }

    // 16. Admin & Owner Console Routes (`/api/admin/*`)
    if (requestPathname.startsWith('/api/admin/')) {
      // User & Quota endpoints allow Owner + Admin; all other Admin Console routes are strictly Owner-only!
      if (requestPathname === '/api/admin/users' || requestPathname.startsWith('/api/admin/users/')) {
        if (studioMode === 'web') authRbac.assertPermission(webAuth, 'users:manage')
        if (request.method === 'GET' && requestPathname === '/api/admin/users') {
          sendJson(response, 200, { users: authRbac.listUsers() }); return
        }
        if (request.method === 'POST' && requestPathname === '/api/admin/users') {
          const body = await parseJsonBody(request)
          const actor = webAuth?.user || { id: 'local', role: 'owner' }
          sendJson(response, 200, { ok: true, user: authRbac.createUser(actor, body) }); return
        }
        if (request.method === 'POST' && requestPathname === '/api/admin/users/update') {
          const body = await parseJsonBody(request)
          const actor = webAuth?.user || { id: 'local', role: 'owner' }
          sendJson(response, 200, { ok: true, user: authRbac.updateUser(actor, body.userId, body) }); return
        }
        if (request.method === 'POST' && requestPathname === '/api/admin/users/delete') {
          const body = await parseJsonBody(request)
          const actor = webAuth?.user || { id: 'local', role: 'owner' }
          sendJson(response, 200, authRbac.deleteUser(actor, body.userId)); return
        }
      }

      // Strictly Owner-only beyond this line!
      if (studioMode === 'web') {
        authRbac.assertPermission(webAuth, 'admin:console')
      }

      if (request.method === 'GET' && requestPathname === '/api/admin/overview') {
        const versionInfo = await readSystemVersionPayload()
        const settings = studioDb.getSystemSettings()
        let guardian = null
        try { guardian = await callGuardianSidecar('GET', '/internal/status') } catch (err) { guardian = { error: err.message } }
        sendJson(response, 200, {
          versionInfo,
          settings,
          guardianConfigured: Boolean(guardianSidecarUrl && guardianSharedSecret),
          guardian,
        })
        return
      }

      if (request.method === 'POST' && requestPathname === '/api/admin/settings') {
        const body = await parseJsonBody(request)
        sendJson(response, 200, { ok: true, settings: studioDb.updateSystemSettings(body) })
        return
      }

      if (request.method === 'POST' && requestPathname === '/api/admin/clean-slate') {
        const result = studioDb.executeProductionCleanSlate()
        sendJson(response, 200, result)
        return
      }

      if (request.method === 'GET' && requestPathname === '/api/admin/telemetry') {
        const hours = Number(parsedUrl.searchParams.get('hours') || 24)
        sendJson(response, 200, studioDb.queryFourLayerTelemetry({ windowHours: hours }))
        return
      }

      if (request.method === 'GET' && requestPathname === '/api/admin/ledger.csv') {
        const hours = Number(parsedUrl.searchParams.get('hours') || 720)
        const csvText = studioDb.exportUsageLedgerCsv({ windowHours: hours })
        const buf = Buffer.from(csvText, 'utf8')
        const dateStamp = new Date().toISOString().slice(0, 10)
        response.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Length': buf.byteLength,
          'Content-Disposition': `attachment; filename="finops-ledger-${dateStamp}.csv"`,
          'Cache-Control': 'no-store',
        })
        response.end(buf)
        return
      }

      if (request.method === 'GET' && requestPathname === '/api/admin/releases') {
        const force = parsedUrl.searchParams.get('force') === '1'
        if (guardianSidecarUrl && guardianSharedSecret) {
          sendJson(response, 200, await callGuardianSidecar('GET', `/internal/releases${force ? '?force=1' : ''}`))
          return
        }
        // Standalone direct GitHub Release check when Guardian Sidecar is not attached
        const versionInfo = await readSystemVersionPayload()
        try {
          const ghRes = await fetch(`https://api.github.com/repos/${versionInfo.repository}/releases?per_page=5`, {
            headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Image-Studio-Admin/1.0' },
            signal: AbortSignal.timeout(4800),
          })
          const items = ghRes.ok ? await ghRes.json() : []
          sendJson(response, 200, {
            ok: ghRes.ok,
            repository: versionInfo.repository,
            releases: (Array.isArray(items) ? items : []).map((rel) => ({
              tag: rel.tag_name,
              name: rel.name || rel.tag_name,
              prerelease: Boolean(rel.prerelease),
              publishedAt: rel.published_at,
              htmlUrl: rel.html_url,
              bodyExcerpt: String(rel.body || '').slice(0, 600),
              suggestedImage: `ghcr.io/${versionInfo.repository}:${rel.tag_name}`,
            })),
          })
        } catch (err) {
          sendJson(response, 200, { ok: false, releases: [], error: err.message })
        }
        return
      }

      if (request.method === 'POST' && requestPathname === '/api/admin/upgrade') {
        if (!guardianSidecarUrl || !guardianSharedSecret) {
          throw Object.assign(new Error('当前未连接 Guardian Sidecar 自愈容器守护进程，请使用 Docker Compose 标准拓扑启动后执行在线升级。'), { status: 400 })
        }
        const body = await parseJsonBody(request)
        const job = await callGuardianSidecar('POST', '/internal/upgrade', body)
        sendJson(response, 202, job)
        return
      }

      if (request.method === 'POST' && requestPathname === '/api/admin/rollback') {
        if (!guardianSidecarUrl || !guardianSharedSecret) {
          throw Object.assign(new Error('当前未连接 Guardian Sidecar 自愈容器守护进程。'), { status: 400 })
        }
        const job = await callGuardianSidecar('POST', '/internal/rollback', {})
        sendJson(response, 202, job)
        return
      }

      if (request.method === 'GET' && requestPathname.startsWith('/api/admin/jobs/')) {
        if (!guardianSidecarUrl || !guardianSharedSecret) {
          throw Object.assign(new Error('Guardian Sidecar 未配置。'), { status: 400 })
        }
        const jobId = encodeURIComponent(decodeURIComponent(requestPathname.slice('/api/admin/jobs/'.length)))
        sendJson(response, 200, await callGuardianSidecar('GET', `/internal/jobs/${jobId}`))
        return
      }

      if (request.method === 'GET' && requestPathname === '/api/admin/build-script') {
        const targetId = parsedUrl.searchParams.get('target') || 'ubuntu-selfhost'
        const versionInfo = await readSystemVersionPayload()
        const script = buildPlatformScript(targetId, versionInfo.repository)
        if (!script) throw Object.assign(new Error('未知的平台脚本标识。'), { status: 404 })
        const buf = Buffer.from(script.content, 'utf8')
        response.writeHead(200, {
          'Content-Type': script.mimeType,
          'Content-Length': buf.byteLength,
          'Content-Disposition': `attachment; filename="${script.filename}"`,
          'Cache-Control': 'no-store',
        })
        response.end(buf)
        return
      }
    }

    // 17. Binary File Download Helper
    if (request.method === 'POST' && requestPathname === '/api/download-file') {
      const body = downloadBody
      const base64Data = body.base64Data || ''
      const mimeType = body.mimeType || 'application/octet-stream'
      const filename = sanitizeDownloadFilename(body.filename, 'download.bin')
      if (!base64Data) throw Object.assign(new Error('下载内容为空'), { status: 400 })
      const buffer = Buffer.from(base64Data, 'base64')
      response.writeHead(200, {
        'Content-Type': mimeType,
        'Content-Length': buffer.byteLength,
        'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'Cache-Control': 'no-store',
      })
      response.end(buffer)
      return
    }

    if (request.method === 'GET' && !isApiRequest) {
      await serveStatic(request, response)
      return
    }

    sendJson(response, 404, { error: '未找到对应接口' })
  } catch (error) {
    const status = error.status || 500
    if (loggedEndpoint.startsWith('/api/')) {
      studioDb.recordSystemLog({
        traceId,
        endpoint: loggedEndpoint,
        method: request.method || 'GET',
        statusCode: status,
        latencyMs: Date.now() - reqStartedAt,
        errorCode: error.code || String(status),
      })
    }
    sendJson(response, status, {
      error: error.message || '服务异常',
    })
    return
  }

  if (loggedEndpoint.startsWith('/api/') && loggedEndpoint !== '/api/health') {
    studioDb.recordSystemLog({
      traceId,
      endpoint: loggedEndpoint,
      method: request.method || 'GET',
      statusCode: response.statusCode || 200,
      latencyMs: Date.now() - reqStartedAt,
    })
  }
}

function bodyHasByokProbePermission(webAuth) {
  return Boolean(webAuth?.user && ['owner', 'admin', 'creator'].includes(webAuth.user.role))
}

let configQueue = Promise.resolve()
const server = createServer((request, response) => {
  if (request.method === 'POST' && request.url?.startsWith('/api/config')) {
    configQueue = configQueue.catch(() => {}).then(() => handleRequest(request, response))
  } else {
    handleRequest(request, response)
  }
})

function shutdownCleanly() {
  studioDb.close()
  process.exit(0)
}
if (process.send) process.on('disconnect', shutdownCleanly)
process.on('SIGTERM', shutdownCleanly)
process.on('SIGINT', shutdownCleanly)

server.listen(port, host, () => {
  const actualPort = server.address().port
  console.log(`Image Studio desktop server ready on http://${host}:${actualPort}`)
  if ((host === '0.0.0.0' || host === '::') && studioMode !== 'web' && !studioAccessToken) {
    console.warn('[security] Server is listening on all interfaces without STUDIO_MODE=web or STUDIO_ACCESS_TOKEN. Keep Docker port bound to 127.0.0.1 or enable STUDIO_MODE=web / STUDIO_ACCESS_TOKEN.')
  }
})
