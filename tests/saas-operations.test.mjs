import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createStudioDatabases, describeDeploymentTopology } from '../desktop/lib/db-core.mjs'
import { createBlobStore, parseBlobUri } from '../desktop/lib/blob-store.mjs'
import { createGuardianController } from '../deploy/guardian-sidecar.mjs'
import { snapshot } from '../deploy/studio-backup.mjs'
import { deploymentChecks, operationSummary, prepareUpgrade } from '../desktop/lib/operations.mjs'
import { samplePngBase64 } from './fixtures/sample-png.mjs'

const image = { dataUrl: `data:image/png;base64,${samplePngBase64}` }
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ops-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('deployment checks flag incomplete settings without returning secrets or URLs', () => {
  const env = { STUDIO_MODE: 'saas', TRUST_CLOUDFLARE_TUNNEL: '1', R2_ENDPOINT: 'https://incomplete.example',
    IMAGE_STUDIO_MASTER_KEY: 'short-sample', STUDIO_OTP_DEV_SANDBOX: '1', ALLOWED_HOSTS: '*' }
  assert.equal(describeDeploymentTopology({ DATABASE_URL: 'unused' }).dbDriver, 'sqlite-wal')
  assert.equal(deploymentChecks({ DATABASE_URL: 'unused' }).ok, false)
  const bad = deploymentChecks(env)
  assert.ok(bad.errors.length >= 5)
  assert.doesNotMatch(JSON.stringify(bad), /short-sample|incomplete.example/)
  assert.ok(deploymentChecks({ STUDIO_MODE: 'saas', TRUST_CLOUDFLARE_TUNNEL: '1', DATA_DIR: '/data',
    APP_PUBLIC_HOST: 'app.example.org', SHARE_PUBLIC_HOST: 's.example.org', OPS_ADMIN_HOST: 'ops.example.org',
    IMAGE_STUDIO_MASTER_KEY: 'x'.repeat(32) }).ok)
})

test('upgrade gate excludes in-flight tasks and counts stopped tasks separately from failures', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ops-'))
  const db = createStudioDatabases(dir)
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  assert.ok(prepareUpgrade(db, 0).ok)
  assert.equal(prepareUpgrade(db, 1).reason, 'IN_FLIGHT')
  const { job } = db.createOrReusePersistentJob({ userId: 'user', idempotencyKey: 'new' })
  assert.equal(prepareUpgrade(db, 0).reason, 'IN_FLIGHT')
  db.cancelPersistentJob(job.jobId, 'user')
  const summary = operationSummary(db.coreDb)
  assert.equal(summary.stopped, 1)
  assert.equal(summary.failed, 0)
  const reservation = db.reserveLedger({ userId: 'user', idempotencyKey: 'waiting', billingSource: 'byok', reservedMicros: 500 })
  assert.equal(prepareUpgrade(db, 0).reason, 'IN_FLIGHT')
  assert.equal(operationSummary(db.coreDb, Date.now() + 1_000_000).staleReservations, 1)
  db.releaseLedger(reservation.id)
  assert.equal(prepareUpgrade(db, 0).ok, true)
})

test('snapshot verifies SQLite and all referenced assets, restores to a new directory and rejects tampering', async t => {
  const root = temp(t), data = path.join(root, 'data'), out = path.join(root, 'backup'), restored = path.join(root, 'restore')
  const db = createStudioDatabases(data), store = createBlobStore({ rootDir: data, r2Endpoint: '' })
  const { job } = db.createOrReusePersistentJob({ userId: 'u', idempotencyKey: 'r' })
  await assert.rejects(snapshot('backup', data, path.join(root,'busy')), /活动任务/)
  const result = await store.storeReceipt({ images: [image] }, 'user')
  db.updatePersistentJob(job.jobId, { status: 'succeeded', result })
  const project = await store.externalizeWorkspaceBlobs({ history: [{ finalSnapshot: { afterUrl: image.dataUrl } }] }, 'project')
  db.coreDb.prepare(`INSERT INTO web_projects (id,owner_user_id,name,workspace_json,updated_at) VALUES ('project','u','test',?,?)`).run(JSON.stringify(project), new Date().toISOString())
  db.close()
  fs.writeFileSync(path.join(data, 'unrelated.txt'), 'do-not-copy')
  await snapshot('backup', data, out)
  assert.equal((await snapshot('verify', out)).files, 4)
  assert.ok(!fs.existsSync(path.join(out, 'unrelated.txt')))
  await snapshot('restore', out, restored)
  const reopened = createStudioDatabases(restored)
  const recoveredStore = createBlobStore({ rootDir: restored, r2Endpoint: '' })
  const restoredReceipt = await recoveredStore.loadReceipt(reopened.getPersistentJob(job.jobId).result)
  assert.deepEqual(restoredReceipt.images, [image])
  const saved = reopened.coreDb.prepare('SELECT workspace_json FROM web_projects').get()
  assert.equal((await recoveredStore.hydrateWorkspaceBlobs(JSON.parse(saved.workspace_json))).history[0].finalSnapshot.afterUrl, image.dataUrl)
  reopened.close()
  await assert.rejects(snapshot('restore', out, restored), { code: 'EEXIST' })
  const ref = parseBlobUri(result.images[0].dataUrl)
  fs.writeFileSync(path.join(out, 'blobs', ref.key), 'damaged')
  await assert.rejects(snapshot('restore', out, path.join(root,'bad-copy')), /素材/)
  assert.ok(!fs.existsSync(path.join(root, 'bad-copy')))
})

