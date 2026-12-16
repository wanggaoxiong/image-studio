import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

const BLOB_URI_PREFIX = 'blob://'

function sha256Hex(bufferOrString) {
  return crypto.createHash('sha256').update(bufferOrString).digest('hex')
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest()
}

function sanitizeNamespace(ns = 'global') {
  const clean = String(ns || 'global').trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48)
  return clean || 'global'
}

function mimeToExt(mimeType = 'image/png') {
  const m = String(mimeType || '').toLowerCase()
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg'
  if (m.includes('webp')) return 'webp'
  if (m.includes('gif')) return 'gif'
  return 'png'
}

function extToMime(ext = 'png') {
  const e = String(ext || '').toLowerCase().replace(/^\./, '')
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg'
  if (e === 'webp') return 'image/webp'
  if (e === 'gif') return 'image/gif'
  return 'image/png'
}

export function isBlobUri(value) {
  return typeof value === 'string' && value.startsWith(BLOB_URI_PREFIX)
}

export function parseBlobUri(uri) {
  if (!isBlobUri(uri)) return null
  const rest = uri.slice(BLOB_URI_PREFIX.length)
  const parts = rest.split('/')
  if (parts.length !== 2) return null
  const [ns, filename] = parts
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(ns)) return null
  if (!/^[a-f0-9]{64}\.(png|jpg|webp|gif)$/.test(filename)) return null
  return { namespace: ns, filename, key: `${ns}/${filename}`, mimeType: extToMime(filename.split('.').pop()) }
}

export function parseDataImageUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null
  const commaIdx = dataUrl.indexOf(',')
  if (commaIdx <= 0) return null
  const header = dataUrl.slice(5, commaIdx) // e.g. image/png;base64
  if (!header.includes(';base64')) return null
  const mimeType = header.split(';')[0] || 'image/png'
  const buffer = Buffer.from(dataUrl.slice(commaIdx + 1), 'base64')
  if (!buffer.byteLength) return null
  return { mimeType, buffer }
}

export function fingerprintDataImageUrl(str) {
  if (typeof str !== 'string' || !str.startsWith('data:image/')) return ''
  return sha256Hex(str)
}

/**
 * Pure-Node AWS Signature V4 Request Signer for Cloudflare R2 / S3 Compatible Object Storage.
 * Zero external SDK dependencies — keeps Docker image & minimal source bundle ultra-lean!
 */
