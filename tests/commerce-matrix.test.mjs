import test from 'node:test'
import { formatWholeCredits } from '../web/shared/finops-estimator.mjs'
import { jobPreviews } from '../web/shared/job-previews.mjs'
import { orderProducts } from '../web/shared/asset-library.mjs'
import assert from 'node:assert/strict'
import { matrixView } from '../web/shared/commerce-matrix.mjs'

test('Matrix groups by item identity, pages and filters without changing production scope', () => {
  const items = Array.from({ length: 50 }, (_, id) => ({ id, sku: `Run-${id}`, name: '跑鞋', color: id ? '黑' : '白' }))
  const cells = items.map(({ id }) => ({ id, k: 'main', state: id ? 'approved' : 'review' }))
  const hosted = { id: 3, k: 'wear', state: 'uncertain' }
  const missing = { id: 1, k: 'wear', state: 'uncertain' }
  const tasks = [...cells, hosted, missing]
  const view = (filters) => matrixView(items, tasks, filters, [hosted], [cells[0]])
  assert.deepEqual(view({ page: 4 }).rows, items.slice(48))
  assert.equal(view({ query: 'RUN-4' }).total, 11)
  assert.equal(view({ query: '白', page: 3 }).index, 0)
  assert.equal(view({ query: '跑鞋', status: 'complete' }).total, 47)
  assert.deepEqual(view({ status: 'hosted' }).rows, [items[3]])
  assert.deepEqual(view({ status: 'uncertain' }).rows, [items[1]])
  assert.deepEqual(view({ status: 'blocked' }).rows, [items[0]])
  assert.equal(view({ status: 'failed' }).rows.length, 0)
  assert.equal(tasks.length, 52)
  assert.equal(view({}).cells.get(3).get('wear'), hosted)
})

test('A project SKU lookup keeps reused SKU codes and deliveries separate across orders', () => {
  const product = { photos: [{ src: 'preview' }] }
  const rows = ['one', 'two'].map((oid) => ({ oid, pid: 'id', sku: 'A', product, id: oid }))
  rows.push({
    ...rows[1],
    id: 'v',
    links: [
      { number: 2, status: 'returned' },
      { number: 1, status: 'accepted' },
    ],
  })
  const [a, b] = orderProducts({ rows, jobs: [{ oid: 'one', rows: [{ id: 'id', state: 'approved' }] }] })
  assert.equal(a.approved, 1)
  assert.equal(a.lastDelivery, null)
  assert.equal(b.approved, 0)
  assert.equal(b.lastDelivery.status, 'returned')
  assert.deepEqual(b.assets, ['two', 'v'])
})

test('Job thumbnails use project history and past product versions; no guessing or deleted previews', () => {
  const src = 'data:image/png;base64,AA=='
  const preview = jobPreviews({
    history: [{ jobId: 'j', attemptId: 'k', afterUrl: src }],
    trash: [{ jobId: 'discard', afterUrl: src }],
    commerce: {
      items: [],
      orders: [{ items: [{ sku: 'ABC', results: { main: { previous: { src, attempt: 'old' } } } }] }],
    },
  })
  assert.equal(preview({ jobId: 'j' }).src, src)
  assert.match(preview({ idempotencyKey: 'old' }).title, /^ABC/)
  assert.equal(preview({ jobId: 'other', idempotencyKey: 'k' }), undefined)
  assert.equal(preview({ jobId: 'discard' }), undefined)
})

test('Compact points do not round small positive charges to zero', () => {
  assert.equal(formatWholeCredits(0), '0 算力点')
  assert.equal(formatWholeCredits(2500, '点'), '<1 点')
  assert.equal(formatWholeCredits(98567500), '9,857 算力点')
})

test('Scope uses matching SKU IDs across pages, never opens up after unchecking or a status change', () => {
  const items = Array.from({ length: 15 }, (_, id) => ({ id, sku: `item-${id}` }))
  const tasks = items.map(({ id }) => ({ id, state: id ? 'todo' : 'approved', k: 'scene' }))
  const view = (filter) => {
    const { selection } = matrixView(items, tasks, filter, [], [], tasks.slice(1))
    return tasks.filter((t) => !selection || selection.has(t.id))
  }
  assert.deepEqual(view({}), [])
  assert.deepEqual(view({ selected: [0, 14], page: 1 }), [tasks[0], tasks[14]])
  assert.deepEqual(view({ status: 'ready', selected: [0, 14] }), [tasks[14]])
  assert.deepEqual(view({ status: 'failed', selected: [0, 14] }), [])
  assert.equal(matrixView(items.slice(0, 2), tasks.slice(0, 2), {}).whole, true)
  assert.equal(matrixView(items.slice(0, 2), tasks.slice(0, 2), { selected: [] }).whole, false)
})