test('corrupt local object is never delivered; validated remote bytes repair the local copy', async t => {
  const dir = temp(t)
  const local = createBlobStore({ rootDir: dir, r2Endpoint: '' })
  const uri = await local.putDataUrl(image.dataUrl, 'tenant')
  const file = path.join(dir,'blobs',parseBlobUri(uri).key)
  fs.writeFileSync(file, 'wrong')
  await assert.rejects(local.readBlobBuffer(uri), /完整性/)
  let remote = 'oops'
  const store = createBlobStore({ rootDir: dir, r2Endpoint: 'https://r2.example.invalid', r2Bucket: 'test',
    r2AccessKeyId: 'fake', r2SecretAccessKey: 'fake', fetchFn: async () => new Response(remote) })
  await assert.rejects(store.readBlobBuffer(uri), /完整性/)
  remote = Buffer.from(samplePngBase64,'base64')
  assert.equal(await store.resolveToDataUrl(uri), image.dataUrl)
  assert.equal(await local.resolveToDataUrl(uri), image.dataUrl)
})

const initialDigest = 'studio:v1.5.3', target = 'studio:v1.6.0'
function guardian(t, { blocked = false, failRollback = false, wrongVersion = false } = {}) {
  const actions = [], stateFile = path.join(temp(t),'state.json')
  let version = '1.5.3'
  const options = {
    stateFile, initialDigest, sharedSecret: 'synthetic', probeRounds: 1,
    fetchFn: async url => url.includes('checkpoint') ? Response.json({ ok: !blocked, reason: 'IN_FLIGHT' })
      : Response.json({ ok: true, dbHealthy: true, version }),
    applyImageSwitch: async image => {
      actions.push(image)
      version = wrongVersion ? '1.0.0' : '1.6.0'
      return { commit: async () => actions.push('commit'), rollback: async () => {
        actions.push('restore-container'); version = failRollback ? '1.0.0' : '1.5.3'
      } }
    },
  }
  return { controller: createGuardianController(options), actions, options }
}
async function upgrade(controller) {
  const job = controller.startUpgrade(target)
  assert.throws(() => controller.startUpgrade(target), { status: 409 })
  for (let i = 0; i < 30 && job.status === 'running'; i++) await new Promise(resolve => setImmediate(resolve))
  return job
}

test('failed preflight never switches or quarantines a good target', async t => {
  const { controller, actions } = guardian(t, { blocked: true })
  assert.equal((await upgrade(controller)).stage, 'preflight_failed')
  assert.deepEqual(actions, [])
  assert.deepEqual(controller.getStatus().badDigests, {})
})
test('commit waits for matching healthy target; transition receipt survives controller restart', async t => {
  const { controller, actions, options } = guardian(t)
  const job = await upgrade(controller)
  assert.equal(job.status, 'succeeded')
  assert.deepEqual(actions, [target, 'commit'])
  const reopened = createGuardianController(options)
  assert.equal(reopened.getJob(job.id).verifiedVersion, '1.6.0')
  assert.equal(reopened.getStatus().prevDigest, initialDigest)
})
for (const failRollback of [false,true]) test(`wrong 200 version rolls back; verification failure=${failRollback}`, async t => {
  const { controller, actions } = guardian(t, { wrongVersion: true, failRollback })
  const job = await upgrade(controller)
  assert.equal(job.status, failRollback ? 'failed' : 'rolled_back')
  assert.equal(controller.getStatus().manualReview, failRollback)
  assert.ok(controller.getStatus().badDigests[target])
  assert.deepEqual(actions, [target, 'restore-container'])
})
