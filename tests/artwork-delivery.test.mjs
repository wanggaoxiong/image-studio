import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createBlobStore, fingerprintDataImageUrl } from '../desktop/lib/blob-store.mjs'
import { recoverWorkspace, sanitizeWorkspace } from '../web/shared/project-schema.mjs'
import { baseSource, resultSource } from '../web/shared/workflow.mjs'
import { artworkLayers, editableLayers, toggleApproval, visibleLayers, mobileWorkspace, assertDeliverable } from '../web/src/artwork.mjs'
import { deflateKnownServerBlobs, imageIdentity } from '../web/src/assetIdentity.mjs'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
const png = `data:image/png;base64,${samplePngBase64}`
const item = { id: 'image', afterUrl: 'data:image/png;base64,original', filename: 'item.png' }

test('legacy inline mobile layers migrate once and never override cleared professional layers', () => {
  const old = { history: [{ ...item, overlayLayers: [{ text: '移动' }] }] }
  const upgraded = recoverWorkspace(old)
  assert.equal(artworkLayers(item, upgraded.layersMap)[0].text, '移动')
  assert.equal(upgraded.history[0].overlayLayers, undefined)
  assert.deepEqual(sanitizeWorkspace({ ...old, layersMap: { image: [] } }).layersMap.image, [])
  assert.ok(old.history[0].overlayLayers)
})

test('mobile draft preserves professional masks, other photos, export settings and active version across reopen', () => {
  const base = { batchFiles: [{ id: 'photo' }], activeImageId: 'photo', maskMap: { photo: { enabled: true } }, exportPreferences: { format: 'webp' }, selectedMap: { photo: true } }
  const sourcePhoto = { id: 'new', preview: png }
  const opened = recoverWorkspace(mobileWorkspace(base, { history: [item], prompt: 'new', size: '1024x1536', sceneId: 'ecommerce', layersMap: { image: [{ text: '2026' }] }, activeEntry: item, batchFiles: [sourcePhoto, ...base.batchFiles], sourcePhoto }))
  assert.equal(opened.batchFiles.length, 2)
  assert.equal(opened.activeResultId, item.id)
  assert.equal(opened.activeImageId, 'new')
  assert.equal(opened.layersMap.image[0].text, '2026')
  assert.equal(opened.maskMap.photo.enabled, true)
  assert.deepEqual(opened.selectedMap, { new: true })
  assert.deepEqual(opened.exportPreferences, base.exportPreferences)
})

test('approved artwork persists through cloud blob roundtrip without recompositing or changing the editable source', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-art-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = createBlobStore({ rootDir: dir, r2Endpoint: '' })
  const layers = { image: [{ text: '签样' }, { text: '不可见', visible: false }] }
  const approved = await toggleApproval({ ...item, afterUrl: png }, layers, async (src, opts, extra) => {
    assert.equal(src, png)
    assert.equal(visibleLayers(extra.overlayLayers).length, 1)
    return png
  })
  layers.image[0].text = '后续草稿'
  const saved = await store.externalizeWorkspaceBlobs(sanitizeWorkspace({ history: [approved], layersMap: layers }), 'tenant')
  assert.match(saved.history[0].finalSnapshot.afterUrl, /^blob:\/\/tenant\//)
  const workspace = recoverWorkspace(await store.hydrateWorkspaceBlobs(saved))
  const loaded = workspace.history[0]
  assert.equal(resultSource(loaded), png)
  assert.equal(loaded.finalSnapshot.layers[0].text, '签样')
  assert.deepEqual(artworkLayers(loaded, workspace.layersMap), [])
  const unlocked = await toggleApproval(loaded, workspace.layersMap)
  assert.equal(editableLayers(unlocked, workspace.layersMap)[0].text, '后续草稿')
  assert.equal(unlocked.finalSnapshot, undefined)
})

test('snapshot takes precedence over unformatted base, missing or archived previews cannot be delivered', async () => {
  const approved = await toggleApproval(item, {}, async () => png)
  assert.equal(resultSource(approved), png)
  assert.equal(baseSource(approved), item.afterUrl)
  assert.throws(() => assertDeliverable({ ...approved, finalSnapshot: {} }))
  await assert.rejects(toggleApproval({ ...item, archived: true }, {}), /归档/)
  await assert.rejects(toggleApproval(item, {}, async () => 'data:,'), /失败/)
})

test('same-length image edits with identical first and last bytes cannot reuse the wrong blob', async () => {
  const a = `data:image/png;base64,${'A'.repeat(256)}`
  const b = a.slice(0, 140) + 'B' + a.slice(141)
  assert.equal(await imageIdentity(a), fingerprintDataImageUrl(a))
  const map = new Map([[fingerprintDataImageUrl(a), 'blob://a']])
  assert.deepEqual(await deflateKnownServerBlobs({ a, b }, map), { a: 'blob://a', b })
})
