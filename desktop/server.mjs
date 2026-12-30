import {collectFile,storeFile,loadFile,assertProjectFileAccess} from './lib/project-files.mjs'
import { visionSettings } from './lib/vision-config.mjs'
import { adviseCommerce } from './lib/commerce-director.mjs'
import { dispatchCommerceBatch } from './lib/commerce-batch.mjs'
import { catalogRead, catalogCommand, runCatalogChunk, assertProductCurrent } from './lib/sku-catalog.mjs'
import { commerceOverview } from './lib/commerce-approval.mjs'
import { productPolicy, requireFeature, checkGeneration, allowAdminRoute } from './lib/product-policy.mjs'
import { agreementFor, changeAgreement, settleCycle } from './lib/billing.mjs'
import { onlineClient } from './lib/online-license.mjs'
import { deviceRequest, licenseOrders, manageOrder, transaction } from './lib/license-orders.mjs'
import { desktopLicense, enforcePeriod, renew, subscription } from './lib/entitlements.mjs'
import { createLocalModels, generateLocal } from './providers/local.mjs'
import { createLifecycle, deploymentChecks, operationSummary, prepareUpgrade } from './lib/operations.mjs'
import { createServer } from 'node:http'
import { mkdir, readFile, rename, stat, writeFile, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { existsSync, statfsSync } from 'node:fs'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { URL, fileURLToPath } from 'node:url'
import { assertSafeEndpointUrl, safeUpstreamFetch } from './lib/ssrf-guard.mjs'
import { maskSecret, openSecret, sealSecret } from './lib/secret-vault.mjs'
import { scanOrphanAssets, sweepOrphanAssets } from './lib/asset-gc.mjs'
import { createStudioDatabases, describeDeploymentTopology, generateSortableId, normalizeStudioMode } from './lib/db-core.mjs'
import { createAuthRbacController, formatSessionCookie, parseCookies, SESSION_COOKIE_NAME } from './lib/auth-rbac.mjs'
import { createBlobStore, isBlobUri } from './lib/blob-store.mjs'
import { assertSafeCreativeContent } from './lib/content-safety.mjs'
import { renderReadOnlyShareHtml, renderShareNotFoundHtml } from './lib/share-page.mjs'
import { signGuardianRequest, verifyGuardianSignature } from './lib/guardian-hmac.mjs'
import { buildPlatformScript } from './lib/build-scripts.mjs'
import { renderStudioIconPngBuffer } from './lib/png-icon.mjs'
import { createGenerationService } from './lib/generation-service.mjs'
import { dataUrlToBuffer, executeProviderEdit, executeProviderGenerate, probeProviderConnection } from './providers/index.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const sharedDir = existsSync(path.join(__dirname, 'shared/model-capabilities.mjs'))
  ? new URL('./shared/', import.meta.url)
  : new URL('../web/shared/', import.meta.url)

const { getModelCapabilities, canonicalModel, validateImageOptions, resolveComparisonOptions } = await import(new URL('model-capabilities.mjs', sharedDir).href)
const { endpointIdentity } = await import(new URL('connection-groups.mjs', sharedDir).href)
const { PROVIDERS, listModels, normalizeCustomModelDefinition, sanitizeExtraParams } = await import(new URL('provider-registry.mjs', sharedDir).href)
const { estimateTaskCost } = await import(new URL('finops-estimator.mjs', sharedDir).href)
const { defaultRules, cleanRules } = await import(new URL('commerce.mjs', sharedDir).href)
const { projectHits } = await import(new URL('asset-library.mjs', sharedDir).href)
const { sanitizeWorkspace } = await import(new URL('project-schema.mjs', sharedDir).href)
const { compileLayeredSceneSpec } = await import(new URL('layered-canvas.mjs', sharedDir).href)
const { resolveEffectiveBrandAssets, resolveBrandFaviconSvgString } = await import(new URL('brand-logo.mjs', sharedDir).href)

const port = Number(process.env.PORT || 8798)
const host = process.env.HOST || '127.0.0.1'
const studioMode = normalizeStudioMode(process.env.STUDIO_MODE)
const isAuthMode = studioMode === 'web' || studioMode === 'saas'
const offline = process.env.STUDIO_OFFLINE === '1'
if (offline && (isAuthMode || host !== '127.0.0.1')) throw new Error('纯本地模式仅适用于本机桌面服务')
const isSaasMode = studioMode === 'saas'
const staticDir = process.env.STATIC_DIR || path.resolve(__dirname, '..', 'web', 'dist')
const opsDir = process.env.OPS_STATIC_DIR || path.resolve(staticDir, '..', 'ops-dist')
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
const guardianSidecarUrl = offline ? '' : String(process.env.GUARDIAN_SIDECAR_URL || '').trim().replace(/\/+$/, '')
const guardianSharedSecret = String(process.env.GUARDIAN_SHARED_SECRET || '').trim()
const appPublicHost = String(process.env.APP_PUBLIC_HOST || '').trim().toLowerCase()
const sharePublicHost = String(process.env.SHARE_PUBLIC_HOST || '').trim().toLowerCase()
const opsAdminHost = String(process.env.OPS_ADMIN_HOST || '').trim().toLowerCase()
const trustCloudflareTunnel = process.env.TRUST_CLOUDFLARE_TUNNEL === '1'
const paymentWebhookSecret = String(process.env.PAYMENT_WEBHOOK_SECRET || '').trim()
const maxConcurrentJobs = Math.max(1, Math.min(32, Number(process.env.MAX_CONCURRENT_JOBS) || 6))

const deployment = deploymentChecks(process.env)
if (process.env.STUDIO_STRICT_DEPLOY === '1' && !deployment.ok) throw new Error(deployment.errors.join('；'))
if (existsSync(path.join(dataDir, '.snapshot-incomplete')) || existsSync(path.join(dataDir, 'studio-snapshot.json'))) throw new Error('请在新的恢复目录中启动，不可直接打开备份或未完成的副本。')
const studioDb = createStudioDatabases(dataDir)
const online = studioMode === 'desktop' && !offline && host === '127.0.0.1' && process.env.STUDIO_ACTIVATION_ORIGIN
  ? onlineClient({root:dataDir, origin:process.env.STUDIO_ACTIVATION_ORIGIN, notify:lease => {
      if (process.connected) process.send({type:'studio:lease',lease}, () => {})
    }}) : null
function currentLicense() {
  const local = desktopLicense(dataDir,process.env.STUDIO_LICENSE_PUBLIC_KEY)
  return online ? online.current(local) : local
}
const localModels = createLocalModels({ dataDir, studioMode, host, locked: lockServerConfig })
const bootRecovery = studioDb.recoverInterruptedJobsOnBoot()
let drainUntil = 0
let activeWrites = 0
const blobStore = createBlobStore({ rootDir: dataDir, ...(offline ? { r2Endpoint: '' } : {}) })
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

// A saved connection may supply credentials for another deployment only at the same provider and exact API root.
function sameEndpoint(source, target) {
  const previous = source && endpointIdentity(source)
  return Boolean(previous && previous.key === endpointIdentity(target)?.key)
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
  const stored = offline || localModels.current ? null : await readStoredConfig()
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
async function readBody(request, limit = maxBodyBytes) {
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > limit) throw Object.assign(new Error('请求内容过大，请减少图片数量或尺寸。'), { status: 413 })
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

async function serveStatic(request, response, ops = false) {
  const rootDir = ops ? opsDir : staticDir
  const requestUrl = new URL(request.url || '/', `http://${host}:${port}`)
  const pathname = ops ? requestUrl.pathname.replace(/^\/ops(?=\/|$)/, '') || '/' : requestUrl.pathname
  let targetPath = pathname === '/'
    ? path.join(rootDir, 'index.html')
    : path.join(rootDir, decodeURIComponent(pathname))

  const normalizedPath = path.resolve(targetPath)
  const isContained = (root, candidate) => {
    const relative = path.relative(root, candidate)
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  }
  if (!isContained(path.resolve(rootDir), normalizedPath)) {
    response.writeHead(403)
    response.end('Forbidden')
    return true
  }

  try {
    const targetStat = await stat(normalizedPath)
    targetPath = targetStat.isDirectory() ? path.join(normalizedPath, 'index.html') : normalizedPath
    if (!isContained(await realpath(rootDir), await realpath(targetPath))) {
      response.writeHead(403); response.end('Forbidden'); return true
    }
    const body = await readFile(targetPath)
    const relativeStatic = path.relative(path.resolve(rootDir), targetPath).replaceAll(path.sep, '/')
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
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https:; frame-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'; worker-src 'self'".replaceAll(' https:', offline ? '' : ' https:'),
      'Content-Type': mimeTypes[path.extname(targetPath)] || 'application/octet-stream',
    })
    response.end(body)
    return true
  } catch {
    if (ops) { response.writeHead(404); response.end('Operations build unavailable'); return true }
    try {
      const indexBody = await readFile(path.join(rootDir, 'index.html'))
      response.writeHead(200, {
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https:; frame-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'; worker-src 'self'".replaceAll(' https:', offline ? '' : ' https:'),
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
  const raw = JSON.stringify(brand)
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

let cachedBundleSig = { mtimeMs: -1, hash: 'dev' }
async function readStaticBundleSignature() {
  try {
    const idxPath = path.join(staticDir, 'index.html')
    const st = await stat(idxPath)
    if (st.mtimeMs === cachedBundleSig.mtimeMs) return cachedBundleSig.hash
    const raw = await readFile(idxPath)
    const hash = createHash('sha256').update(raw).digest('hex').slice(0, 8)
    cachedBundleSig = { mtimeMs: st.mtimeMs, hash }
    return hash
  } catch {
    return 'dev'
  }
}

async function readSystemVersionPayload({ includeSourceBuild = true } = {}) {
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
  const sysSettings = studioDb.getSystemSettings()
  const brandSettings = sysSettings?.brandSettings || null
  const distSig = await readStaticBundleSignature()
  const appBuildId = `${version}-${gitShortSha || 'local'}-${distSig}`

  // Role-based IP & Source Isolation: external SaaS/Web users only get client version & app installer links — NEVER source bundles, build scripts, or internal LAN/topology details!
  if (!includeSourceBuild) {
    return {
      name: String(buildInfo?.name || pkg?.name || 'image-studio'),
      productName: String(brandSettings?.brandName || buildInfo?.productName || pkg?.build?.productName || 'Image Studio'),
      brandHash: computeBrandHash(brandSettings),
      appBuildId,
      ratesRevision: sysSettings.ratesRevision || 1,
      configRevision: sysSettings.configRevision || 1,
      version,
      channel,
      studioMode,
      offline,
      canViewSourceBuild: false,
      releases: {
        latestReleaseUrl,
      },
      buildCommands: [],
    }
  }

  return {
    name: String(buildInfo?.name || pkg?.name || 'image-studio'),
    productName: String(brandSettings?.brandName || buildInfo?.productName || pkg?.build?.productName || 'Image Studio'),
    brandHash: computeBrandHash(brandSettings),
    appBuildId,
    ratesRevision: sysSettings.ratesRevision || 1,
    configRevision: sysSettings.configRevision || 1,
    version,
    gitTag,
    gitCommitSha,
    gitShortSha,
    branch,
    buildTime,
    channel,
    repository,
    studioMode,
    canViewSourceBuild: true,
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
const configuredAllowedHosts = new Set([
  ...(process.env.ALLOWED_HOSTS || '').split(',').map((item) => item.trim().toLowerCase()),
  appPublicHost,
  sharePublicHost,
  opsAdminHost,
].filter(Boolean))

function normalizeBareHost(rawHost = '') {
  const normalized = String(rawHost || '').trim().toLowerCase()
  if (!normalized) return ''
  return normalized.startsWith('[')
    ? normalized.slice(0, normalized.indexOf(']') + 1)
    : normalized.split(':')[0]
}

function isPrivateOrLoopbackSocketIp(remoteAddress = '') {
  const ip = String(remoteAddress || '').replace(/^::ffff:/, '').trim()
  if (!ip || ip === '127.0.0.1' || ip === '::1') return true
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true
  const m172 = /^172\.(\d{1,3})\./.exec(ip)
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true
  return false
}

function resolveClientIp(request) {
  const sockIp = String(request.socket?.remoteAddress || '').trim()
  if (trustCloudflareTunnel && isPrivateOrLoopbackSocketIp(sockIp)) {
    const cfIp = String(request.headers['cf-connecting-ip'] || '').trim()
    if (cfIp) return cfIp.slice(0, 64)
  }
  const realIp = isPrivateOrLoopbackSocketIp(sockIp) ? String(request.headers['x-real-ip'] || '').trim() : ''
  return (realIp || sockIp || 'unknown').slice(0, 64)
}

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

function getHostLanIpv4Set() {
  const ips = new Set()
  try {
    const nets = os.networkInterfaces()
    for (const entries of Object.values(nets)) {
      for (const net of entries || []) {
        if (net && net.family === 'IPv4' && !net.internal && net.address) {
          ips.add(net.address.toLowerCase())
        }
      }
    }
  } catch {}
  return ips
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
  if (bareHost && configuredAllowedHosts.has(bareHost)) return true
  // When explicitly bound to 0.0.0.0 / ::, automatically permit the machine's own LAN IPv4 addresses
  // (still rejecting arbitrary domain names to preserve DNS Rebinding protection).
  if ((host === '0.0.0.0' || host === '::') && bareHost && getHostLanIpv4Set().has(bareHost)) {
    return normalized === `${bareHost}:${actualPort}` || ((actualPort === 80 || actualPort === 443) && normalized === bareHost)
  }
  return false
}

function hasPublicProxyHeaders(headers) {
  return Boolean(
    headers['cf-connecting-ip'] ||
    headers['x-forwarded-for'] ||
    headers['x-real-ip'] ||
    headers['forwarded'],
  )
}

function formatConfigPayload(runtimeConfig, extra = {}, webAuth = null) {
  const local = localModels.current
  if (local) return { ...extra, studioMode, provider: local.kind, model: local.kind === 'native' ? local.model.slice(0, -65) : local.model, capabilityModel: 'studio-byom',
    source: 'local-model', localModelId: local.id, activeProfileId: local.id, activeProfileName: '自有推理 · 不扣平台算力',
    profiles: [], customModels: [], canEdit: false, allowSessionByok: false, requiresSetup: false, hasApiKey: false }
  if (offline) return { ...extra, studioMode, provider: 'offline', model: '请选择本机模型', source: 'offline',
    offline: true, canEdit: false, requiresSetup: true, profiles: [], customModels: [], allowSessionByok: false, hasApiKey: false }
  const webUser = webAuth?.user || null
  const activeWs = webAuth?.activeWorkspace || null
  const isPlatformKeyManager = !isAuthMode || Boolean(webUser?.isPlatformSuperadmin)
  const isWsAdmin = ['owner', 'admin'].includes(webAuth?.effectiveRole)
  const userByok = isAuthMode && webUser ? authRbac.getUserByokSummary(webUser.id) : null
  const tenantByok = isAuthMode && activeWs ? authRbac.getTenantByokSummary(activeWs.id, isWsAdmin) : null
  const allowPersonalByok = activeWs ? activeWs.allowPersonalByok : runtimeConfig.allowSessionByok

  return {
    ...extra,
    studioMode,
    provider: tenantByok?.configured && !isPlatformKeyManager ? tenantByok.provider : runtimeConfig.provider,
    model: tenantByok?.configured && !isPlatformKeyManager ? tenantByok.model : runtimeConfig.model,
    capabilityModel: tenantByok?.configured && !isPlatformKeyManager
      ? (tenantByok.capabilityModel || canonicalModel(tenantByok.model, runtimeConfig.customModels))
      : runtimeConfig.capabilityModel,
    baseUrl: isPlatformKeyManager ? runtimeConfig.baseUrl : '',
    apiVersion: runtimeConfig.apiVersion || 'v1',
    authHeader: isPlatformKeyManager ? runtimeConfig.authHeader || '' : '',
    extraParams: isPlatformKeyManager ? runtimeConfig.extraParams || {} : {},
    hasApiKey: runtimeConfig.hasApiKey || Boolean(tenantByok?.configured) || Boolean(userByok?.configured),
    maskedApiKey: isPlatformKeyManager
      ? runtimeConfig.maskedApiKey
      : (userByok?.maskedApiKey || tenantByok?.maskedApiKey || ''),
    source: userByok?.configured && !isPlatformKeyManager
      ? 'user-byok-vault'
      : (tenantByok?.configured && !isPlatformKeyManager ? 'tenant-byok-vault' : runtimeConfig.source),
    canEdit: isPlatformKeyManager ? runtimeConfig.canEdit : false,
    canViewUsd: isPlatformKeyManager,
    allowSessionByok: allowPersonalByok,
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
    tenantByok,
    activeWorkspace: activeWs,
    requiresSetup: !runtimeConfig.hasApiKey && !tenantByok?.configured && !userByok?.configured,
  }
}

function assertServerConfigEditable(webAuth) {
  if (isAuthMode) {
    authRbac.assertPermission(webAuth, 'keys:manage', { requirePlatformSuperadmin: isSaasMode })
  }
  if (lockServerConfig) {
    throw Object.assign(
      new Error('服务端已锁定全局连接配置，请切换为「仅当前浏览器会话生效」使用自定义密钥。'),
      { status: 403 },
    )
  }
}

function currentProduct(auth, managementHost = false) {
  const period = isSaasMode && auth?.activeWorkspace ? subscription(studioDb.coreDb, auth.activeWorkspace.id) : null
  const license = isAuthMode ? null : currentLicense()
  const policy = productPolicy({ mode: studioMode, auth, managementHost, period, license })
  if (!isAuthMode) {
    if (online) policy.activation = online.state()
    policy.canImportLicense = Boolean(process.env.STUDIO_LICENSE_PUBLIC_KEY)
    policy.licensePreview = process.env.STUDIO_LICENSE_PREVIEW === '1'
  }
  return policy
}

function resolveEffectiveGenerationContext(runtimeConfig, body, webAuth, request = null) {
  const activeWs = webAuth?.activeWorkspace || null
  const workspaceId = isSaasMode ? (activeWs?.id || '') : ''
  const workspaceName = activeWs?.name || ''
  const username = webAuth?.user?.displayName || webAuth?.user?.username || 'local'
  const clientDevice = detectClientDevice(request?.headers?.['user-agent'], body?.clientDevice)
  const sysSettings = studioDb.getSystemSettings()
  const allowPersonalByok = activeWs ? activeWs.allowPersonalByok : (sysSettings.allowByok && runtimeConfig.allowSessionByok)
  const memberCap = Number(activeWs?.memberMonthlyLimitMicros || webAuth?.user?.monthlyQuotaMicros || 0)

  const local = localModels.current
  checkGeneration(currentProduct(webAuth), body, request?.url?.split('?')[0], local?.kind)
  if (local || body.localModelId) {
    if (!local || body.localModelId !== local.id || body.sessionConnection) {
      throw Object.assign(new Error('推理来源已改变，请刷新工作台后确认。'), { status: 409 })
    }
    if (request?.url?.split('?')[0] === '/api/images/compare') throw Object.assign(new Error('本机引擎不支持跨模型对比'), { status: 400 })
    return { effectiveConfig: { provider: local.kind, model: local.kind === 'native' ? local.model.slice(0, -65) : local.model, local, capabilityModel: 'studio-byom' },
      billingSource: 'local', keyTrack: 'byom', deductWorkspaceWallet: false, workspaceId, workspaceName,
      userId: webAuth?.user?.id || 'local', username, clientDevice, userQuotaMicros: 0 }
  }
  // Priority 1: Ephemeral per-request Session BYOK
  if (body.sessionConnection && typeof body.sessionConnection === 'object' && body.sessionConnection.apiKey) {
    if (isAuthMode && !allowPersonalByok) {
      throw Object.assign(new Error('当前空间套餐尚未解锁个人自定义密钥（BYOK），请升级套餐或使用空间模型池。'), { status: 403 })
    }
    const sessionOverride = resolveSessionRuntimeOverride({ ...runtimeConfig, allowSessionByok: true }, body.sessionConnection)
    if (sessionOverride) {
      return {
        effectiveConfig: sessionOverride,
        billingSource: 'byok',
        keyTrack: 'session_byok',
        deductWorkspaceWallet: false,
        workspaceId,
        workspaceName,
        userId: webAuth?.user?.id || 'local',
        username,
        clientDevice,
        userQuotaMicros: 0,
      }
    }
  }

  // Priority 2: Encrypted personal BYOK vault (when user opted into useUserByok !== false)
  if (isAuthMode && webAuth?.user && body.useUserByok !== false && allowPersonalByok) {
    const personalByok = authRbac.resolveUserByokRuntime(webAuth.user.id)
    if (personalByok) {
      return {
        effectiveConfig: {
          ...runtimeConfig,
          ...personalByok,
          capabilityModel: personalByok.capabilityModel || canonicalModel(personalByok.model, runtimeConfig.customModels),
        },
        billingSource: 'byok',
        keyTrack: 'personal_byok',
        deductWorkspaceWallet: false,
        workspaceId,
        workspaceName,
        userId: webAuth.user.id,
        username,
        clientDevice,
        userQuotaMicros: 0,
      }
    }
  }

  // Priority 3: Two-Layer Envelope Encrypted Corporate Tenant BYOK Vault (0 plaintext exposure to Creators!)
  if (isAuthMode && activeWs?.allowTenantByok && body.useTenantByok !== false) {
    const tenantByok = authRbac.resolveTenantByokRuntime(activeWs.id)
    if (tenantByok) {
      return {
        effectiveConfig: {
          ...runtimeConfig,
          ...tenantByok,
          capabilityModel: tenantByok.capabilityModel || canonicalModel(tenantByok.model, runtimeConfig.customModels),
        },
        billingSource: 'byok',
        keyTrack: 'tenant_byok',
        deductWorkspaceWallet: false,
        workspaceId,
        workspaceName,
        userId: webAuth?.user?.id || 'local',
        username,
        clientDevice,
        userQuotaMicros: memberCap,
      }
    }
  }

  if (offline) throw Object.assign(new Error('纯本地模式需要选择本机模型。'), { status: 409 })
  // Priority 4: Platform managed pool / Desktop local profile
  return {
    effectiveConfig: runtimeConfig,
    billingSource: isAuthMode ? 'platform' : 'local',
    keyTrack: isAuthMode ? 'platform_pool' : 'local',
    deductWorkspaceWallet: isSaasMode,
    workspaceId,
    workspaceName,
    userId: webAuth?.user?.id || 'local',
    username,
    clientDevice,
    userQuotaMicros: isAuthMode ? memberCap : 0,
  }
}

function enforceContentSafetyWithTrace({ prompts = [], workflow = 'generate', webAuth = null, request = null, traceId }) {
  try {
    assertSafeCreativeContent(prompts)
  } catch (err) {
    studioDb.recordRequestTrace({
      traceId,
      workspaceId: webAuth?.activeWorkspace?.id || '',
      workspaceName: webAuth?.activeWorkspace?.name || '',
      userId: webAuth?.user?.id || 'local',
      username: webAuth?.user?.displayName || webAuth?.user?.username || 'local',
      workflow,
      provider: 'pre_flight_guard',
      model: '',
      billingSource: isAuthMode ? 'platform' : 'local',
      promptExcerpt: Array.isArray(prompts) ? prompts.join(' ') : String(prompts || ''),
      imageCount: 0,
      statusCode: err.status || 422,
      statusCategory: 'content_filter',
      errorCode: err.code || 'CONTENT_SAFETY_BLOCKED',
      errorMessage: err.message || '内容安全拦截',
      latencyMs: 1,
      upstreamCostMicros: 0,
      retailChargedMicros: 0,
      clientDevice: detectClientDevice(request?.headers?.['user-agent']),
    })
    throw err
  }
}

let activeRunningJobs = 0
const pendingJobWaiters = []

function acquireJobSlot(jobId, priority = 10) {
  if (activeRunningJobs < (localModels.current?.kind === 'native' ? 1 : maxConcurrentJobs)) {
    activeRunningJobs += 1
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    pendingJobWaiters.push({ jobId, priority, resolve })
    pendingJobWaiters.sort((a, b) => b.priority - a.priority)
  })
}

function releaseJobSlot() {
  const next = pendingJobWaiters.shift()
  if (next) {
    next.resolve(true)
  } else {
    activeRunningJobs = Math.max(0, activeRunningJobs - 1)
  }
}

function detectClientDevice(userAgent = '', explicitDevice = '') {
  if (explicitDevice === 'mobile' || explicitDevice === 'desktop') return explicitDevice
  return /iphone|ipad|ipod|android|mobile|harmonyos|micromessenger/i.test(String(userAgent || ''))
    ? 'mobile'
    : 'desktop'
}

async function collectVmCapacityTelemetry(traces24h) {
  const cpuCores = Math.max(1, os.cpus()?.length || 1)
  const [load1m = 0, load5m = 0, load15m = 0] = os.loadavg ? os.loadavg() : [0, 0, 0]
  const cpuLoadPct = Math.min(100, Math.round((load1m / cpuCores) * 100))
  const totalMemBytes = os.totalmem()
  const freeMemBytes = os.freemem()
  const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes)
  const memUsedPct = totalMemBytes > 0 ? Math.round((usedMemBytes / totalMemBytes) * 100) : 0
  const rssBytes = process.memoryUsage().rss

  let diskTotalBytes = 0
  let diskFreeBytes = 0
  try {
    const fsStat = statfsSync(dataDir)
    diskTotalBytes = Number(fsStat.blocks || 0) * Number(fsStat.bsize || 4096)
    diskFreeBytes = Number(fsStat.bavail || 0) * Number(fsStat.bsize || 4096)
  } catch {}
  const diskUsedPct = diskTotalBytes > 0 ? Math.round(((diskTotalBytes - diskFreeBytes) / diskTotalBytes) * 100) : 0

  let sqliteBytes = 0
  for (const name of ['core_oltp.db', 'core_oltp.db-wal', 'telemetry.db', 'telemetry.db-wal']) {
    try {
      const st = await stat(path.join(dataDir, name))
      sqliteBytes += Number(st.size || 0)
    } catch {}
  }

  const rate429 = Number(traces24h.rateLimit429Count || 0)
  const queueDepth = pendingJobWaiters.length
  const saturationPct = Math.round((activeRunningJobs / Math.max(1, maxConcurrentJobs)) * 100)

  let level = 'healthy'
  const recommendations = []
  if (rate429 >= 3) {
    level = 'scale_up_soon'
    recommendations.push(`过去 24h 触发 ${rate429} 次上游 429 限流：建议在「模型池与429防线」启用 Foundry Guard 并挂载第二区域备份节点。`)
  }
  if (cpuLoadPct >= 80 || memUsedPct >= 85) {
    level = 'urgent_scale'
    recommendations.push(`宿主机负载偏高（CPU ${cpuLoadPct}% · 内存 ${memUsedPct}%）：建议升级 Ubuntu VM 规格或降低单机并发；SQLite 模式只允许一个写入实例。`)
  }
  if (diskUsedPct >= 85) {
    level = level === 'urgent_scale' ? 'urgent_scale' : 'scale_up_soon'
    recommendations.push(`数据盘已用 ${diskUsedPct}%：请扩容或核对备份。R2 仍保留本地缓存，不会自动释放磁盘。`)
  }
  if (queueDepth >= 4 || saturationPct >= 90) {
    level = level === 'urgent_scale' ? 'urgent_scale' : 'scale_up_soon'
    recommendations.push(`并发队列接近满载（运行中 ${activeRunningJobs}/${maxConcurrentJobs}，排队 ${queueDepth}）：可调高 MAX_CONCURRENT_JOBS 或增加上游模型池并发配额。`)
  }
  if (!recommendations.length) {
    recommendations.push(`当前单台 VM 承载充裕（CPU 负载 ${cpuLoadPct}% · 内存 ${memUsedPct}% · 并发槽位 ${activeRunningJobs}/${maxConcurrentJobs}），无需扩容。`)
  }

  return {
    hostname: os.hostname(),
    platform: `${os.platform()}-${os.arch()}`,
    uptimeSec: Math.round(process.uptime()),
    cpuCores,
    load1m: Number(load1m.toFixed(2)),
    load5m: Number(load5m.toFixed(2)),
    load15m: Number(load15m.toFixed(2)),
    cpuLoadPct,
    totalMemBytes,
    usedMemBytes,
    memUsedPct,
    rssBytes,
    diskTotalBytes,
    diskFreeBytes,
    diskUsedPct,
    sqliteBytes,
    blobDriver: blobStore.driver,
    activeRunningJobs,
    maxConcurrentJobs,
    queuedWaiters: queueDepth,
    scaleLevel: level,
    recommendations,
  }
}

function buildPlatformGatewayCandidates(effectiveConfig, requestedModel = '') {
  const dbGateways = studioDb.listUpstreamGateways({ includeEncrypted: true }).filter((gw) => gw.enabled)
  const modelKey = String(requestedModel || effectiveConfig.model || '').trim()
  const resolvedPool = []

  for (const gw of dbGateways) {
    if (gw.supportedModels.length > 0 && modelKey && !gw.supportedModels.includes(modelKey)) {
      continue
    }
    let plainKey = ''
    try { plainKey = openSecret(gw.encryptedApiKey, vaultOptions) } catch { plainKey = '' }
    if (!plainKey || !gw.baseUrl) continue
    resolvedPool.push({
      id: gw.id,
      name: gw.name,
      priority: gw.priority,
      coolingDown: gw.coolingDown,
      isFoundryGuard: gw.isFoundryGuard,
      config: {
        ...effectiveConfig,
        provider: gw.provider || effectiveConfig.provider,
        baseUrl: gw.baseUrl,
        apiKey: plainKey,
        apiVersion: gw.apiVersion || effectiveConfig.apiVersion,
        authHeader: gw.authHeader || effectiveConfig.authHeader,
        model: gw.modelOverride || effectiveConfig.model,
        capabilityModel: effectiveConfig.capabilityModel || canonicalModel(gw.modelOverride || effectiveConfig.model, effectiveConfig.customModels),
      },
    })
  }

  const healthy = resolvedPool.filter((g) => !g.coolingDown)
  const cooling = resolvedPool.filter((g) => g.coolingDown)
  const defaultEntry = (effectiveConfig?.baseUrl && effectiveConfig?.apiKey)
    ? [{
        id: 'default-env',
        name: effectiveConfig.activeProfileName || '默认主模型网关',
        priority: 500,
        coolingDown: false,
        isFoundryGuard: /foundry|guard/i.test(String(effectiveConfig.baseUrl || '')),
        config: effectiveConfig,
      }]
    : []

  if (healthy.length > 0 || cooling.length > 0) {
    // Avoid duplicating the exact same baseUrl+model as defaultEntry
    const seen = new Set(resolvedPool.map((g) => `${g.config.baseUrl}::${g.config.model}`))
    const extraDefault = defaultEntry.filter((d) => !seen.has(`${d.config.baseUrl}::${d.config.model}`))
    return [...healthy, ...extraDefault, ...cooling]
  }

  return defaultEntry.length
    ? defaultEntry
    : [{ id: 'default-env', name: '当前连接配置', priority: 1, coolingDown: false, isFoundryGuard: false, config: effectiveConfig }]
}

async function executeProviderWithPoolFailover({
  mode,
  effectiveConfig,
  providerPayload,
  signal, stage,
  billingSource,
  keyTrack,
  traceId,
  workspaceId,
  userId,
}) {
  const traceHeaders = {
    'X-Trace-Id': traceId,
    'X-Workspace-Id': workspaceId || 'local',
    'X-Studio-User-Id': userId || 'local',
    'X-Studio-Model': effectiveConfig.model || '',
  }

  if (keyTrack === 'byom') {
    if (mode !== 'generate') throw Object.assign(new Error('当前本机引擎仅支持文生图'), { status: 400 })
    const result = await generateLocal(effectiveConfig.local, providerPayload, signal, stage, dataDir)
    return { ...result, gatewayId: 'byom', gatewayName: effectiveConfig.provider, failoverAttempts: 0 }
  }
  // Only platform_pool / local uses the platform's multi-source failover pool; BYOK strictly calls the customer's own endpoint!
  const candidates = (billingSource === 'platform' || keyTrack === 'local')
    ? buildPlatformGatewayCandidates(effectiveConfig, effectiveConfig.model)
    : [{ id: keyTrack || 'byok', name: '客户自有 BYOK 网关', isFoundryGuard: false, config: effectiveConfig }]

  let lastErr = null
  for (let idx = 0; idx < candidates.length; idx += 1) {
    const candidate = candidates[idx]
    const startedMs = Date.now()
    const cfgWithTrace = {
      ...candidate.config,
      traceHeaders,
    }
    try {
      const res = mode === 'edit'
        ? await executeProviderEdit(cfgWithTrace, providerPayload, { signal })
        : await executeProviderGenerate(cfgWithTrace, providerPayload, { signal })
      const latencyMs = Date.now() - startedMs
      studioDb.recordUpstreamGatewayOutcome(candidate.id, {
        ok: true,
        statusCode: 200,
        latencyMs,
        failoverRescued: idx > 0,
      })
      return {
        ...res,
        gatewayId: candidate.id,
        gatewayName: candidate.name,
        failoverAttempts: idx,
      }
    } catch (err) {
      signal?.throwIfAborted()
      const latencyMs = Date.now() - startedMs
      studioDb.recordUpstreamGatewayOutcome(candidate.id, {
        ok: false,
        statusCode: err.upstreamStatus || err.status || 500,
        latencyMs,
        error: err.message,
      })
      lastErr = Object.assign(err, {
        gatewayId: candidate.id,
        gatewayName: candidate.name,
        failoverAttempts: idx,
      })
      if (err.retryableFailover && idx < candidates.length - 1) {
        continue
      }
      throw lastErr
    }
  }
  throw lastErr || new Error('无可用上游模型节点')
}

const { computePricingMatrix, prepareGeneration, prepareComparison, executeTrackedGeneration, cancelGeneration } = createGenerationService({
  studioDb, isSaasMode, receiptStore: isAuthMode ? blobStore : undefined, executeProvider: executeProviderWithPoolFailover,
})

async function handleRequest(request, response) {
  const reqStartedAt = Date.now()
  const traceId = generateSortableId('tr')
  let loggedEndpoint = ''
  let writeInProgress = false
  try {
    const actualPort = server.address().port
    const rawHostHeader = String(request.headers.host || '').trim()
    const forwardedHost = (trustCloudflareTunnel && isPrivateOrLoopbackSocketIp(request.socket?.remoteAddress))
      ? String(request.headers['x-forwarded-host'] || '').split(',')[0].trim()
      : ''
    const requestHost = forwardedHost || rawHostHeader
    const guardianProbe = requestHost === 'image-studio:8798' && guardianSharedSecret &&
      ['/api/health?deep=1', '/api/internal/checkpoint'].includes(request.url) && !hasPublicProxyHeaders(request.headers)
    if (!guardianProbe && !isAllowedHostHeader(requestHost, actualPort)) {
      sendJson(response, 403, { error: '不允许的 Host' }); return
    }

    const parsedUrl = new URL(request.url || '/', `http://${requestHost}`)
    const requestPathname = parsedUrl.pathname
    loggedEndpoint = requestPathname
    const bareReqHost = normalizeBareHost(requestHost)
    const isShareDomainReq = Boolean(sharePublicHost && (requestHost.toLowerCase() === sharePublicHost || bareReqHost === sharePublicHost))
    const isOpsDomainReq = Boolean(opsAdminHost && (requestHost.toLowerCase() === opsAdminHost || bareReqHost === opsAdminHost))

    // 1. Container & Sidecar Health Probe (blocks spoofed public proxy headers on loopback)
    if (request.method === 'GET' && requestPathname === '/api/health') {
      if (isLoopbackHostHeader(requestHost, actualPort) && hasPublicProxyHeaders(request.headers)) {
        sendJson(response, 403, { error: '不允许通过代理头伪造本地健康探针' }); return
      }
      if (parsedUrl.searchParams.get('deep') === '1') {
        const versionInfo = await readSystemVersionPayload()
        const quick = studioDb.coreDb.prepare('PRAGMA quick_check').get()
        const ready = quick?.quick_check === 'ok' && Date.now() >= drainUntil
        sendJson(response, ready ? 200 : 503, {
          ok: ready,
          dbHealthy: quick?.quick_check === 'ok',
          blobDriver: blobStore.driver,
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
      if (JSON.parse(rawBody || '{}').resume === true) {
        drainUntil = 0
        sendJson(response, 200, { ok: true }); return
      }
      const result = prepareUpgrade(studioDb, activeWrites + activeRunningJobs + pendingJobWaiters.length)
      if (result.ok) drainUntil = Date.now() + 300_000
      sendJson(response, result.ok ? 200 : 409, result); return
    }

    if (['POST', 'DELETE', 'PATCH', 'PUT'].includes(request.method)) {
      if (Date.now() < drainUntil) {
        sendJson(response, 503, { error: '升级维护中，暂不接受写入，请稍后再试。' }, { 'Retry-After': '15' }); return
      }
      if (!['/api/admin/upgrade', '/api/admin/rollback'].includes(requestPathname)) {
        activeWrites++
        writeInProgress = true
      }
    }

    if (!lifecycle.accepting && request.method === 'POST' &&
        (requestPathname === '/api/jobs' || requestPathname === '/api/commerce/batches' || requestPathname.startsWith('/api/commerce/director') || requestPathname.startsWith('/api/images/'))) {
      sendJson(response, 503, { error: '服务暂停接单，已提交任务可继续查询或停止。' }); return
    }

    // 2.5 Strict Public Share Domain Isolation (`s.yourdomain.com`):
    // Strips cookies and blocks ALL workbench, auth, and admin surfaces on the public UGC share domain!
    if (isShareDomainReq) {
      delete request.headers.cookie
      delete request.headers.authorization
      const allowedOnShareHost =
        requestPathname.startsWith('/s/') ||
        requestPathname === '/favicon.svg' ||
        requestPathname === '/apple-touch-icon.png' ||
        requestPathname.startsWith('/api/brand/')
      if (!allowedOnShareHost) {
        sendJson(response, 404, { error: '公开审稿短链域名不提供后台与创作服务。' })
        return
      }
    }

    // 2.8 Internal HMAC billing gateway only. Never accept raw provider callbacks here.
    if (request.method === 'POST' && requestPathname === '/api/webhooks/payment') {
      if (!paymentWebhookSecret) {
        sendJson(response, 503, { error: '支付回调密钥 (PAYMENT_WEBHOOK_SECRET) 未配置。' }); return
      }
      const rawBody = await readBody(request)
      const providedSig = String(request.headers['x-payment-signature'] || '').trim().replace(/^sha256=/i, '')
      const computedHmac = createHmac('sha256', paymentWebhookSecret).update(rawBody).digest('hex')
      if (!constantTimeEquals(providedSig, computedHmac)) {
        sendJson(response, 401, { error: '支付回调签名校验未通过。' }); return
      }
      const payload = JSON.parse(rawBody || '{}')
      requireFeature(payload.provider !== 'wechatpay-test', '离线演练不能通过支付网关入账。')
      if (payload.type?.startsWith?.('subscription.') || payload.agreementId != null) {
        requireFeature(isSaasMode && !isOpsDomainReq && paymentWebhookSecret.length >= 32, '订阅回调仅支持已配置独立强密钥的 SaaS 工作台。')
        const period = settleCycle(studioDb.coreDb,payload)
        if (!period.duplicate) studioDb.recordBusinessEvent({traceId,actorId:'payment_webhook',eventName:'subscription_paid',entityId:payload.agreementId})
        sendJson(response,200,period); return
      }
      const outcome = studioDb.applyIdempotentPaymentWebhook({
        provider: payload.provider || 'stripe',
        externalEventId: payload.externalEventId || payload.id,
        workspaceId: payload.workspaceId,
        amountCents: payload.amountCents,
        currency: payload.currency || 'USD',
        creditsMicros: payload.creditsMicros,
        planTier: payload.planTier || '',
      })
      studioDb.recordBusinessEvent({ traceId, actorId: 'payment_webhook', eventName: 'payment_settled', entityId: String(payload.workspaceId || '') })
      sendJson(response, 200, outcome)
      return
    }

    // 3. Public Read-Only WeChat Share Snapshot (`/s/:token`, `/s/:token/og.png`, `/s/:token/before.png`, `POST /s/:token/report`)
    if (requestPathname.startsWith('/s/')) {
      const rest = requestPathname.slice(3)
      if (request.method === 'POST' && rest.endsWith('/report')) {
        const repToken = decodeURIComponent(rest.slice(0, -'/report'.length))
        const body = await parseJsonBody(request)
        const reported = studioDb.reportShareAbuse(repToken, body.reason || 'public_report')
        studioDb.recordBusinessEvent({ traceId, actorId: resolveClientIp(request), eventName: 'share_reported', entityId: repToken })
        sendJson(response, 200, reported)
        return
      }
      if (request.method === 'GET') {
        const isOgImage = rest.endsWith('/og.png')
        const isBeforeImage = rest.endsWith('/before.png')
        const shareToken = decodeURIComponent(
          isOgImage ? rest.slice(0, -'/og.png'.length)
            : isBeforeImage ? rest.slice(0, -'/before.png'.length)
              : rest.replace(/\/+$/, ''),
        )
        const record = studioDb.getActiveShareLink(shareToken, !isOgImage && !isBeforeImage)
        if (!record) {
          response.writeHead(404, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'private, no-store, max-age=0',
            'X-Content-Type-Options': 'nosniff',
          })
          response.end(renderShareNotFoundHtml())
          return
        }
        if (isOgImage || isBeforeImage) {
          const sourceRef = isBeforeImage ? record.before_data_url : record.after_data_url
          let outBuf = null
          let outMime = 'image/png'
          if (isBlobUri(sourceRef)) {
            const loadedBlob = await blobStore.readBlobBuffer(sourceRef)
            if (loadedBlob) {
              outBuf = loadedBlob.buffer
              outMime = loadedBlob.mimeType
            }
          } else if (sourceRef && String(sourceRef).startsWith('data:image/')) {
            const decoded = dataUrlToBuffer(sourceRef)
            outBuf = decoded.buffer
            outMime = decoded.mimeType || 'image/png'
          }
          if (!outBuf) {
            response.writeHead(404); response.end('Not Found'); return
          }
          response.writeHead(200, {
            'Content-Type': outMime,
            'Content-Length': outBuf.byteLength,
            'Cache-Control': 'private, no-store, max-age=0',
            'X-Content-Type-Options': 'nosniff',
          })
          response.end(outBuf)
          return
        }
        studioDb.recordOpsReach({ channel: 'wechat_share', actionName: record.share_mode === 'live_copy' ? 'view_live_copy' : 'view_share', savedSecondsEst: 45 })
        const proto = request.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
        const brandName = studioDb.getSystemSettings()?.brandSettings?.brandName || 'Image Studio'
        const cspNonce = randomBytes(16).toString('base64')
        const encTok = encodeURIComponent(shareToken)
        const html = renderReadOnlyShareHtml(record, `${proto}://${requestHost}`, brandName, {
          cspNonce,
          afterImageUrl: isBlobUri(record.after_data_url) ? `/s/${encTok}/og.png` : record.after_data_url,
          beforeImageUrl: isBlobUri(record.before_data_url) ? `/s/${encTok}/before.png` : record.before_data_url,
        })
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'private, no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${cspNonce}'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        })
        response.end(html)
        return
      }
    }

    // 3.2 Enterprise OIDC / SSO Redirect Callback (`/api/auth/sso/:slug/callback`)
    if (request.method === 'GET' && requestPathname.startsWith('/api/auth/sso/') && requestPathname.endsWith('/callback')) {
      if (!isAuthMode) {
        response.writeHead(302, { Location: '/' }); response.end(); return
      }
      const slug = decodeURIComponent(requestPathname.slice('/api/auth/sso/'.length, -'/callback'.length))
      const code = parsedUrl.searchParams.get('code') || ''
      const state = parsedUrl.searchParams.get('state') || ''
      const isSecureReq = request.headers['x-forwarded-proto'] === 'https'
      const session = await authRbac.completeOidcCallback(slug, { code, state }, {
        ipHint: request.socket.remoteAddress || '',
        userAgent: request.headers['user-agent'] || '',
      })
      studioDb.recordBusinessEvent({ traceId, actorId: session.user.id, actorRole: session.user.role, eventName: 'sso_login' })
      response.writeHead(302, {
        Location: '/',
        'Set-Cookie': formatSessionCookie(session.rawSessionToken, { secure: isSecureReq }),
        'Cache-Control': 'no-store',
      })
      response.end()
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
        background_color: '#F7F7F8',
        theme_color: '#F7F7F8',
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
        const isFaviconReq = requestPathname === '/favicon.svg'
        let svgBody = ''
        if (brand?.customSvgRaw && brand.customSvgRaw.includes('<svg')) {
          svgBody = brand.customSvgRaw
        } else if (isFaviconReq) {
          svgBody = resolveBrandFaviconSvgString(brand, 'dark')
        } else if (typeof brand?.svgDataUrl === 'string' && brand.svgDataUrl.startsWith('data:image/svg+xml;utf8,')) {
          svgBody = decodeURIComponent(brand.svgDataUrl.slice('data:image/svg+xml;utf8,'.length))
        } else {
          svgBody = decodeURIComponent(resolveEffectiveBrandAssets(brand, 'dark').logoUrl.split(',')[1])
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
      if (!pngBuffer && !brand) {
        const file = targetSize === 180 ? 'apple-touch-icon.png' : `studio-${targetSize}.png`
        pngBuffer = await readFile(path.join(staticDir, file)).catch(() => null)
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

    // Native clients carry an opaque device credential, never browser cookies or an admin session.
    if (isSaasMode && !isOpsDomainReq && !origin && requestPathname === '/api/activation' && request.method === 'POST') {
      let input
      try { input = JSON.parse(await readBody(request,4096)) }
      catch (error) { sendJson(response,error.status || 400,{error:'设备请求格式无效'}); return }
      const result = deviceRequest(studioDb.coreDb,input || {})
      if (input.action !== 'refresh') studioDb.recordBusinessEvent({traceId,actorId:'desktop',eventName:`device_${input.action}`,entityId:result.deviceId || ''})
      sendJson(response,200,result); return
    }

    // 5. Session Bootstrap & Optional Access Passcode Gate
    if (request.method === 'GET' && requestPathname === '/api/session') {
      if (!validAccessToken(request.headers['x-studio-access-token'])) {
        sendJson(response, 401, {
          error: '请输入访问口令以解锁 Image Studio Web 工作台',
          requiresAccessToken: true,
        })
        return
      }
      const webAuth = isAuthMode ? authRbac.authenticateRequest(request) : null
      sendJson(response, 200, {
        token: sessionToken, offline,
        studioMode,
        accessProtected: Boolean(studioAccessToken),
        ownerInitialized: isAuthMode ? authRbac.hasOwnerInitialized() : true,
        authenticated: isAuthMode ? Boolean(webAuth) : true,
        user: webAuth?.user || null,
        activeWorkspace: webAuth?.activeWorkspace || null,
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

    // 6. Web & Multi-Tenant SaaS Authentication Endpoints (`/api/auth/*`)
    const webAuth = isAuthMode ? authRbac.authenticateRequest(request) : null
    const managementHost = !opsAdminHost || isOpsDomainReq || isLoopbackHostHeader(requestHost, actualPort)
    const product = () => currentProduct(webAuth, managementHost)
    const isSecureReq = request.headers['x-forwarded-proto'] === 'https' || trustCloudflareTunnel
    const clientIpHint = resolveClientIp(request)

    if (requestPathname === '/api/auth/status' && request.method === 'GET') {
      const settings = studioDb.getSystemSettings()
      const activeWs = webAuth?.activeWorkspace || null
      const effectiveBrand = (isSaasMode && activeWs?.whiteLabelEnabled && activeWs?.brandSettings) ? activeWs.brandSettings : settings.brandSettings
      sendJson(response, 200, {
        studioMode,
        version: (await readSystemVersionPayload({ includeSourceBuild: false })).version,
        product: product(),
        isSaasMode,
        hostRole: isOpsDomainReq ? 'ops' : 'app',
        preferAsyncJobs: trustCloudflareTunnel || isSaasMode,
        initialized: isAuthMode ? authRbac.hasOwnerInitialized() : true,
        hasPlatformOwner: isAuthMode ? authRbac.hasOwnerInitialized() : true,
        authenticated: isAuthMode ? Boolean(webAuth) : true,
        requiresPasswordChange: Boolean(webAuth?.user?.mustChangePassword),
        user: webAuth?.user || (isAuthMode ? null : { id: 'local', username: 'local', displayName: '本机工作台', role: 'owner', isPlatformSuperadmin: false, status: 'active', monthlyQuotaMicros: 0 }),
        activeWorkspace: activeWs,
        workspaces: webAuth?.user ? authRbac.listUserWorkspaces(webAuth.user.id) : [],
        period: isSaasMode && activeWs ? { workspaceId: activeWs.id, ...subscription(studioDb.coreDb, activeWs.id) } : null,
        allowByok: activeWs ? activeWs.allowPersonalByok : settings.allowByok,
        brandSettings: effectiveBrand,
        brandHash: computeBrandHash(effectiveBrand),
        otpSelfSignupEnabled: isSaasMode,
        otpChannels: authRbac.getPublicOtpCapabilities(),
        installedDevices: studioDb.getInstalledDevices(webAuth?.user?.id || 'local'),
        canViewUsd: !isAuthMode || Boolean(webAuth?.user?.isPlatformSuperadmin),
        oauthConfigured: Boolean(process.env.OAUTH_ISSUER_URL),
      })
      return
    }

    if (requestPathname.startsWith('/api/auth/invite/') && request.method === 'GET') {
      const invToken = decodeURIComponent(requestPathname.slice('/api/auth/invite/'.length))
      const invite = authRbac.inspectWorkspaceInvite(invToken)
      if (!invite) throw Object.assign(new Error('邀请链接已失效、已撤回或已达使用上限。'), { status: 404 })
      sendJson(response, 200, { ok: true, invite })
      return
    }

    if (requestPathname.startsWith('/api/auth/first-login/') && requestPathname !== '/api/auth/first-login/complete' && request.method === 'GET') {
      const rawToken = decodeURIComponent(requestPathname.slice('/api/auth/first-login/'.length))
      const info = authRbac.inspectFirstLoginToken(rawToken)
      if (!info) throw Object.assign(new Error('首次登录激活链接已失效或已被使用。'), { status: 404 })
      sendJson(response, 200, { ok: true, onboarding: info })
      return
    }

    if (requestPathname === '/api/auth/first-login/complete' && request.method === 'POST') {
      const body = await parseJsonBody(request)
      const session = authRbac.completeFirstLoginWithToken(body.token, { newPassword: body.newPassword }, {
        ipHint: clientIpHint,
        userAgent: request.headers['user-agent'] || '',
      })
      studioDb.recordBusinessEvent({ traceId, actorId: session.user.id, actorRole: session.user.role, eventName: 'first_login_completed' })
      sendJson(response, 200, {
        ok: true,
        user: session.user,
        activeWorkspace: session.activeWorkspace,
        workspaces: session.workspaces,
      }, {
        'Set-Cookie': formatSessionCookie(session.rawSessionToken, { secure: isSecureReq }),
      })
      return
    }

    // When operations has a dedicated host, only that protected entry can claim the first account.
    if (isSaasMode && opsAdminHost && request.method === 'POST' &&
        requestPathname.startsWith('/api/auth/') && !authRbac.hasOwnerInitialized() && !(managementHost && requestPathname === '/api/auth/bootstrap-owner')) {
      sendJson(response, 403, { error: '请先在独立运营后台初始化平台管理员。' }); return
    }
    if (requestPathname === '/api/auth/bootstrap-owner' && request.method === 'POST') {
      if (!isAuthMode) throw Object.assign(new Error('仅 Web 团队或 SaaS 模式需要初始化超级管理员账号。'), { status: 400 })
      const body = await parseJsonBody(request)
      const session = authRbac.bootstrapOwner(body, {
        ipHint: clientIpHint,
        userAgent: request.headers['user-agent'] || '',
      })
      studioDb.recordBusinessEvent({ traceId, actorId: session.user.id, actorRole: 'owner', eventName: 'owner_bootstrapped' })
      sendJson(response, 200, { ok: true, user: session.user, activeWorkspace: session.activeWorkspace, workspaces: session.workspaces }, {
        'Set-Cookie': formatSessionCookie(session.rawSessionToken, { secure: isSecureReq }),
      })
      return
    }

    if (requestPathname === '/api/auth/login' && request.method === 'POST') {
      if (!isAuthMode) throw Object.assign(new Error('当前为桌面单机免登模式。'), { status: 400 })
      const body = await parseJsonBody(request)
      const session = authRbac.login(body, {
        ipHint: clientIpHint,
        userAgent: request.headers['user-agent'] || '',
      })
      studioDb.recordBusinessEvent({ traceId, actorId: session.user.id, actorRole: session.user.role, eventName: 'user_login' })
      sendJson(response, 200, {
        ok: true,
        user: session.user,
        requiresPasswordChange: Boolean(session.user.mustChangePassword),
        activeWorkspace: session.activeWorkspace,
        workspaces: session.workspaces,
      }, {
        'Set-Cookie': formatSessionCookie(session.rawSessionToken, { secure: isSecureReq }),
      })
      return
    }

    if (requestPathname === '/api/auth/change-password' && request.method === 'POST') {
      if (!isAuthMode || !webAuth?.user) throw Object.assign(new Error('请先登录后再修改口令。'), { status: 401 })
      const body = await parseJsonBody(request)
      const session = authRbac.changeOwnPassword(webAuth.user.id, body, {
        ipHint: clientIpHint,
        userAgent: request.headers['user-agent'] || '',
        activeWorkspaceId: webAuth.activeWorkspace?.id || '',
      })
      studioDb.recordBusinessEvent({ traceId, actorId: session.user.id, actorRole: session.user.role, eventName: 'password_changed' })
      sendJson(response, 200, { ok: true, user: session.user, activeWorkspace: session.activeWorkspace }, {
        'Set-Cookie': formatSessionCookie(session.rawSessionToken, { secure: isSecureReq }),
      })
      return
    }

    if (requestPathname === '/api/auth/otp/request' && request.method === 'POST') {
      if (!isAuthMode) throw Object.assign(new Error('桌面单机模式无需验证码登录。'), { status: 400 })
      const body = await parseJsonBody(request)
      const brandName = studioDb.getSystemSettings()?.brandSettings?.brandName || 'Image Studio'
      const challenge = await authRbac.requestOtpChallenge({
        contact: body.contact,
        purpose: body.purpose || 'login',
        ipHint: clientIpHint,
        brandName,
      })
      sendJson(response, 200, challenge)
      return
    }

    if (requestPathname === '/api/auth/otp/verify' && request.method === 'POST') {
      if (!isAuthMode) throw Object.assign(new Error('桌面单机模式无需验证码登录。'), { status: 400 })
      const body = await parseJsonBody(request)
      const session = authRbac.verifyOtpAndAuthenticate({
        contact: body.contact,
        code: body.code,
        displayName: body.displayName || '',
        inviteToken: body.inviteToken || '',
        allowSelfSignup: isSaasMode,
      }, {
        ipHint: clientIpHint,
        userAgent: request.headers['user-agent'] || '',
      })
      studioDb.recordBusinessEvent({ traceId, actorId: session.user.id, actorRole: session.user.role, eventName: 'otp_authenticated' })
      sendJson(response, 200, {
        ok: true,
        user: session.user,
        activeWorkspace: session.activeWorkspace,
        workspaces: session.workspaces,
      }, {
        'Set-Cookie': formatSessionCookie(session.rawSessionToken, { secure: isSecureReq }),
      })
      return
    }

    if (requestPathname === '/api/auth/sso/discover' && request.method === 'POST') {
      if (!isAuthMode) throw Object.assign(new Error('桌面单机模式无需 SSO。'), { status: 400 })
      const body = await parseJsonBody(request)
      const discovered = authRbac.discoverSsoConnection(body.identifier)
      const proto = isSecureReq ? 'https' : 'http'
      const callbackUri = `${proto}://${requestHost}/api/auth/sso/${encodeURIComponent(discovered.slug)}/callback`
      const authStart = authRbac.beginOidcAuthorization(discovered.slug, callbackUri)
      sendJson(response, 200, { ok: true, ...discovered, authorizationUrl: authStart.authorizationUrl })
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

    // 7. Central Default-Deny RBAC & Forced-Password-Rotation Gate for Web / SaaS Mode
    if (isAuthMode && isApiRequest) {
      if (!webAuth?.user) {
        sendJson(response, 401, { error: '登录已过期或账号已冻结，请重新登录。', requiresLogin: true })
        return
      }
      authRbac.assertPermission(webAuth, 'read')
      if (isSaasMode && webAuth.activeWorkspace) {
        enforcePeriod(subscription(studioDb.coreDb, webAuth.activeWorkspace.id), request.method, requestPathname)
      }
    }

    // 7.5 Multi-Tenant Workspaces, Invites, Tenant Shared BYOK & Enterprise OIDC SSO (`/api/workspaces*`)
    if (!isSaasMode && (requestPathname === '/api/workspaces' || requestPathname.startsWith('/api/workspaces/'))) {
      throw Object.assign(new Error('此部署不使用云端工作空间。'), { status: 403 })
    }
    if (requestPathname === '/api/workspaces' && request.method === 'GET') {
      const uid = webAuth?.user?.id || ''
      sendJson(response, 200, {
        activeWorkspace: webAuth?.activeWorkspace || null,
        workspaces: uid ? authRbac.listUserWorkspaces(uid) : [],
      })
      return
    }

    if (requestPathname === '/api/workspaces' && request.method === 'POST') {
      if (!isAuthMode) throw Object.assign(new Error('桌面单机模式无需创建多租户空间。'), { status: 400 })
      const body = await parseJsonBody(request)
      const created = authRbac.createWorkspace(webAuth, body)
      studioDb.recordBusinessEvent({ traceId, actorId: webAuth.user.id, eventName: 'workspace_created', entityId: created.id })
      sendJson(response, 200, { ok: true, workspace: created, workspaces: authRbac.listUserWorkspaces(webAuth.user.id) })
      return
    }

    if (requestPathname === '/api/workspaces/switch' && request.method === 'POST') {
      if (!isAuthMode) throw Object.assign(new Error('桌面单机模式无需切换空间。'), { status: 400 })
      const body = await parseJsonBody(request)
      const switched = authRbac.switchActiveWorkspace(webAuth.sessionId, webAuth.user.id, body.workspaceId)
      sendJson(response, 200, { ok: true, activeWorkspace: switched, workspaces: authRbac.listUserWorkspaces(webAuth.user.id) })
      return
    }

    if (requestPathname === '/api/workspaces/current/accept-invite' && request.method === 'POST') {
      if (!isAuthMode) throw Object.assign(new Error('桌面单机模式无需接受邀请。'), { status: 400 })
      const body = await parseJsonBody(request)
      const joined = authRbac.acceptWorkspaceInvite(webAuth.user.id, body.token)
      const switched = authRbac.switchActiveWorkspace(webAuth.sessionId, webAuth.user.id, joined.workspace.id)
      sendJson(response, 200, { ok: true, activeWorkspace: switched, workspaces: authRbac.listUserWorkspaces(webAuth.user.id) })
      return
    }

    // Read-only plans retain their own ledger and admin export, but no new invitations or model changes.
    if (requestPathname.startsWith('/api/workspaces/current/') && requestPathname !== '/api/workspaces/current/accept-invite') {
      const access = product()
      const read = request.method === 'GET'
      if (requestPathname === '/api/workspaces/current/byok') requireFeature(access.sharedByok)
      else requireFeature(read ? access.workspaceAdmin : access.manageMembers)
    }

    if (requestPathname === '/api/workspaces/current/members' && request.method === 'GET') {
      const wsId = webAuth?.activeWorkspace?.id || ''
      if (!wsId) { sendJson(response, 200, { members: [] }); return }
      sendJson(response, 200, { members: authRbac.listWorkspaceMembers(webAuth, wsId) })
      return
    }

    if (requestPathname === '/api/workspaces/current/invites') {
      const wsId = webAuth?.activeWorkspace?.id || ''
      if (request.method === 'GET') {
        if (!wsId) { sendJson(response, 200, { invites: [] }); return }
        sendJson(response, 200, { invites: authRbac.listWorkspaceInvites(webAuth, wsId) })
        return
      }
      if (request.method === 'POST') {
        const body = await parseJsonBody(request)
        const inv = authRbac.createWorkspaceInvite(webAuth, { ...body, workspaceId: wsId })
        const proto = isSecureReq ? 'https' : 'http'
        sendJson(response, 200, {
          ok: true,
          invite: inv,
          inviteUrl: `${proto}://${requestHost}/invite/${inv.token}`,
        })
        return
      }
    }

    if (requestPathname === '/api/workspaces/current/invites/revoke' && request.method === 'POST') {
      const body = await parseJsonBody(request)
      sendJson(response, 200, authRbac.revokeWorkspaceInvite(webAuth, body.token))
      return
    }

    if (requestPathname === '/api/workspaces/current/byok') {
      const wsId = webAuth?.activeWorkspace?.id || ''
      const isWsAdmin = ['owner', 'admin'].includes(webAuth?.effectiveRole)
      if (request.method === 'GET') {
        sendJson(response, 200, { tenantByok: authRbac.getTenantByokSummary(wsId, isWsAdmin) }); return
      }
      if (request.method === 'POST') {
        const body = await parseJsonBody(request)
        sendJson(response, 200, { ok: true, tenantByok: authRbac.saveTenantByok(webAuth, wsId, body) }); return
      }
      if (request.method === 'DELETE') {
        sendJson(response, 200, authRbac.clearTenantByok(webAuth, wsId)); return
      }
    }

    if (requestPathname === '/api/workspaces/current/sso') {
      requireFeature(product().sso)
      const wsId = webAuth?.activeWorkspace?.id || ''
      if (request.method === 'GET') {
        authRbac.assertPermission(webAuth, 'users:manage')
        sendJson(response, 200, { sso: authRbac.getWorkspaceSsoSummary(wsId) }); return
      }
      if (request.method === 'POST') {
        const body = await parseJsonBody(request)
        sendJson(response, 200, { ok: true, sso: authRbac.saveWorkspaceSsoConnection(webAuth, wsId, body) }); return
      }
    }

    if (requestPathname === '/api/workspaces/current/ledger.csv' && request.method === 'GET') {
      authRbac.assertPermission(webAuth, 'users:manage')
      const wsId = webAuth?.activeWorkspace?.id || ''
      if (!wsId) throw Object.assign(new Error('当前未选中工作空间。'), { status: 400 })
      const hours = Number(parsedUrl.searchParams.get('hours') || 720)
      const csvText = studioDb.exportUsageLedgerCsv({ windowHours: hours, workspaceId: wsId })
      const buf = Buffer.from(csvText, 'utf8')
      const dateStamp = new Date().toISOString().slice(0, 10)
      response.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Length': buf.byteLength,
        'Content-Disposition': `attachment; filename="workspace-ledger-${dateStamp}.csv"`,
        'Cache-Control': 'no-store',
      })
      response.end(buf)
      return
    }

    // 8. System Version, OTA Pulse, Brand Sync, Providers & Custom Models
    if (request.method === 'GET' && requestPathname === '/api/system/pulse') {
      const vPayload = await readSystemVersionPayload({ includeSourceBuild: false })
      sendJson(response, 200, {
        ok: true,
        product: product(),
        appBuildId: vPayload.appBuildId,
        period: isSaasMode && webAuth?.activeWorkspace ? { workspaceId: webAuth.activeWorkspace.id, ...subscription(studioDb.coreDb, webAuth.activeWorkspace.id) } : null,
        version: vPayload.version,
        channel: vPayload.channel,
        brandHash: isSaasMode && webAuth.activeWorkspace?.whiteLabelEnabled && webAuth.activeWorkspace.brandSettings
          ? computeBrandHash(webAuth.activeWorkspace.brandSettings) : vPayload.brandHash,
        ratesRevision: vPayload.ratesRevision,
        configRevision: vPayload.configRevision,
        canViewUsd: !isAuthMode || Boolean(webAuth?.user?.isPlatformSuperadmin),
      })
      return
    }

    if (request.method === 'GET' && requestPathname === '/api/system/version') {
      const canSeeSourceBuild = product().platform
      sendJson(response, 200, await readSystemVersionPayload({ includeSourceBuild: canSeeSourceBuild }))
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/brand') {
      const body = await parseJsonBody(request)
      requireFeature(product().brand, '需要企业版和对应的管理员权限。')
      if (isSaasMode) {
        if (body.workspaceId !== webAuth.activeWorkspace.id) {
          throw Object.assign(new Error('空间已改变，请重新打开品牌设置。'), { status: 409 })
        }
        studioDb.coreDb.prepare('UPDATE workspaces SET brand_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(body.brandSettings || null), new Date().toISOString(), webAuth.activeWorkspace.id)
        sendJson(response, 200, {
          ok: true,
          brandSettings: body.brandSettings || null,
          brandHash: computeBrandHash(body.brandSettings),
        })
        return
      }
      if (isAuthMode) authRbac.assertPermission(webAuth, 'admin:console', { requirePlatformSuperadmin: isSaasMode })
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
      if (isAuthMode) authRbac.assertPermission(webAuth, 'keys:manage', { requirePlatformSuperadmin: isSaasMode })
      const body = await parseJsonBody(request)
      const normalized = normalizeCustomModelDefinition(body)
      const customModels = studioDb.saveCustomModel(normalized, webAuth?.user?.id || 'local')
      sendJson(response, 200, { ok: true, model: normalized, customModels, models: listModels({ customModels }) })
      return
    }

    if (requestPathname === '/api/models/custom' && request.method === 'DELETE') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'keys:manage', { requirePlatformSuperadmin: isSaasMode })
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
        if (isSaasMode && webAuth?.activeWorkspace && !webAuth.activeWorkspace.allowPersonalByok) {
          throw Object.assign(new Error('当前空间已停用个人保存 BYOK 密钥。'), { status: 403 })
        }
        const body = await parseJsonBody(request)
        const saved = authRbac.saveUserByok(uid, body)
        sendJson(response, 200, { ok: true, userByok: saved }); return
      }
      if (request.method === 'DELETE') {
        sendJson(response, 200, authRbac.clearUserByok(uid)); return
      }
    }

    // 9.5 Self-Serve Plan & Credit Code Redemption (`/api/billing/redeem`) + Customer 3-Bucket Ledger (`/api/billing/ledger`)
    if (requestPathname === '/api/billing/ledger' && request.method === 'GET') {
      if (isAuthMode && !webAuth?.user) throw Object.assign(new Error('请先登录查看算力账单。'), { status: 401 })
      const wsId = parsedUrl.searchParams.get('workspaceId') || webAuth?.activeWorkspace?.id || ''
      if (!isSaasMode || !wsId || wsId !== webAuth?.activeWorkspace?.id) {
        throw Object.assign(new Error('无权查看其他空间的算力明细。'), { status: 403 })
      }
      const isWsAdmin = product().workspaceAdmin
      const limit = Number(parsedUrl.searchParams.get('limit') || 40)
      sendJson(response, 200, { subscription: subscription(studioDb.coreDb, wsId), ...studioDb.getCustomerBillingLedger({
        workspaceId: wsId,
        userId: webAuth?.user?.id || 'local',
        isWorkspaceAdmin: isWsAdmin,
        limit,
      }) })
      return
    }

    if (requestPathname === '/api/billing/redeem' && request.method === 'POST') {
      if (!isAuthMode || !webAuth?.user) throw Object.assign(new Error('请先登录后再兑换激活码。'), { status: 401 })
      const body = await parseJsonBody(request)
      const wsId = body.workspaceId || webAuth.activeWorkspace?.id || ''
      requireFeature(product().workspaceAdmin && wsId === webAuth.activeWorkspace.id)
      const result = studioDb.redeemActivationCode({
        code: body.code,
        workspaceId: wsId,
        userId: webAuth.user.id,
      })
      studioDb.recordBusinessEvent({ traceId, actorId: webAuth.user.id, eventName: 'code_redeemed', entityId: wsId })
      sendJson(response, 200, result)
      return
    }

    // 9.6 Cross-Device Cloud Recipe / Template Sync (`/api/user/templates`) + Installed Device Anti-Duplication (`/api/user/installed-device`)
    if (requestPathname === '/api/user/installed-device' && request.method === 'POST') {
      const body = await parseJsonBody(request)
      const uid = webAuth?.user?.id || 'local'
      const installedDevices = studioDb.recordInstalledDevice(uid, body.os || '')
      sendJson(response, 200, { ok: true, installedDevices })
      return
    }

    if (requestPathname === '/api/user/templates') {
      const uid = webAuth?.user?.id || 'local'
      const wsId = isSaasMode ? (webAuth?.activeWorkspace?.id || '') : ''
      const isTeamPlan = ['team', 'enterprise'].includes(webAuth?.activeWorkspace?.planTier || '')
      const isWsAdmin = ['owner', 'admin'].includes(webAuth?.effectiveRole)
      if (request.method === 'GET') {
        sendJson(response, 200, { templates: studioDb.listUserTemplates({ workspaceId: wsId, userId: uid }) })
        return
      }
      if (request.method === 'POST') {
        if (isAuthMode) authRbac.assertPermission(webAuth, 'project:write')
        const body = await parseJsonBody(request)
        const templates = studioDb.saveUserTemplate({
          workspaceId: wsId,
          userId: uid,
          input: body,
          canShareWorkspace: isTeamPlan || isWsAdmin || !isSaasMode,
        })
        sendJson(response, 200, { ok: true, templates })
        return
      }
      if (request.method === 'DELETE') {
        if (isAuthMode) authRbac.assertPermission(webAuth, 'project:write')
        const body = await parseJsonBody(request)
        const templates = studioDb.deleteUserTemplate({
          workspaceId: wsId,
          userId: uid,
          templateId: body.id,
          isWorkspaceAdmin: isWsAdmin,
        })
        sendJson(response, 200, { ok: true, templates })
        return
      }
    }

    // Shared output presets contain only bounded public fields; only platform ops may publish.
    const commerceRules = () => JSON.parse(studioDb.getMeta('commerce_rules','null')) || defaultRules()
    if (isSaasMode && requestPathname === '/api/commerce/rules' && request.method === 'GET') {
      requireFeature(Boolean(webAuth?.user))
      sendJson(response,200,commerceRules()); return
    }

    // Opt-in preview: independent provider billing, never charge the image wallet or reuse an image key.
    const visionConfigRoute = requestPathname === '/api/commerce/director/settings'
    if ((visionConfigRoute || requestPathname === '/api/commerce/director') && ['GET','POST'].includes(request.method)) {
      const allowed = !offline && (isAuthMode ? webAuth?.user?.isPlatformSuperadmin === true : host === '127.0.0.1')
      if (!visionConfigRoute && request.method === 'GET' && !allowed) {
        sendJson(response, 200, { available: false, restricted: true }); return
      }
      requireFeature(allowed, '视觉策划预览仅开放给本机在线模式或平台管理员。')
      if (isAuthMode) {
        authRbac.assertPermission(webAuth, 'project:write')
        authRbac.assertPermission(webAuth, 'image:generate')
      }
      const vision = visionSettings(studioDb, vaultOptions)
      if (visionConfigRoute) {
        assertServerConfigEditable(webAuth)
        if (request.method === 'GET') { sendJson(response, 200, vision.summary()); return }
        let input
        try { input = JSON.parse(await readBody(request, 48 * 1024)) }
        catch { throw Object.assign(Error('视觉设置格式无效'), {status:400}) }
        if (input?.action === 'test') {
          const draft = vision.draft(input)
          const mode = input.review ? 'review' : 'plan'
          await adviseCommerce({ mode, description:'连接测试：描述示例几何图案，按要求返回 JSON，不使用商品资料。', images: input.images }, vision.runtime(mode, draft))
          sendJson(response, 200, { ok: true }); return
        }
        sendJson(response, 200, vision.save(input)); return
      }
      if (request.method === 'GET') {
        const { available, model, reviewModel } = vision.summary()
        sendJson(response, 200, { available, model, reviewModel }); return
      }
      const raw = await readBody(request, 6 * 1024 * 1024)
      let input
      try { input = JSON.parse(raw) } catch { throw Object.assign(Error('视觉任务格式无效'), {status:400}) }
      sendJson(response, 200, await adviseCommerce(input, vision.runtime(input?.mode)))
      return
    }

    const catalogCheck = requestPathname === '/api/commerce/catalog/check' && request.method === 'POST'
    if (isSaasMode && (catalogCheck || requestPathname === '/api/commerce/catalog') && ['GET','POST'].includes(request.method)) {
      const ws = webAuth.activeWorkspace
      requireFeature(Boolean(ws?.id && ws.status === 'active'))
      const manager = product().manageMembers
      if (request.method === 'GET') {
        if (parsedUrl.searchParams.get('workspaceId') !== ws.id) throw Object.assign(Error('请重新打开当前空间'),{status:409})
        sendJson(response,200,catalogRead(studioDb.coreDb,ws.id,Object.fromEntries(parsedUrl.searchParams),manager))
        return
      }
      if (!catalogCheck) {
        authRbac.assertPermission(webAuth,'project:write')
        requireFeature(product().batch)
      }
      const raw = await readBody(request,catalogCheck ? 32*1024 : 4*1024*1024)
      let input
      try { input=JSON.parse(raw) } catch { throw Object.assign(Error('商品资料格式无效'),{status:400}) }
      if (catalogCheck && input?.action !== 'check') throw Object.assign(Error('仅支持商品核对'),{status:400})
      const ctx={workspaceId:ws.id,userId:webAuth.user.id,manager:!catalogCheck && manager}
      sendJson(response,200,catalogCommand(studioDb.coreDb,ctx,input))
      return
    }

    if (isSaasMode && requestPathname === '/api/commerce/batches' && request.method === 'POST') {
      authRbac.assertPermission(webAuth, 'project:write')
      authRbac.assertPermission(webAuth, 'image:generate')
      requireFeature(currentProduct(webAuth).batch)
      const input = await parseJsonBody(request)
      const generation = resolveEffectiveGenerationContext(await getRuntimeConfig(), { commerceBatch:true }, webAuth, request)
      const result = dispatchCommerceBatch(input, generation, {
        studioDb, authRbac, currentProduct, prepareComparison, executeTrackedGeneration, acquireJobSlot, releaseJobSlot, blobStore,
        checkContent: (prompt, workflow) => enforceContentSafetyWithTrace({ prompts:[prompt], workflow, webAuth, request, traceId }),
      })
      if (!result.deduped) studioDb.recordBusinessEvent({traceId,actorId:generation.userId,actorRole:webAuth.effectiveRole,
        eventName:'commerce_batch',entityId:input.projectId,meta:{count:result.jobs.length}})
      sendJson(response,202,result); return
    }

    if (isAuthMode && requestPathname==='/api/project-files' && ['POST','GET'].includes(request.method)) {
      const kind=parsedUrl.searchParams.get('kind'), pid=parsedUrl.searchParams.get('project')
      const writing=request.method==='POST'
      if(writing) authRbac.assertPermission(webAuth,'project:write')
      const wsId=isSaasMode?webAuth.activeWorkspace?.id:''
      if(isSaasMode&&!wsId)throw Object.assign(Error('请选择工作空间'),{status:403})
      const load=()=>{
        const project=authRbac.loadWebProject(webAuth.user.id,pid,wsId)
        assertProjectFileAccess(project,isSaasMode?webAuth.activeWorkspace.memberRole:webAuth.user.role,kind,writing)
        return project
      }
      const project=load()
      if(writing){
        const bytes=await collectFile(request,kind)
        sendJson(response,200,storeFile(studioDb.coreDb,load(),kind,bytes));return
      }
      const bytes=loadFile(studioDb.coreDb,project,kind,parsedUrl.searchParams.get('hash'))
      response.writeHead(200,{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Type':'application/octet-stream','Content-Disposition':'attachment','Content-Length':bytes.length})
      response.end(bytes);return
    }

    // 10. Tenant-Isolated & Blob-Externalized Web Projects (`/api/web-projects*`)
    if (requestPathname.startsWith('/api/web-projects')) {
      const uid = webAuth?.user?.id || 'local'
      const wsId = isSaasMode ? (webAuth?.activeWorkspace?.id || '') : ''
      if (isSaasMode && !wsId) throw Object.assign(Error('请选择工作空间'), {status:403})
      const blobNs = wsId || uid || 'local'
      const role = isSaasMode ? webAuth?.activeWorkspace?.memberRole : webAuth?.user?.role
      const access = {role, actor:webAuth?.user?.username, audit:(entityId,meta)=>studioDb.recordBusinessEvent({traceId,actorId:uid,actorRole:role,
        eventName:`commerce_${meta.type}`,entityId,meta})}
      if (request.method === 'GET' && requestPathname === '/api/web-projects') {
        const includeBytes = parsedUrl.searchParams.get('includeBytes') === '1'
        sendJson(response, 200, { projects: authRbac.listWebProjects(uid, includeBytes, wsId) }); return
      }
      if (request.method === 'POST' && requestPathname === '/api/web-projects/search') {
        const {projectId, query} = await parseJsonBody(request)
        if (typeof query !== 'string' || query.length > 160 || !query.trim()) throw Object.assign(Error('请输入有效的检索词'), {status:400})
        const loaded = authRbac.loadWebProject(uid, projectId, wsId)
        if (loaded.deletedAt) throw Object.assign(Error('项目已删除'), {status:404})
        sendJson(response,200,{hits:projectHits(loaded.workspace,query.trim())}); return
      }
      if (request.method === 'GET' && requestPathname.startsWith('/api/web-projects/')) {
        const projectId = decodeURIComponent(requestPathname.slice('/api/web-projects/'.length))
        const loaded = authRbac.loadWebProject(uid, projectId, wsId)
        const blobPointers = []
        loaded.workspace = await blobStore.hydrateWorkspaceBlobs(loaded.workspace, blobPointers)
        sendJson(response, 200, { ...loaded, blobPointers })
        return
      }
      if (request.method === 'POST' && requestPathname === '/api/web-projects') {
        if (isAuthMode) authRbac.assertPermission(webAuth, 'project:write')
        const body = await parseJsonBody(request)
        const sanitized = sanitizeWorkspace(body.workspace || { schemaVersion: 1 })
        const blobPointers = []
        const externalized = await blobStore.externalizeWorkspaceBlobs(sanitized, blobNs, blobPointers)
        const savedMeta = authRbac.saveWebProject(uid, { ...body, workspace: externalized }, (x) => x, wsId, access)
        sendJson(response, 200, { ...savedMeta, blobPointers })
        return
      }
      if (request.method === 'POST' && requestPathname === '/api/web-projects/mutate') {
        if (isAuthMode) authRbac.assertPermission(webAuth, 'project:write')
        const body = await parseJsonBody(request)
        sendJson(response, 200, authRbac.mutateWebProject(uid, body, wsId, access)); return
      }
    }

    if ((localModels.current || offline) && request.method === 'POST' &&
      (requestPathname.startsWith('/api/config') || ['/api/layers/plan', '/api/audio/transcribe', '/api/images/compare'].includes(requestPathname))) {
      throw Object.assign(new Error('自有推理模式已停用外部连接，请先在服务管理中心切换来源。'), { status: 409 })
    }
    // 11. Connection Config & Real Anti-Fake-200 Connection Probe
    if (request.method === 'GET' && requestPathname === '/api/config') {
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig, {}, webAuth))
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/config/test') {
      if (isAuthMode && !bodyHasByokProbePermission(webAuth)) {
        authRbac.assertPermission(webAuth, 'image:generate')
      }
      const body = await parseJsonBody(request)
      const runtimeConfig = await getRuntimeConfig()
      const draft = normalizeEditableConfig(body, runtimeConfig.customModels)
      const existingProfile = runtimeConfig.storedProfilesRaw.find((p) => p.id === draft.profileId)
      const source = existingProfile || (draft.profileId === 'env-default' ? runtimeConfig : null)
      const effectiveKey = draft.apiKey || ((!isAuthMode || webAuth?.user?.isPlatformSuperadmin) && sameEndpoint(source, draft) ? source.apiKey : '')
      assertSafeEndpointUrl(draft.baseUrl)
      if (!effectiveKey) throw Object.assign(new Error('测试新端点需要填写 API Key。'), { status: 400 })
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
        apiKey: incoming.apiKey || (sameEndpoint(currentProfile, incoming) ? currentProfile.apiKey : ''),
        model: incoming.model,
        capabilityModel: incoming.capabilityModel,
        apiVersion: incoming.apiVersion,
        authHeader: incoming.authHeader,
        extraParams: incoming.extraParams,
        updatedAt: new Date().toISOString(),
      })

      assertSafeEndpointUrl(nextProfile.baseUrl)
      if (body.addDeployment && (!shouldCreateNew || !sameEndpoint(currentProfile, incoming))) {
        throw Object.assign(new Error('同端点添加模型不能更换 Endpoint 或协议。'), { status: 409 })
      }
      if (body.addDeployment && stored.profiles.some(p => sameEndpoint(p, incoming) && p.model === incoming.model)) {
        throw Object.assign(new Error('该端点已保存此模型，请在列表中直接选择。'), { status: 409 })
      }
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
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }, webAuth))
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/config/select') {
      assertServerConfigEditable(webAuth)
      const body = await parseJsonBody(request)
      const stored = (await readStoredConfig()) || normalizeStoredConfigShape({})
      const profileId = String(body.profileId || '').trim()
      const exists = stored.profiles.find((profile) => profile.id === profileId)
      if (!exists) throw Object.assign(new Error('未找到对应的连接环境'), { status: 404 })
      if (!exists.apiKey || !exists.baseUrl) throw Object.assign(new Error('请先在连接设置中补全此模型的配置。'), { status: 409 })

      await saveStoredConfig({ version: 2, activeProfileId: profileId, profiles: stored.profiles })
      const runtimeConfig = await getRuntimeConfig()
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }, webAuth))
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
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }, webAuth))
      return
    }

    if (request.method === 'GET' && requestPathname === '/api/config/export') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'keys:manage', { requirePlatformSuperadmin: isSaasMode })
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
      sendJson(response, 200, formatConfigPayload(runtimeConfig, { ok: true }, webAuth))
      return
    }

    // 12. FinOps Pre-Flight Estimate, Customizable Model Rate Card & Today Summary
    if (request.method === 'GET' && requestPathname === '/api/finops/today') {
      const uid = isAuthMode ? webAuth?.user?.id : null
      const wsId = isSaasMode ? (webAuth?.activeWorkspace?.id || '') : ''
      const summary = studioDb.getTodaySummary(uid, wsId)
      const { settings, rateOverrides, creditRateOverrides, retailRates, defaultRetailMicros } = computePricingMatrix()
      const config = formatConfigPayload(await getRuntimeConfig(), {}, webAuth)
      const byok = (config.allowSessionByok && config.userByok?.configured) ||
        (webAuth?.activeWorkspace?.allowTenantByok && config.tenantByok?.configured)
      const canViewUsd = !isAuthMode || Boolean(webAuth?.user?.isPlatformSuperadmin)
      sendJson(response, 200, {
        ...summary,
        canViewUsd,
        localModelId: config.localModelId,
        billingSource: localModels.current ? 'byom' : !isAuthMode ? 'local' : byok ? 'byok' : 'platform',
        model: config.model,
        capabilityModel: config.capabilityModel,
        defaultRetailMicros,
        ratesRevision: settings.ratesRevision || 1,
        configRevision: settings.configRevision || 1,
        rateOverrides: canViewUsd ? rateOverrides : retailRates,
        creditRateOverrides: canViewUsd ? creditRateOverrides : {},
        retailRates,
      })
      return
    }

    if (requestPathname === '/api/finops/rates') {
      if (request.method === 'GET') {
        const {
          settings,
          defaultRates,
          rateOverrides,
          creditRateOverrides,
          wholesaleEffective,
          retailRates,
          defaultRetailMicros,
          retailMultiplier,
        } = computePricingMatrix()
        const isSuperAdmin = !isAuthMode || Boolean(webAuth?.user?.isPlatformSuperadmin)

        // Strict Role Protection: ONLY Platform Founder (`isPlatformSuperadmin`) sees wholesale USD base rates; all other roles strictly see retail Credits (`retailRates`)!
        if (!isSuperAdmin) {
          sendJson(response, 200, {
            canViewUsd: false,
            ratesRevision: settings.ratesRevision || 1,
            defaultRates: retailRates,
            rateOverrides: {},
            creditRateOverrides,
            retailRates,
            defaultRetailMicros,
            effectiveRates: retailRates,
            retailMultiplier: 1.0,
            wholesaleRedacted: true,
            canEdit: false,
          })
          return
        }

        sendJson(response, 200, {
          canViewUsd: true,
          ratesRevision: settings.ratesRevision || 1,
          wholesaleRedacted: false,
          defaultRates,
          rateOverrides,
          creditRateOverrides,
          retailRates,
          defaultRetailMicros,
          effectiveRates: wholesaleEffective,
          retailMultiplier,
          canEdit: product().platform,
        })
        return
      }
      if (request.method === 'POST') {
        requireFeature(product().platform)
        authRbac.assertPermission(webAuth, 'users:manage', { requirePlatformSuperadmin: true })
        const body = await parseJsonBody(request)
        const patch = {}
        if (body.rateOverrides !== undefined) patch.rateOverrides = body.rateOverrides || {}
        if (body.creditRateOverrides !== undefined) patch.creditRateOverrides = body.creditRateOverrides || {}
        studioDb.updateSystemSettings(patch)
        const matrix = computePricingMatrix()
        sendJson(response, 200, {
          ok: true,
          canViewUsd: !isAuthMode || Boolean(webAuth?.user?.isPlatformSuperadmin),
          ratesRevision: matrix.settings.ratesRevision || 1,
          defaultRates: matrix.defaultRates,
          rateOverrides: matrix.rateOverrides,
          creditRateOverrides: matrix.creditRateOverrides,
          retailRates: matrix.retailRates,
          effectiveRates: matrix.wholesaleEffective,
          retailMultiplier: matrix.retailMultiplier,
        })
        return
      }
    }

    if (request.method === 'POST' && requestPathname === '/api/finops/estimate') {
      const body = await parseJsonBody(request)
      const uid = isAuthMode ? webAuth?.user?.id : null
      const wsId = isSaasMode ? (webAuth?.activeWorkspace?.id || '') : ''
      const today = studioDb.getTodaySummary(uid, wsId)
      const canViewUsd = !isAuthMode || Boolean(webAuth?.user?.isPlatformSuperadmin)
      const { wholesaleEffective, retailRates, ratesRevision, defaultRetailMicros } = computePricingMatrix()
      const useRetailCredits = !canViewUsd || body.billingMode === 'credits'
      const estimate = estimateTaskCost({
        requests: Array.isArray(body.requests) ? body.requests.map(({ model, capabilityModel, size, quality, n, count }) => ({
          model, capabilityModel, size, quality, n, count, customPricingMicros: useRetailCredits ? defaultRetailMicros : null,
        })) : [],
        rateOverrides: useRetailCredits ? retailRates : wholesaleEffective,
        singlePeakWarnMicros: today.singlePeakWarnMicros,
        dailySpentMicros: today.todayMicros + today.reservedMicros,
        dailyBudgetMicros: today.dailyBudgetMicros,
        monthlySpentMicros: today.monthMicros + today.monthReservedMicros,
        monthlyBudgetMicros: today.monthlyBudgetMicros,
      })
      sendJson(response, 200, { ...estimate, canViewUsd, ratesRevision })
      return
    }

    // 12.5 Hybrid Cloud Voice Transcription (`gpt-4o-transcribe`) + Layered Poster Plan + Async Idempotent Jobs
    if (request.method === 'POST' && requestPathname === '/api/audio/transcribe') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'image:generate')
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
        studioDb.recordRequestTrace({
          traceId,
          workspaceId: webAuth?.activeWorkspace?.id || '',
          workspaceName: webAuth?.activeWorkspace?.name || '',
          userId: webAuth?.user?.id || 'local',
          username: webAuth?.user?.displayName || webAuth?.user?.username || 'local',
          workflow: 'voice',
          provider: runtimeConfig.provider || 'azure-openai',
          model: process.env.AZURE_OPENAI_TRANSCRIBE_MODEL || 'gpt-4o-transcribe',
          statusCode: upstreamRes.status,
          statusCategory: upstreamRes.status === 429 ? 'rate_limit_429' : 'upstream_error',
          errorCode: `HTTP_${upstreamRes.status}`,
          errorMessage: data?.error?.message || '语音转写回退本机',
          latencyMs: Date.now() - reqStartedAt,
          clientDevice: detectClientDevice(request.headers['user-agent']),
        })
        sendJson(response, 200, { ok: false, fallback: 'local', reason: data?.error?.message || `HTTP ${upstreamRes.status}` })
        return
      }
      const text = String(data?.text || '').trim()
      studioDb.recordOpsReach({ channel: 'voice_draft', actionName: 'cloud_transcribe', actorId: webAuth?.user?.id || 'local', savedSecondsEst: 25 })
      studioDb.recordRequestTrace({
        traceId,
        workspaceId: webAuth?.activeWorkspace?.id || '',
        workspaceName: webAuth?.activeWorkspace?.name || '',
        userId: webAuth?.user?.id || 'local',
        username: webAuth?.user?.displayName || webAuth?.user?.username || 'local',
        workflow: 'voice',
        provider: runtimeConfig.provider || 'azure-openai',
        model: process.env.AZURE_OPENAI_TRANSCRIBE_MODEL || 'gpt-4o-transcribe',
        promptExcerpt: text,
        statusCode: 200,
        statusCategory: 'ok',
        latencyMs: Date.now() - reqStartedAt,
        clientDevice: detectClientDevice(request.headers['user-agent']),
      })
      sendJson(response, 200, { ok: true, text, source: 'gpt-4o-transcribe' })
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
        contrastPalette: body.contrastPalette || null,
      })
      studioDb.recordBusinessEvent({ traceId, actorId: webAuth?.user?.id || 'local', eventName: 'layered_plan_compiled' })
      sendJson(response, 200, { ok: true, ...spec })
      return
    }

    if (request.method === 'GET' && requestPathname === '/api/jobs') {
      const jobs = studioDb.listPersistentJobs({
        userId: webAuth?.user?.id || 'local', workspaceId: isSaasMode ? webAuth?.activeWorkspace?.id || '' : '',
        projectId: parsedUrl.searchParams.get('projectId') || '', key: parsedUrl.searchParams.get('key') || '',
        offset: parsedUrl.searchParams.get('offset'), status: parsedUrl.searchParams.get('status'), includeNext: true,
      })
      sendJson(response, 200, { jobs: jobs.slice(0, 30), more: jobs.length > 30 })
      return
    }
    const stopJob = requestPathname.match(/^\/api\/jobs\/([^/]+)\/stop$/)
    if (request.method === 'POST' && stopJob) {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'image:generate')
      const status = cancelGeneration(decodeURIComponent(stopJob[1]), webAuth?.user?.id || 'local',
        isSaasMode ? webAuth?.activeWorkspace?.id || '' : '')
      if (status.stopped && status.previousStatus === 'queued') {
        const index = pendingJobWaiters.findIndex(waiter => waiter.jobId === decodeURIComponent(stopJob[1]))
        if (index !== -1) pendingJobWaiters.splice(index, 1)[0].resolve(false)
      }
      sendJson(response, 200, status)
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/jobs') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'image:generate')
      const body = await parseJsonBody(request)
      enforceContentSafetyWithTrace({ prompts: [body.prompt], workflow: body.kind || 'generate', webAuth, request, traceId })
      const mode = body.kind === 'edit' ? 'edit' : 'generate'
      const runtimeConfig = await getRuntimeConfig()
      const genCtx = resolveEffectiveGenerationContext(runtimeConfig, body, webAuth, request)
      const validationError = validateImageOptions(genCtx.effectiveConfig.capabilityModel || genCtx.effectiveConfig.model, body, runtimeConfig.customModels)
      if (validationError) throw Object.assign(new Error(validationError), { status: 400 })

      const idem = String(body.idempotencyKey || '').trim() || generateSortableId('idem')
      const tier = webAuth?.activeWorkspace?.planTier || 'pro'
      const priority = tier === 'enterprise' || tier === 'team' ? 30 : tier === 'pro' ? 20 : 10
      const { job: jobRecord, created } = studioDb.createOrReusePersistentJob({
        userId: genCtx.userId,
        workspaceId: genCtx.workspaceId || '',
        idempotencyKey: idem,
        projectId: body.projectId,
        mode,
        priority,
      })

      if (!created) {
        jobRecord.result = await blobStore.loadReceipt(jobRecord.result)
        sendJson(response, jobRecord.status === 'running' || jobRecord.status === 'queued' ? 202 : 200, { ...jobRecord, deduped: true })
        return
      }

      const { catalogProduct, ...jobBody } = body
      const context = { ...genCtx, mode, jobId: jobRecord.jobId, payload: { ...jobBody, idempotencyKey: idem }, traceId }
      let plan
      try {
        // Freeze the accepted price before entering the queue, never after the wait.
        if (catalogProduct) assertProductCurrent(studioDb.coreDb, genCtx.workspaceId, catalogProduct)
        plan = prepareGeneration(context)
      } catch (error) {
        studioDb.updatePersistentJob(jobRecord.jobId, {
          status: 'failed', stage: '未提交', error: error.message, errorCode: error.code,
        })
        throw error
      }
      ;(async () => {
        if (!await acquireJobSlot(jobRecord.jobId, priority)) return
        try {
          await executeTrackedGeneration(context, plan)
        } catch {
          // The service persists the failure. Never overwrite a committed receipt.
        } finally {
          releaseJobSlot()
        }
      })()

      sendJson(response, 202, {
        jobId: jobRecord.jobId,
        projectId: jobRecord.projectId,
        mode: jobRecord.mode,
        createdAt: jobRecord.createdAt,
        idempotencyKey: jobRecord.idempotencyKey,
        status: jobRecord.status,
        stage: jobRecord.stage,
      })
      return
    }

    if (request.method === 'GET' && requestPathname.startsWith('/api/jobs/')) {
      const jobId = decodeURIComponent(requestPathname.slice('/api/jobs/'.length))
      const userId = webAuth?.user?.id || 'local'
      const jobRecord = studioDb.getPersistentJob(jobId, userId)
      if (!jobRecord || (isSaasMode && jobRecord.workspaceId !== (webAuth?.activeWorkspace?.id || ''))) {
        sendJson(response, 404, { error: '未找到对应异步任务。' })
        return
      }
      sendJson(response, 200, {
        jobId: jobRecord.jobId,
        projectId: jobRecord.projectId,
        mode: jobRecord.mode,
        createdAt: jobRecord.createdAt,
        idempotencyKey: jobRecord.idempotencyKey,
        status: jobRecord.status,
        stage: jobRecord.stage,
        result: await blobStore.loadReceipt(jobRecord.result),
        error: jobRecord.error,
        errorCode: jobRecord.errorCode,
      })
      return
    }

    // 13. Image Generation, Edit & Multi-Model Parallel Compare Arena
    if (request.method === 'POST' && requestPathname === '/api/images/generate') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'image:generate')
      const body = await parseJsonBody(request)
      enforceContentSafetyWithTrace({ prompts: [body.prompt], workflow: 'generate', webAuth, request, traceId })
      const runtimeConfig = await getRuntimeConfig()
      const genCtx = resolveEffectiveGenerationContext(runtimeConfig, body, webAuth, request)
      const validationError = validateImageOptions(genCtx.effectiveConfig.capabilityModel || genCtx.effectiveConfig.model, body, runtimeConfig.customModels)
      if (validationError) throw Object.assign(new Error(validationError), { status: 400 })

      const outcome = await executeTrackedGeneration({
        mode: 'generate',
        ...genCtx,
        payload: body,
        traceId,
      })
      sendJson(response, 200, outcome)
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/images/edit') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'image:generate')
      const body = await parseJsonBody(request)
      enforceContentSafetyWithTrace({ prompts: [body.prompt], workflow: 'edit', webAuth, request, traceId })
      const runtimeConfig = await getRuntimeConfig()
      const genCtx = resolveEffectiveGenerationContext(runtimeConfig, body, webAuth, request)
      const validationError = validateImageOptions(genCtx.effectiveConfig.capabilityModel || genCtx.effectiveConfig.model, body, runtimeConfig.customModels)
      if (validationError) throw Object.assign(new Error(validationError), { status: 400 })

      const outcome = await executeTrackedGeneration({
        mode: 'edit',
        ...genCtx,
        payload: body,
        traceId,
      })
      sendJson(response, 200, outcome)
      return
    }

    if (request.method === 'POST' && requestPathname === '/api/images/compare') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'image:generate')
      const body = await parseJsonBody(request)
      enforceContentSafetyWithTrace({ prompts: [body.prompt], workflow: 'compare', webAuth, request, traceId })
      const runtimeConfig = await getRuntimeConfig()
      const genCtx = resolveEffectiveGenerationContext(runtimeConfig, body, webAuth, request)
      const allCandidates = runtimeConfig.storedProfilesRaw.length
        ? runtimeConfig.storedProfilesRaw
        : [getEnvProfile()]
      const fallbackGateway = {
        id: 'effective',
        name: genCtx.effectiveConfig.activeProfileName || '当前网关',
        provider: genCtx.effectiveConfig.provider,
        baseUrl: genCtx.effectiveConfig.baseUrl,
        apiKey: genCtx.effectiveConfig.apiKey,
        model: genCtx.effectiveConfig.model,
        capabilityModel: genCtx.effectiveConfig.capabilityModel,
        apiVersion: genCtx.effectiveConfig.apiVersion,
        authHeader: genCtx.effectiveConfig.authHeader,
        extraParams: genCtx.effectiveConfig.extraParams,
      }
      const activeGateway = genCtx.keyTrack !== 'platform_pool' && genCtx.keyTrack !== 'local'
        ? fallbackGateway
        : (allCandidates.find((p) => p.id === runtimeConfig.activeProfileId) || allCandidates[0] || fallbackGateway)

      let resolvedTargets = []
      if (Array.isArray(body.targets) && body.targets.length > 0) {
        if (body.targets.length < 2 || body.targets.length > 4) {
          throw Object.assign(new Error('多模型并行对比请选择 2 至 4 个画图模型。'), { status: 400 })
        }
        resolvedTargets = body.targets.map((t, idx) => {
          // A BYOK quote must use the BYOK connection, even if the UI supplies a pool profile ID.
          const baseProf = t.profileId && genCtx.billingSource !== 'byok'
            ? (allCandidates.find((p) => p.id === t.profileId) || activeGateway) : activeGateway
          if (!baseProf || !baseProf.baseUrl || !baseProf.apiKey) {
            throw Object.assign(new Error('请先配置有效的模型网关或空间 BYOK 密钥。'), { status: 400 })
          }
          const targetModel = String(t.model || baseProf.model || '').trim()
          const capModel = t.capabilityModel || canonicalModel(targetModel, runtimeConfig.customModels) || baseProf.capabilityModel || targetModel
          return {
            slotId: String(t.id || `slot_${idx + 1}`),
            id: baseProf.id || `slot_${idx + 1}`,
            name: String(t.label || baseProf.name || targetModel),
            provider: genCtx.billingSource === 'byok' ? baseProf.provider : t.provider || baseProf.provider || 'azure-openai',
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
          if (genCtx.billingSource === 'byok') {
            return { ...activeGateway, name: found.name, model: found.model, capabilityModel: found.capabilityModel, slotId: found.id }
          }
          return { ...found, slotId: found.id }
        })
      }

      const isEditMode = Boolean(body.image?.dataUrl || (Array.isArray(body.images) && body.images.length))
      studioDb.recordBusinessEvent({ traceId, actorId: genCtx.userId, eventName: 'compare_arena_run', meta: { count: resolvedTargets.length } })

      const arenaId = String(body.idempotencyKey || traceId).trim() || traceId
      const contexts = resolvedTargets.map((prof, index) => {
        const capModel = prof.capabilityModel || canonicalModel(prof.model, runtimeConfig.customModels)
        const options = resolveComparisonOptions(capModel || prof.model, body, runtimeConfig.customModels)
        return {
          mode: isEditMode ? 'edit' : 'generate',
          ...genCtx,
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
            ...body, ...options, n: 1,
            expectedMaxTotalMicros: body.targets?.[index]?.expectedMaxTotalMicros,
            idempotencyKey: `${arenaId}:slot:${index + 1}`,
          },
          traceId: `${traceId}_${index + 1}`,
        }
      })
      const plans = prepareComparison(contexts, body)
      const settled = await Promise.all(resolvedTargets.map(async (prof, index) => {
        const startMs = Date.now()
        const { size: chosenSize, quality: chosenQuality } = plans[index]
        try {
          const outcome = await executeTrackedGeneration(contexts[index], plans[index])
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
            image: outcome.images[0],
            jobId: outcome.jobId,
            delivery: outcome.delivery,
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

    // 14. Read-Only & Live-Copy Viral Share Links (`/api/shares*`) & UX Telemetry
    if (requestPathname === '/api/shares' && request.method === 'GET') {
      const uid = webAuth?.user?.id || 'local'
      const wsId = isSaasMode ? (webAuth?.activeWorkspace?.id || '') : ''
      const isAdmin = ['owner', 'admin'].includes(webAuth?.effectiveRole || webAuth?.user?.role)
      sendJson(response, 200, { shares: studioDb.listShareLinks(uid, !isAuthMode || isAdmin, wsId) })
      return
    }

    if (requestPathname === '/api/shares' && request.method === 'POST') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'share:write')
      const body = await parseJsonBody(request)
      assertSafeCreativeContent([body.title, body.promptExcerpt, ...(Array.isArray(body.overlayLayers) ? body.overlayLayers.map((l) => l?.text) : [])])
      const uid = webAuth?.user?.id || 'local'
      const activeWs = webAuth?.activeWorkspace || null
      const wsId = isSaasMode ? (activeWs?.id || '') : ''
      const blobNs = wsId || uid || 'shares'
      const externalBefore = body.beforeDataUrl ? await blobStore.putDataUrl(body.beforeDataUrl, blobNs) : ''
      const externalAfter = body.afterDataUrl ? await blobStore.putDataUrl(body.afterDataUrl, blobNs) : ''
      const wsBrandName = activeWs?.whiteLabelEnabled && activeWs?.brandSettings?.brandName
        ? activeWs.brandSettings.brandName
        : ''
      const created = studioDb.createShareLink({
        projectId: body.projectId,
        ownerUserId: uid,
        workspaceId: wsId,
        title: body.title,
        workflowLabel: body.workflowLabel,
        promptExcerpt: body.promptExcerpt,
        beforeDataUrl: externalBefore,
        afterDataUrl: externalAfter,
        width: body.width,
        height: body.height,
        ttlHours: Number.isFinite(Number(body.ttlHours)) ? Number(body.ttlHours) : 168,
        shareMode: body.shareMode === 'live_copy' ? 'live_copy' : 'proof',
        overlayLayers: body.overlayLayers,
        brandNameOverride: wsBrandName || body.brandNameOverride || '',
      })
      studioDb.recordBusinessEvent({ traceId, actorId: uid, eventName: 'share_created', entityId: created.token, meta: { shareMode: created.shareMode } })
      const proto = isSecureReq ? 'https' : 'http'
      const targetShareHost = sharePublicHost || requestHost
      sendJson(response, 200, {
        ok: true,
        token: created.token,
        shareMode: created.shareMode,
        expiresAt: created.expiresAt,
        shareUrl: `${proto}://${targetShareHost}/s/${created.token}`,
      })
      return
    }

    if (requestPathname === '/api/shares/lock' && request.method === 'POST') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'share:write')
      const body = await parseJsonBody(request)
      const uid = webAuth?.user?.id || 'local'
      const wsId = isSaasMode ? (webAuth?.activeWorkspace?.id || '') : ''
      const isAdmin = !isAuthMode || ['owner', 'admin'].includes(webAuth?.effectiveRole || webAuth?.user?.role)
      sendJson(response, 200, studioDb.markShareClientLocked(body.token, {
        locked: body.locked !== false,
        note: body.note || '微信私聊已确认定稿',
        ownerUserId: uid,
        workspaceId: wsId,
        isAdminOrOwner: isAdmin,
      }))
      return
    }

    if (requestPathname === '/api/shares/revoke' && request.method === 'POST') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'share:write')
      const body = await parseJsonBody(request)
      const uid = webAuth?.user?.id || 'local'
      const wsId = isSaasMode ? (webAuth?.activeWorkspace?.id || '') : ''
      const isAdmin = !isAuthMode || ['owner', 'admin'].includes(webAuth?.effectiveRole || webAuth?.user?.role)
      sendJson(response, 200, studioDb.revokeShareLink(body.token, uid, isAdmin, wsId))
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
      if (isAuthMode) authRbac.assertPermission(webAuth, 'admin:console', { requirePlatformSuperadmin: isSaasMode })
      const minAgeMs = parsedUrl.searchParams.has('minAgeMs') ? Number(parsedUrl.searchParams.get('minAgeMs')) : 3600_000
      sendJson(response, 200, await scanOrphanAssets(dataDir, { minAgeMs }))
      return
    }

    if (requestPathname === '/api/assets/gc-sweep' && request.method === 'POST') {
      if (isAuthMode) authRbac.assertPermission(webAuth, 'admin:console', { requirePlatformSuperadmin: isSaasMode })
      const body = await parseJsonBody(request)
      const minAgeMs = body.minAgeMs !== undefined ? Number(body.minAgeMs) : 3600_000
      sendJson(response, 200, await sweepOrphanAssets(dataDir, { minAgeMs }))
      return
    }

    // 16. Admin & Platform SuperAdmin Console Routes (`/api/admin/*`)
    if (requestPathname.startsWith('/api/admin/')) {
      requireFeature(allowAdminRoute(product(), requestPathname))
      if (opsAdminHost && !isOpsDomainReq && !isLoopbackHostHeader(requestHost, actualPort)) {
        sendJson(response, 403, { error: '平台超管接口仅允许通过专属管理域名 (OPS_ADMIN_HOST) 访问。' }); return
      }
      // User & Quota endpoints allow Owner + Admin in private `web` mode; in `saas` mode, global user directory requires Platform SuperAdmin!
      if (requestPathname === '/api/admin/users' || requestPathname.startsWith('/api/admin/users/')) {
        if (isAuthMode) authRbac.assertPermission(webAuth, 'users:manage', { requirePlatformSuperadmin: isSaasMode })
        if (request.method === 'GET' && requestPathname === '/api/admin/users') {
          const paged = parsedUrl.searchParams.has('offset')
          const users = authRbac.listUsers({ paged, search: parsedUrl.searchParams.get('q') || '', offset: parsedUrl.searchParams.get('offset') })
          sendJson(response, 200, paged ? { users: users.slice(0, 20), more: users.length > 20 } : { users }); return
        }
        if (request.method === 'POST' && requestPathname === '/api/admin/users') {
          const body = await parseJsonBody(request)
          const actor = webAuth?.user || { id: 'local', role: 'owner', isPlatformSuperadmin: true }
          const created = authRbac.createUser(actor, { ...body, workspaceId: body.workspaceId || webAuth?.activeWorkspace?.id || '' })
          const proto = isSecureReq ? 'https' : 'http'
          const firstLoginUrl = created.firstLoginToken
            ? `${proto}://${requestHost}/first-login/${created.firstLoginToken}`
            : undefined
          sendJson(response, 200, {
            ok: true,
            user: created,
            oneTimePasscode: created.oneTimePasscode || undefined,
            firstLoginUrl,
          })
          return
        }
        if (request.method === 'POST' && requestPathname === '/api/admin/users/first-login-link') {
          const body = await parseJsonBody(request)
          const actor = webAuth?.user || { id: 'local', role: 'owner', isPlatformSuperadmin: true }
          const issued = authRbac.issueFirstLoginLink(actor, body.userId, { ttlHours: body.ttlHours || 24 })
          const proto = isSecureReq ? 'https' : 'http'
          sendJson(response, 200, {
            ok: true,
            user: issued.user,
            expiresAt: issued.expiresAt,
            firstLoginUrl: `${proto}://${requestHost}/first-login/${issued.rawToken}`,
          })
          return
        }
        if (request.method === 'POST' && requestPathname === '/api/admin/users/update') {
          const body = await parseJsonBody(request)
          const actor = webAuth?.user || { id: 'local', role: 'owner', isPlatformSuperadmin: true }
          sendJson(response, 200, { ok: true, user: authRbac.updateUser(actor, body.userId, body) }); return
        }
        if (request.method === 'POST' && requestPathname === '/api/admin/users/delete') {
          const body = await parseJsonBody(request)
          const actor = webAuth?.user || { id: 'local', role: 'owner', isPlatformSuperadmin: true }
          sendJson(response, 200, authRbac.deleteUser(actor, body.userId)); return
        }
      }

      // Strictly Platform Owner / SuperAdmin beyond this line!
      if (isAuthMode) {
        authRbac.assertPermission(webAuth, 'admin:console', { requirePlatformSuperadmin: isSaasMode })
      }

      if (online && requestPathname === '/api/admin/activation' && request.method === 'POST') {
        const {action,code} = await parseJsonBody(request)
        await online.request(action,code)
        sendJson(response,200,{product:product()}); return
      }
      if (isSaasMode && requestPathname === '/api/admin/commerce-overview' && request.method === 'GET') {
        sendJson(response,200,commerceOverview(studioDb.telemetryDb)); return
      }
      if (isSaasMode && requestPathname === '/api/admin/commerce-rules') {
        if (request.method === 'GET') { sendJson(response,200,commerceRules()); return }
        if (request.method === 'POST') {
          const input=cleanRules(await parseJsonBody(request))
          const saved=transaction(studioDb.coreDb,()=>{
            const current=commerceRules()
            if (input.revision!==current.revision) throw Object.assign(Error('规则已被更新，请重新读取'),{status:409})
            const next={...input,revision:current.revision+1,publishedAt:new Date().toISOString()}
            studioDb.setMeta('commerce_rules',JSON.stringify(next))
            studioDb.recordBusinessEvent({traceId,actorId:webAuth.user.id,eventName:'commerce_rules_published',entityId:String(next.revision)})
            return next
          })
          sendJson(response,200,saved);return
        }
      }
      if (isSaasMode && requestPathname === '/api/admin/licenses') {
        const key = process.env.STUDIO_LICENSE_PUBLIC_KEY
        if (request.method === 'GET') {
          sendJson(response, 200, licenseOrders(studioDb.coreDb, key, parsedUrl.searchParams.get('q') || '')); return
        }
        if (request.method === 'POST') {
          const input = await parseJsonBody(request)
          const result = manageOrder(studioDb.coreDb, input, webAuth.user.id, key)
          studioDb.recordBusinessEvent({ traceId, actorId:webAuth.user.id, eventName:`license_${input.action}`, entityId:input.orderId })
          sendJson(response, 200, result); return
        }
      }
      if (isSaasMode && requestPathname === '/api/admin/billing' && request.method === 'POST') {
        const input = await parseJsonBody(request)
        if (input.action !== 'stop') {
          requireFeature(paymentWebhookSecret.length >= 32, '请先配置支付回调密钥')
          requireFeature(input.provider !== 'wechatpay-test', '离线演练不能开通线上协议。')
        }
        const agreement = changeAgreement(studioDb.coreDb,input,webAuth.user.id)
        studioDb.recordBusinessEvent({ traceId, actorId:webAuth.user.id, eventName:`billing_${input.action}`, entityId:agreement.id })
        sendJson(response,200,agreement); return
      }
      if (isSaasMode && requestPathname === '/api/admin/subscription') {
        if (request.method === 'GET') {
          const id = parsedUrl.searchParams.get('workspaceId') || ''
          sendJson(response, 200, { ...subscription(studioDb.coreDb,id), agreement:agreementFor(studioDb.coreDb,id), billingEnabled:paymentWebhookSecret.length >= 32 }); return
        }
        if (request.method === 'POST') {
          const period = renew(studioDb.coreDb, await parseJsonBody(request), webAuth.user.id)
          if (!period.duplicate) studioDb.recordBusinessEvent({ traceId, actorId: webAuth.user.id, eventName: 'service_renew' })
          sendJson(response, 200, period); return
        }
      }
      if (requestPathname === '/api/admin/local-model' && request.method === 'POST') {
        const input = await parseJsonBody(request)
        if (input.kind === 'native' && input.action !== 'disable') requireFeature(product().native, '原生推理需要本机专业授权。')
        if (input.action !== 'probe' && (activeRunningJobs || pendingJobWaiters.length || activeWrites > 1)) {
          throw Object.assign(new Error('请等待在途任务完成后再切换'), { status: 409 })
        }
        const result = await localModels.configure(input)
        if (input.action !== 'probe') studioDb.recordBusinessEvent({ traceId, eventName: `service_${input.action}` })
        sendJson(response, 200, result); return
      }
      if (requestPathname === '/api/admin/service-audit' && request.method === 'GET') {
        const events = studioDb.telemetryDb.prepare(`SELECT created_at, actor_id, event_name, trace_id
          FROM telemetry_business_events WHERE event_name IN ('service_pause','service_resume','service_enable',
          'service_disable','service_start','service_stop','service_renew','service_audit_export')
          ORDER BY created_at DESC LIMIT 500`).all()
        studioDb.recordBusinessEvent({ traceId, actorId: webAuth?.user?.id || 'local', eventName: 'service_audit_export' })
        sendJson(response, 200, { events }); return
      }
      if (requestPathname === '/api/admin/service' && ['GET', 'POST'].includes(request.method)) {
        if (request.method === 'POST') {
          const { action } = await parseJsonBody(request)
          if (!['pause', 'resume'].includes(action)) throw Object.assign(new Error('无效的服务操作'), { status: 400 })
          lifecycle.pause(action === 'pause')
          studioDb.recordBusinessEvent({ traceId, actorId: webAuth?.user?.id || 'local', eventName: `service_${action}` })
        }
        const summary = operationSummary(studioDb.coreDb)
        const disk = statfsSync(dataDir)
        sendJson(response, 200, { studioMode, offline, product: product(), canImportLicense: !isAuthMode && Boolean(process.env.STUDIO_LICENSE_PUBLIC_KEY), license: isAuthMode ? { status: 'community' } : currentLicense(), localEnabled: localModels.enabled, local: localModels.current, state: Date.now() < drainUntil ? 'maintenance' : lifecycle.state,
          version: (await readSystemVersionPayload()).version, uptime: Math.floor(process.uptime()),
          freeBytes: disk.bavail * disk.bsize, storage: blobStore.driver, queued: pendingJobWaiters.length,
          running: activeRunningJobs, limit: localModels.current?.kind === 'native' ? 1 : maxConcurrentJobs, summary, bootRecovery,
          warnings: [...deployment.errors, ...deployment.warnings] }); return
      }

      if (requestPathname === '/api/admin/tenants' && request.method === 'GET') {
        const superCtx = webAuth || { user: { id: 'local', role: 'owner', isPlatformSuperadmin: true }, effectiveRole: 'owner' }
        sendJson(response, 200, { tenants: authRbac.listAllWorkspaces(superCtx) })
        return
      }

      if (requestPathname === '/api/admin/tenants/update' && request.method === 'POST') {
        const body = await parseJsonBody(request)
        const superCtx = webAuth || { user: { id: 'local', role: 'owner', isPlatformSuperadmin: true }, effectiveRole: 'owner' }
        sendJson(response, 200, { ok: true, workspace: authRbac.updateWorkspaceGovernance(superCtx, body.workspaceId, body) })
        return
      }

      if (requestPathname === '/api/admin/tenants/shred' && request.method === 'POST') {
        const body = await parseJsonBody(request)
        const superCtx = webAuth || { user: { id: 'local', role: 'owner', isPlatformSuperadmin: true }, effectiveRole: 'owner' }
        sendJson(response, 200, authRbac.cryptoShredWorkspace(superCtx, body.workspaceId))
        return
      }

      if (requestPathname === '/api/admin/otp-settings') {
        if (request.method === 'GET') {
          sendJson(response, 200, { ok: true, otpSettings: authRbac.getOtpSettingsSummary() })
          return
        }
        if (request.method === 'POST') {
          const body = await parseJsonBody(request)
          const saved = authRbac.saveOtpSettings(body)
          sendJson(response, 200, { ok: true, otpSettings: saved })
          return
        }
      }

      if (requestPathname === '/api/admin/otp-settings/test' && request.method === 'POST') {
        if (offline) throw Object.assign(new Error('纯本地模式禁止投递'), { status: 403 })
        const body = await parseJsonBody(request)
        const brandName = studioDb.getSystemSettings()?.brandSettings?.brandName || 'Image Studio'
        const result = await authRbac.probeOtpChannel({
          contact: body.contact,
          brandName,
          ipHint: clientIpHint,
        })
        sendJson(response, 200, { ...result, otpSettings: authRbac.getOtpSettingsSummary() })
        return
      }

      if (requestPathname === '/api/admin/customers' && request.method === 'GET') {
        sendJson(response, 200, studioDb.queryBusinessCustomers({
          search: parsedUrl.searchParams.get('q') || '', offset: parsedUrl.searchParams.get('offset'),
        }))
        return
      }

      if (requestPathname === '/api/admin/cockpit' && request.method === 'GET') {
        const summary = parsedUrl.searchParams.get('summary') === '1'
        const business = studioDb.getFounderBusinessCockpit(summary ? { limit: 20 } : {})
        const traces = summary ? { stats24h: studioDb.traceStats24h() } : studioDb.queryRequestTraces({ limit: 30 })
        const vmCapacity = await collectVmCapacityTelemetry(traces.stats24h)
        const runtimeConfig = await getRuntimeConfig()
        const upstreams = studioDb.listUpstreamGateways()
        const tel24h = studioDb.queryFourLayerTelemetry({ windowHours: 24 })
        const matrix = computePricingMatrix()
        sendJson(response, 200, {
          business,
          vmCapacity,
          defaultGateway: {
            name: runtimeConfig.activeProfileName || '默认主模型连接',
            provider: runtimeConfig.provider,
            baseUrl: runtimeConfig.baseUrl || '',
            model: runtimeConfig.model || '',
            hasApiKey: runtimeConfig.hasApiKey,
            maskedApiKey: runtimeConfig.maskedApiKey || '',
            isFoundryGuard: /foundry|guard/i.test(String(runtimeConfig.baseUrl || '')),
          },
          pricingMatrix: {
            models: listModels({ customModels: matrix.customModels }),
            defaultRates: matrix.defaultRates,
            rateOverrides: matrix.rateOverrides,
            creditRateOverrides: matrix.creditRateOverrides,
            wholesaleEffective: matrix.wholesaleEffective,
            retailRates: matrix.retailRates,
            retailMultiplier: matrix.retailMultiplier,
          },
          upstreams,
          traces,
          telemetry24h: tel24h,
        })
        return
      }

      if (requestPathname === '/api/admin/tenants/grant-credits' && request.method === 'POST') {
        const body = await parseJsonBody(request)
        const result = studioDb.grantWorkspaceCredits({
          workspaceId: body.workspaceId,
          creditsMicros: Number(body.creditsMicros || 0),
          bucket: body.bucket || 'topup',
          planTier: body.planTier || '',
          note: body.note || '',
          actorId: webAuth?.user?.id || 'superadmin',
        })
        sendJson(response, 200, result)
        return
      }

      if (requestPathname === '/api/admin/upstreams') {
        if (request.method === 'GET') {
          sendJson(response, 200, { upstreams: studioDb.listUpstreamGateways() }); return
        }
        if (request.method === 'POST') {
          const body = await parseJsonBody(request)
          assertSafeEndpointUrl(body.baseUrl)
          const rawKey = String(body.apiKey || '').trim()
          const encryptedApiKey = rawKey ? sealSecret(rawKey, vaultOptions) : ''
          const saved = studioDb.saveUpstreamGateway({
            id: body.id || '',
            name: body.name,
            provider: body.provider || 'azure-openai',
            baseUrl: body.baseUrl,
            encryptedApiKey,
            apiVersion: body.apiVersion || '',
            authHeader: body.authHeader || '',
            modelOverride: body.modelOverride || '',
            supportedModels: body.supportedModels || [],
            priority: body.priority ?? 10,
            maxConcurrency: body.maxConcurrency ?? 8,
            enabled: body.enabled !== false,
            isFoundryGuard: Boolean(body.isFoundryGuard),
          })
          sendJson(response, 200, { ok: true, gateway: saved, upstreams: studioDb.listUpstreamGateways() })
          return
        }
        if (request.method === 'DELETE') {
          const body = await parseJsonBody(request)
          sendJson(response, 200, { ok: true, upstreams: studioDb.deleteUpstreamGateway(body.id) })
          return
        }
      }

      if (requestPathname === '/api/admin/upstreams/probe' && request.method === 'POST') {
        const body = await parseJsonBody(request)
        let targetUrl = String(body.baseUrl || '').trim()
        let targetKey = String(body.apiKey || '').trim()
        let targetProvider = String(body.provider || 'azure-openai').trim()
        let targetApiVersion = String(body.apiVersion || '').trim()
        let targetAuthHeader = String(body.authHeader || '').trim()
        let targetModel = String(body.modelOverride || body.model || 'gpt-image-2.5-flare').trim()
        const gwId = String(body.id || '').trim()

        if (gwId && (!targetKey || !targetUrl)) {
          const hit = studioDb.listUpstreamGateways({ includeEncrypted: true }).find((g) => g.id === gwId)
          if (!hit) throw Object.assign(new Error('未找到对应的上游模型节点。'), { status: 404 })
          targetUrl = targetUrl || hit.baseUrl
          targetProvider = body.provider ? targetProvider : hit.provider
          targetApiVersion = body.apiVersion !== undefined ? targetApiVersion : hit.apiVersion
          targetAuthHeader = body.authHeader !== undefined ? targetAuthHeader : hit.authHeader
          targetModel = body.modelOverride ? targetModel : (hit.modelOverride || targetModel)
          if (!targetKey) {
            targetKey = openSecret(hit.encryptedApiKey, vaultOptions)
          }
        }
        assertSafeEndpointUrl(targetUrl)
        const startedMs = Date.now()
        try {
          const probe = await probeProviderConnection({
            provider: targetProvider,
            baseUrl: targetUrl,
            apiKey: targetKey,
            model: targetModel,
            apiVersion: targetApiVersion,
            authHeader: targetAuthHeader,
            traceHeaders: { 'X-Trace-Id': traceId, 'X-Studio-Probe': '1' },
          })
          if (gwId) {
            studioDb.recordUpstreamGatewayOutcome(gwId, { ok: true, statusCode: probe.status || 200, latencyMs: Date.now() - startedMs })
          }
          sendJson(response, 200, { ...probe, upstreams: studioDb.listUpstreamGateways() })
        } catch (err) {
          if (gwId) {
            studioDb.recordUpstreamGatewayOutcome(gwId, {
              ok: false,
              statusCode: err.upstreamStatus || err.status || 502,
              latencyMs: Date.now() - startedMs,
              error: err.message,
            })
          }
          throw err
        }
        return
      }

      if (requestPathname === '/api/admin/traces' && request.method === 'GET') {
        const category = parsedUrl.searchParams.get('category') || ''
        const search = parsedUrl.searchParams.get('q') || ''
        const workspaceId = parsedUrl.searchParams.get('workspaceId') || ''
        const limit = Number(parsedUrl.searchParams.get('limit') || 60)
        const beforeAt = parsedUrl.searchParams.get('beforeAt')
        const beforeId = parsedUrl.searchParams.get('beforeId')
        const days = Number(parsedUrl.searchParams.get('days'))
        const includeStats = parsedUrl.searchParams.get('stats') !== '0'
        sendJson(response, 200, studioDb.queryRequestTraces({ category, search, workspaceId, limit, beforeAt, beforeId, days, includeStats }))
        return
      }

      if (requestPathname === '/api/admin/redemption-codes') {
        if (request.method === 'GET') {
          sendJson(response, 200, { codes: studioDb.listRedemptionCodes() }); return
        }
        if (request.method === 'POST') {
          const body = await parseJsonBody(request)
          const issued = studioDb.issueRedemptionCodes({
            planTier: body.planTier || '',
            creditsMicros: Number(body.creditsMicros || 0),
            creditBucket: body.creditBucket || 'topup',
            count: Number(body.count || 1),
            maxUses: Number(body.maxUses || 1),
            validDays: Number(body.validDays || 90),
            note: body.note || '',
            createdBy: webAuth?.user?.id || 'superadmin',
          })
          sendJson(response, 200, { ok: true, ...issued, codes: studioDb.listRedemptionCodes() })
          return
        }
      }

      if (requestPathname === '/api/admin/moderation/shares' && request.method === 'GET') {
        const shares = studioDb.listFlaggedShares({ limit: 51, offset: parsedUrl.searchParams.get('offset') })
        sendJson(response, 200, { shares: shares.slice(0, 50), more: shares.length > 50 }); return
      }

      if (requestPathname === '/api/admin/moderation/quarantine' && request.method === 'POST') {
        const body = await parseJsonBody(request)
        sendJson(response, 200, studioDb.setShareQuarantine(body.token, {
          quarantined: body.quarantined !== false,
          reason: body.reason || '平台风控处置',
        }))
        return
      }

      if (request.method === 'GET' && requestPathname === '/api/admin/overview') {
        const versionInfo = await readSystemVersionPayload({ includeSourceBuild: product().platform })
        const settings = studioDb.getSystemSettings()
        let guardian = null
        try { guardian = await callGuardianSidecar('GET', '/internal/status') } catch (err) { guardian = { error: err.message } }
        sendJson(response, 200, {
          versionInfo,
          settings,
          operations: { deployment, ...operationSummary(studioDb.coreDb), bootRecovery,
            storage: blobStore.driver, draining: Date.now() < drainUntil },
          guardianConfigured: Boolean(guardianSidecarUrl && guardianSharedSecret && !guardian?.error && guardian?.upgradesEnabled !== false),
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
        if (offline || localModels.current?.kind === 'enterprise') throw Object.assign(new Error('当前部署已禁用联网更新'), { status: 403 })
        const force = parsedUrl.searchParams.get('force') === '1'
        if (guardianSidecarUrl && guardianSharedSecret) {
          sendJson(response, 200, await callGuardianSidecar('GET', `/internal/releases${force ? '?force=1' : ''}`))
          return
        }
        // Standalone direct GitHub Release check when Guardian Sidecar is not attached
        const versionInfo = await readSystemVersionPayload()
        try {
          const ghRes = await fetch(`https://api.github.com/repos/${versionInfo.repository}/releases?per_page=100`, {
            headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Image-Studio-Admin/1.0' },
            signal: AbortSignal.timeout(4800),
          })
          const items = ghRes.ok ? await ghRes.json() : []
          sendJson(response, 200, {
            ok: ghRes.ok,
            error: ghRes.ok ? undefined : ghRes.status === 404 ? '未找到仓库或没有读取权限，请核对仓库名称及可见性。'
              : [403, 429].includes(ghRes.status) ? `GitHub 拒绝访问或已限流（${ghRes.status}），请核对权限或稍后重试。`
              : `GitHub 发布检查失败（HTTP ${ghRes.status}）`,
            repository: versionInfo.repository,
            releases: (Array.isArray(items) ? items : []).filter(rel => !rel.draft).map((rel) => ({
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
          sendJson(response, 200, { ok: false, releases: [], error: '无法连接 GitHub 发布服务，请检查服务端网络后再试。' })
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
      const opsPath = requestPathname === '/ops' || requestPathname.startsWith('/ops/')
      const ops = opsPath || (isSaasMode && isOpsDomainReq && ['/', '/index.html'].includes(requestPathname))
      if (ops && (!isSaasMode || !managementHost)) {
        sendJson(response, 404, { error: '当前部署或域名不提供运营后台。' }); return
      }
      await serveStatic(request, response, ops)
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
      ...(['UNBOUND','RATES_UPDATED', 'INVALID_QUOTE', 'NO_VALID_IMAGES', 'DELIVERY_SAVE_FAILED'].includes(error.code)
        ? { errorCode: error.code } : {}),
      ...(error.requiresPasswordChange ? { requiresPasswordChange: true } : {}),
      ...(error.retryAfterSec ? { retryAfterSec: error.retryAfterSec } : {}),
    }, error.retryAfterSec ? { 'Retry-After': String(error.retryAfterSec) } : {})
    return
  } finally {
    if (writeInProgress) activeWrites--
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
  const role = webAuth?.effectiveRole || webAuth?.user?.role
  return Boolean(webAuth?.user && ['owner', 'admin', 'creator'].includes(role))
}

let configQueue = Promise.resolve()
const server = createServer((request, response) => {
  if (request.method === 'POST' && request.url?.startsWith('/api/config')) {
    configQueue = configQueue.catch(() => {}).then(() => handleRequest(request, response))
  } else {
    handleRequest(request, response)
  }
})

const lifecycle = createLifecycle({
  pending: () => activeWrites + activeRunningJobs + pendingJobWaiters.length,
  close: done => server.close(done), checkpoint: () => studioDb.checkpointAll(),
  exit: code => { studioDb.close(); process.exit(code) },
})
if (isSaasMode) {
  // A checkpoint and its inserts commit together. Resume outstanding imports after a restart.
  let timer
  const processImports = () => {
    let more = false
    try {
      if (lifecycle.accepting && Date.now() >= drainUntil) more = runCatalogChunk(studioDb.coreDb)
    } catch { console.warn('商品导入暂不可用，将重试') }
    timer = setTimeout(processImports, more ? 65 : 1000)
    timer.unref()
  }
  timer = setTimeout(processImports, 1000)
  timer.unref()
  server.once('close', () => clearTimeout(timer))
}
server.once('close', () => { if (lifecycle.state !== 'stopping') studioDb.close() })
function shutdownCleanly() {
  if (lifecycle.state === 'stopping') return
  studioDb.recordBusinessEvent({ eventName: 'service_stop' })
  lifecycle.shutdown()
}
if (process.send) process.on('disconnect', shutdownCleanly)
if (process.send) process.on('message', message => { if (message === 'studio:shutdown') shutdownCleanly() })
process.on('SIGTERM', shutdownCleanly)
process.on('SIGINT', shutdownCleanly)

if (online) {
  const refresh = () => online.request('refresh').catch(() => {}) // Existing leases expire independently of refresh.
  await refresh()
  setInterval(refresh,120000).unref()
}
server.listen(port, host, () => {
  studioDb.recordBusinessEvent({ eventName: 'service_start' })
  const actualPort = server.address().port
  if (process.connected && process.send) process.send({ readyPort: actualPort }, () => {})
  console.log(`Image Studio desktop server ready on http://${host}:${actualPort}`)
  if (host === '0.0.0.0' || host === '::') {
    for (const lanUrl of listLocalLanUrls(actualPort)) {
      console.log(`[lan] Phone / LAN Workbench: ${lanUrl}  |  Ops Console: ${lanUrl}/ops`)
    }
    if (!isAuthMode && !studioAccessToken) {
      console.warn('[security] Server is listening on all interfaces without STUDIO_MODE=web/saas or STUDIO_ACCESS_TOKEN. Keep Docker port bound to 127.0.0.1 or enable STUDIO_MODE=web/saas / STUDIO_ACCESS_TOKEN.')
    }
  }
})
