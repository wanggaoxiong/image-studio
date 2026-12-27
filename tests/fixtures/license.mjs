import { generateKeyPairSync, sign } from 'node:crypto'

export function licenseFixture() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { key: publicKey.export({ type:'spki', format:'pem' }), issue(edition = 'pro', expiresAt = null) {
    const payload = JSON.stringify({ product:'image-studio', edition, expiresAt, subject:'isolated test' })
    return JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64') })
  } }
}