export function buildS3SigV4Headers({
  method = 'PUT',
  endpointUrl,
  region = 'auto',
  accessKeyId,
  secretAccessKey,
  contentType = 'application/octet-stream',
  payloadBuffer = Buffer.alloc(0),
  now = new Date(),
}) {
  const urlObj = new URL(endpointUrl)
  const isoBasic = now.toISOString().replace(/[:-]|\.\d{3}/g, '') // YYYYMMDDTHHMMSSZ
  const dateStamp = isoBasic.slice(0, 8)
  const payloadHash = sha256Hex(payloadBuffer)

  const headers = {
    host: urlObj.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': isoBasic,
  }
  if (method === 'PUT' && contentType) {
    headers['content-type'] = contentType
  }

  const signedHeaderNames = Object.keys(headers).sort()
  const canonicalHeaders = signedHeaderNames.map((k) => `${k}:${String(headers[k]).trim()}\n`).join('')
  const signedHeadersStr = signedHeaderNames.join(';')

  const canonicalUri = urlObj.pathname
    .split('/')
    .map((seg) => encodeURIComponent(decodeURIComponent(seg)))
    .join('/')
  const canonicalQuery = [...urlObj.searchParams.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&')

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri || '/',
    canonicalQuery,
    canonicalHeaders,
    signedHeadersStr,
    payloadHash,
  ].join('\n')

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    isoBasic,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n')

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp)
  const kRegion = hmacSha256(kDate, region)
  const kService = hmacSha256(kRegion, 's3')
  const kSigning = hmacSha256(kService, 'aws4_request')
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex')

  return {
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeadersStr}, Signature=${signature}`,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': isoBasic,
    ...(method === 'PUT' && contentType ? { 'Content-Type': contentType } : {}),
  }
}

/**
 * Content-Addressable Multi-Tenant Blob Store:
 * - Strips multi-MB Base64 PNGs out of SQLite `core_oltp.db` into `/data/blobs/<tenant>/<sha256>.png`
 *   AND/OR replicates seamlessly to Cloudflare R2 / S3 (`R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`).
 * - Replicates assets independently of the single-writer SQLite ledger.
 */
export function createBlobStore({
  rootDir,
  r2Endpoint = process.env.R2_ENDPOINT || process.env.S3_ENDPOINT || '',
  r2Bucket = process.env.R2_BUCKET || process.env.S3_BUCKET || '',
  r2Region = process.env.R2_REGION || process.env.S3_REGION || 'auto',
  r2AccessKeyId = process.env.R2_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID || '',
  r2SecretAccessKey = process.env.R2_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY || '',
  fetchFn = globalThis.fetch,
} = {}) {
  const localRoot = path.resolve(rootDir, 'blobs')
  fs.mkdirSync(localRoot, { recursive: true, mode: 0o700 })

  const r2Configured = Boolean(r2Endpoint && r2Bucket && r2AccessKeyId && r2SecretAccessKey)
  const cleanEndpoint = String(r2Endpoint || '').replace(/\/+$/, '')

  function buildR2ObjectUrl(objectKey) {
    return `${cleanEndpoint}/${encodeURIComponent(r2Bucket)}/${objectKey}`
  }

  function resolveLocalPath(namespace, filename) {
    const safeNs = sanitizeNamespace(namespace)
    if (!/^[a-f0-9]{64}\.(png|jpg|webp|gif)$/.test(filename)) {
      throw new Error('非法资产文件名')
    }
    const dir = path.join(localRoot, safeNs)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    return path.join(dir, filename)
  }

  async function putDataUrl(dataUrl, namespace = 'global') {
    if (!dataUrl || typeof dataUrl !== 'string') return dataUrl
    if (isBlobUri(dataUrl)) return dataUrl
    const parsed = parseDataImageUrl(dataUrl)
    if (!parsed) return dataUrl

    const safeNs = sanitizeNamespace(namespace)
    const hash = sha256Hex(parsed.buffer)
    const ext = mimeToExt(parsed.mimeType)
    const filename = `${hash}.${ext}`
    const localFile = resolveLocalPath(safeNs, filename)

    if (!fs.existsSync(localFile) || sha256Hex(await fsp.readFile(localFile)) !== hash) {
      const tmp = `${localFile}.${crypto.randomUUID()}.tmp`
      await fsp.writeFile(tmp, parsed.buffer, { mode: 0o600 })
      await fsp.rename(tmp, localFile)
    }

    if (r2Configured) {
      const objectKey = `blobs/${safeNs}/${filename}`
      const objectUrl = buildR2ObjectUrl(objectKey)
      const sigHeaders = buildS3SigV4Headers({
        method: 'PUT',
        endpointUrl: objectUrl,
        region: r2Region,
        accessKeyId: r2AccessKeyId,
        secretAccessKey: r2SecretAccessKey,
        contentType: parsed.mimeType,
        payloadBuffer: parsed.buffer,
      })
      const res = await fetchFn(objectUrl, {
        method: 'PUT',
        headers: sigHeaders,
        body: parsed.buffer,
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) {
        throw new Error(`Cloudflare R2 / S3 写入失败 (HTTP ${res.status})`)
      }
    }

    return `${BLOB_URI_PREFIX}${safeNs}/${filename}`
  }

  async function readBlobBuffer(blobUri) {
    const info = parseBlobUri(blobUri)
    if (!info) return null
    const localFile = resolveLocalPath(info.namespace, info.filename)
    if (fs.existsSync(localFile)) {
      const buffer = await fsp.readFile(localFile)
      if (sha256Hex(buffer) === info.filename.slice(0, 64)) return { buffer, mimeType: info.mimeType }
      if (!r2Configured) throw Object.assign(new Error('本地素材完整性校验失败，请从备份恢复。'), { status: 503 })
    }

    if (r2Configured) {
      const objectKey = `blobs/${info.namespace}/${info.filename}`
      const objectUrl = buildR2ObjectUrl(objectKey)
      const sigHeaders = buildS3SigV4Headers({
        method: 'GET',
        endpointUrl: objectUrl,
        region: r2Region,
        accessKeyId: r2AccessKeyId,
        secretAccessKey: r2SecretAccessKey,
      })
      const res = await fetchFn(objectUrl, {
        method: 'GET',
        headers: sigHeaders,
        signal: AbortSignal.timeout(12_000),
      })
      if (res.ok) {
        const buffer = Buffer.from(await res.arrayBuffer())
        if (sha256Hex(buffer) !== info.filename.slice(0, 64)) throw Object.assign(new Error('对象存储素材完整性校验失败。'), { status: 503 })
        // Populate local read-through disk cache atomically
        const tmp = `${localFile}.${crypto.randomUUID()}.tmp`
        await fsp.writeFile(tmp, buffer, { mode: 0o600 }).catch(() => {})
        await fsp.rename(tmp, localFile).catch(() => {})
        return { buffer, mimeType: info.mimeType }
      }
    }
    return null
  }

  async function resolveToDataUrl(uriOrDataUrl) {
    if (!uriOrDataUrl || typeof uriOrDataUrl !== 'string') return ''
    if (!isBlobUri(uriOrDataUrl)) return uriOrDataUrl
    const found = await readBlobBuffer(uriOrDataUrl)
    if (!found) return ''
    return `data:${found.mimeType};base64,${found.buffer.toString('base64')}`
  }

  /**
   * Recursively walks a project workspace object and replaces inline `data:image/...;base64,...`
   * strings with compact `<64B` `blob://<ns>/<sha256>.<ext>` pointers before writing to SQLite!
   */
  async function externalizeWorkspaceBlobs(workspaceObj, namespace = 'global', pointerCollector = null) {
    if (!workspaceObj || typeof workspaceObj !== 'object') return workspaceObj
    if (Array.isArray(workspaceObj)) {
      return Promise.all(workspaceObj.map((item) => externalizeWorkspaceBlobs(item, namespace, pointerCollector)))
    }
    const safeNs = sanitizeNamespace(namespace)
    const out = {}
    for (const [k, v] of Object.entries(workspaceObj)) {
      if (typeof v === 'string' && v.startsWith('data:image/')) {
        const uri = await putDataUrl(v, safeNs)
        if (Array.isArray(pointerCollector) && isBlobUri(uri)) {
          pointerCollector.push({ fp: fingerprintDataImageUrl(v), blobUri: uri })
        }
        out[k] = uri
      } else if (typeof v === 'string' && isBlobUri(v)) {
        const parsed = parseBlobUri(v)
        if (!parsed || parsed.namespace !== safeNs) {
          throw Object.assign(new Error('禁止跨工作空间引用资产指针。'), { status: 403 })
        }
        out[k] = v
      } else if (v && typeof v === 'object') {
        out[k] = await externalizeWorkspaceBlobs(v, safeNs, pointerCollector)
      } else {
        out[k] = v
      }
    }
    return out
  }

  async function hydrateWorkspaceBlobs(workspaceObj, pointerCollector = null) {
    if (!workspaceObj || typeof workspaceObj !== 'object') return workspaceObj
    if (Array.isArray(workspaceObj)) {
      return Promise.all(workspaceObj.map((item) => hydrateWorkspaceBlobs(item, pointerCollector)))
    }
    const out = {}
    for (const [k, v] of Object.entries(workspaceObj)) {
      if (typeof v === 'string' && isBlobUri(v)) {
        const dataUrl = await resolveToDataUrl(v)
        if (!dataUrl) throw Object.assign(new Error('项目引用的素材缺失，已停止加载以保护原项目。'), { status: 503 })
        if (Array.isArray(pointerCollector)) {
          pointerCollector.push({ fp: fingerprintDataImageUrl(dataUrl), blobUri: v })
        }
        out[k] = dataUrl
      } else if (v && typeof v === 'object') {
        out[k] = await hydrateWorkspaceBlobs(v, pointerCollector)
      } else {
        out[k] = v
      }
    }
    return out
  }

  // Only image fields are references. Never interpret arbitrary supplier text/usage as object keys.
  async function loadReceipt(receipt) {
    if (!receipt?.images) return receipt
    const images = await Promise.all(receipt.images.map(async image => {
      const dataUrl = await resolveToDataUrl(image.dataUrl)
      if (!dataUrl) throw Object.assign(new Error('交付素材暂不可用，请联系管理员核对，不要重复提交。'), { status: 503 })
      return { ...image, dataUrl }
    }))
    return { ...receipt, images }
  }

  async function storeReceipt(receipt, namespace) {
    const images = await Promise.all(receipt.images.map(async image => {
      const uri = await putDataUrl(image.dataUrl, namespace)
      if (!parseBlobUri(uri)) throw new Error('成果未写入对象存储。')
      return { ...image, dataUrl: uri }
    }))
    return { ...receipt, images }
  }

  return {
    loadReceipt,
    storeReceipt,
    driver: r2Configured ? 'cloudflare-r2' : 'local-cas',
    r2Configured,
    putDataUrl,
    readBlobBuffer,
    resolveToDataUrl,
    externalizeWorkspaceBlobs,
    hydrateWorkspaceBlobs,
  }
}
