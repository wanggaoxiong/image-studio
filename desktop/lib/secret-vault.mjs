import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const ENVELOPE_PREFIX = 'enc:v1:aes256gcm:'
const TENANT_DEK_PREFIX = 'dek:v1:aes256gcm:'
const TENANT_SECRET_PREFIX = 'tenc:v1:aes256gcm:'
const TEMP_PASS_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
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
  return (
    typeof value === 'string' &&
    (value.startsWith(ENVELOPE_PREFIX) || value.startsWith(TENANT_DEK_PREFIX) || value.startsWith(TENANT_SECRET_PREFIX))
  )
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

function deriveAesKey(options = {}, purpose = 'api-key-aes256gcm') {
  const ikm = resolveRawMasterMaterial(options)
  return Buffer.from(crypto.hkdfSync('sha256', ikm, 'image-studio-vault-salt-v1', purpose, 32))
}

function aesGcmEncrypt(rawKeyBuffer, plaintextBuffer, prefix) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', rawKeyBuffer, iv)
  const encrypted = Buffer.concat([cipher.update(plaintextBuffer), cipher.final()])
  const authTag = cipher.getAuthTag()
  return `${prefix}${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`
}

function aesGcmDecrypt(rawKeyBuffer, stored, prefix) {
  const parts = String(stored || '').slice(prefix.length).split(':')
  if (parts.length !== 3) {
    throw new Error('加密密钥信封格式损坏。')
  }
  const [ivB64, tagB64, dataB64] = parts
  const decipher = crypto.createDecipheriv('aes-256-gcm', rawKeyBuffer, Buffer.from(ivB64, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64url')), decipher.final()])
}

/**
 * Two-Layer Envelope Encryption for Multi-Tenant SaaS:
 * MASTER_KEK wraps a unique random 256-bit Tenant_DEK per workspace (`dek:v1:aes256gcm:...`),
 * and Tenant_DEK encrypts tenant secrets (`tenc:v1:aes256gcm:...`).
 * Destroying a tenant's wrapped DEK crypto-shreds all secrets belonging to that workspace.
 */
export function createTenantDek(options = {}) {
  const kek = deriveAesKey(options, 'tenant-dek-wrap-v1')
  const rawDek = crypto.randomBytes(32)
  return aesGcmEncrypt(kek, rawDek, TENANT_DEK_PREFIX)
}

export function unwrapTenantDek(encryptedTenantDek, options = {}) {
  const text = String(encryptedTenantDek || '').trim()
  if (!text.startsWith(TENANT_DEK_PREFIX)) {
    throw new Error('租户数据加密密钥（Tenant DEK）不存在或已被销毁。')
  }
  const kek = deriveAesKey(options, 'tenant-dek-wrap-v1')
  const dek = aesGcmDecrypt(kek, text, TENANT_DEK_PREFIX)
  if (dek.length !== 32) throw new Error('租户 DEK 长度异常。')
  return dek
}

export function sealWithTenantDek(plaintext, encryptedTenantDek, options = {}) {
  const text = String(plaintext || '').trim()
  if (!text) return ''
  const dek = unwrapTenantDek(encryptedTenantDek, options)
  if (text.startsWith(TENANT_SECRET_PREFIX)) {
    aesGcmDecrypt(dek, text, TENANT_SECRET_PREFIX)
    return text
  }
  return aesGcmEncrypt(dek, Buffer.from(text, 'utf8'), TENANT_SECRET_PREFIX)
}

export function openWithTenantDek(stored, encryptedTenantDek, options = {}) {
  const text = String(stored || '').trim()
  if (!text) return ''
  if (!text.startsWith(TENANT_SECRET_PREFIX)) {
    return openSecret(text, options)
  }
  const dek = unwrapTenantDek(encryptedTenantDek, options)
  return aesGcmDecrypt(dek, text, TENANT_SECRET_PREFIX).toString('utf8')
}

export function generateOneTimePasscode(length = 12) {
  const targetLen = Math.max(10, Math.min(24, Number(length) || 12))
  let out = ''
  while (out.length < targetLen) {
    const buf = crypto.randomBytes(targetLen * 2)
    for (let i = 0; i < buf.length && out.length < targetLen; i += 1) {
      if (buf[i] < 228) {
        out += TEMP_PASS_ALPHABET[buf[i] % TEMP_PASS_ALPHABET.length]
      }
    }
  }
  return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, targetLen)}`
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
