import test from 'node:test'
import assert from 'node:assert/strict'
import { buildLibrary, searchAssets, tagAssets, projectHits } from '../web/shared/asset-library.mjs'
import { sanitizeWorkspace } from '../web/shared/project-schema.mjs'
import { emptyCommerce, newItem } from '../web/shared/commerce.mjs'
const img = 'data:image/png;base64,AAAA'
const p = newItem('RUN-01', [{ id: 'side', view: 'side', name: 'IMG.jpg', src: img }], 'shoes')
p.color = '薄荷绿'
const ws = {
  commerce: { ...emptyCommerce(), items: [p] },
  history: [{ id: 'edit1', prompt: 'case-sensitive-secret', afterUrl: img, filename: '试拍' }],
  trash: [{ id: 'delete', filename: '待删' }],
}
test('asset filters, tag additions and removals survive project round-trip', () => {
  const { rows } = buildLibrary(ws)
  assert.equal(searchAssets(rows).length, 2)
  assert.equal(searchAssets(rows, 'trash').length, 1)
  const ids = searchAssets(rows, 'all', 'run-01 薄荷绿').map((r) => r.id)
  assert.equal(ids.length, 1)
  const assetLibrary = tagAssets({}, ids, '跑步，春季,跑步')
  const saved = sanitizeWorkspace({ ...ws, assetLibrary })
  assert.deepEqual(searchAssets(buildLibrary(saved).rows, 'source', '春季')[0].tags, ['跑步', '春季'])
  assert.deepEqual(tagAssets(assetLibrary, ids, '跑步', true).tags[ids[0]], ['春季'])
  assert.throws(() => sanitizeWorkspace({ assetLibrary: { tags: { __bad: [] } } }), /标签/)
  assert.throws(() => tagAssets({}, ids, 'a'.repeat(41)), /标签/)
})
test('cross-project hits omit media, prompts, trash and credentials', () => {
  const hits = projectHits(ws, 'CASE-SENSITIVE')
  assert.equal(hits.length, 1)
  assert.ok(!JSON.stringify(hits).includes('secret'))
  assert.ok(!JSON.stringify(hits).includes(img))
  assert.equal(projectHits(ws, '待删').length, 0)
})
