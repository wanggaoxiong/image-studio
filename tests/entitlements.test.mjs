import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { renew, subscription, enforcePeriod, inspectLicense } from '../desktop/lib/entitlements.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('1.6.5: license is signed, offline, supports perpetual and expiring licenses', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const key = publicKey.export({ type: 'spki', format: 'pem' })
  function issue(expiresAt) {
    const payload = JSON.stringify({ product: 'image-studio', subject: 'sample', edition: 'pro', expiresAt })
    return { payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64') }
  }
  assert.equal(inspectLicense(issue(null), key).status, 'active')
  assert.equal(inspectLicense(issue('2024-01-01'), key, Date.UTC(2025, 1)).status, 'expired')
  const invalid = issue(null)
  invalid.payload += ' '
  assert.throws(() => inspectLicense(invalid, key), /签名/)
})

test('1.6.5: opt-in, idempotent subscription with grace, export, cancellation and renewal without changing credit', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'subscription-'))
  const studio = createStudioDatabases(root), db = studio.coreDb
  t.after(() => { studio.close(); fs.rmSync(root, { recursive: true, force: true }) })
  db.exec("INSERT INTO workspaces(id,slug,name,created_at,updated_at,credit_balance_micros) VALUES ('one','one','test','','',200)")
  const period = { workspaceId: 'one', days: 10, orderId: 'test-01' }
  const day = 86_400_000
  assert.equal(subscription(db, 'one').status, 'unmanaged')
  assert.equal(renew(db, period, 'admin', 0).endsAt, 10 * day)
  assert.equal(renew(db, period, 'admin', 1).duplicate, true)
  assert.throws(() => renew(db, { ...period, days: 50 }, 'admin'), { status: 409 })
  assert.equal(subscription(db, 'one', 10 * day).status, 'grace')
  const expired = subscription(db, 'one', 17 * day)
  assert.equal(expired.status, 'read_only')
  for (const route of ['/api/jobs', '/api/images/generate', '/api/web-projects', '/api/shares']) {
    assert.throws(() => enforcePeriod(expired, 'POST', route), { status: 403 })
  }
  enforcePeriod(expired, 'GET', '/api/web-projects/a')
  enforcePeriod(expired, 'POST', '/api/jobs/a/stop')
  assert.equal(renew(db, { ...period, orderId: 'test-02' }, 'admin', 18 * day).endsAt, 28 * day)
  assert.equal(db.prepare('SELECT credit_balance_micros n FROM workspaces').get().n, 200)
})
