import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const ENVELOPE_PREFIX = 'enc:v1:aes256gcm:'
const keyFileCache = new Map()

export function maskSecret(value) {
  const raw = String(value || '').trim()
  if (!raw || isEncryptedEnvelope(raw)) return ''
  if (raw.length <= 8) {
    return `${raw.slice(0, 2)}***${raw.slice(-2)}`
  }
  return `${raw.slice(0, 4)}***${raw.slice(-4)}`
}

export function isEncryptedEnvelope(value) {
  return typeof value === 'string' && value.startsWith(ENVELOPE_PREFIX)
}

function resolveRawMasterMaterial(options = {}) {
  const explicit = String(options.masterKey ?? process.env.IMAGE_STUDIO_MASTER_KEY ?? '').trim()
  if (explicit) return Buffer.from(explicit, 'utf8')

  const keyDir = options.keyDir ? path.resolve(options.keyDir) : ''
  if (!keyDir) {
    throw new Error('缺少 IMAGE_STUDIO_MASTER_KEY 或本机密钥目录，无法执行密钥信封加解密。')
  }
  if (keyFileCache.has(keyDir)) return keyFileCache.get(keyDir)

  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 })
  const keyFile = path.join(keyDir, '.image-studio-master.key')
  let secret
  try {
    secret = fs.readFileSync(keyFile)
    if (secret.length < 32) throw new Error('Master key file truncated')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    secret = crypto.randomBytes(32)
    const tmp = `${keyFile}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmp, secret, { mode: 0o600, flag: 'wx' })
    fs.renameSync(tmp, keyFile)
  }
  keyFileCache.set(keyDir, secret)
  return secret
}

function deriveAesKey(options = {}) {
  const ikm = resolveRawMasterMaterial(options)
  return Buffer.from(crypto.hkdfSync('sha256', ikm, 'image-studio-vault-salt-v1', 'api-key-aes256gcm', 32))
}

export function sealSecret(plaintext, options = {}) {
  const text = String(plaintext || '').trim()
  if (!text) return ''
  if (isEncryptedEnvelope(text)) {
    // Verify existing envelope can be opened under the active master key.
    openSecret(text, options)
    return text
  }
  const key = deriveAesKey(options)
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  return `${ENVELOPE_PREFIX}${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`
}

export function openSecret(stored, options = {}) {
  const text = String(stored || '').trim()
  if (!text) return ''
  if (!isEncryptedEnvelope(text)) {
    // Transparent read of legacy plaintext config so next save migrates to AES-256-GCM.
    return text
  }
  const parts = text.slice(ENVELOPE_PREFIX.length).split(':')
  if (parts.length !== 3) {
    throw new Error('加密密钥信封格式损坏。')
  }
  const [ivB64, tagB64, dataB64] = parts
  const key = deriveAesKey(options)
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64url'),
  )
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'))
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ])
  return decrypted.toString('utf8')
}
