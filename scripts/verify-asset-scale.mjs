// Repeatable metadata-only smoke test. No real projects, images, providers or network.
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { buildLibrary, searchAssets, projectHits } from '../web/shared/asset-library.mjs'

const count = 100_000
const history = Array.from({ length: count }, (_, i) => ({
  id: `editor-${i}`,
  filename: `sku-${i}.jpg`,
  prompt: `系列 ${i % 50} · ${i % 2 ? '户外' : '棚拍'}`,
  starred: i % 10 === 0,
  archived: i % 10 === 1,
  parameters: { model: `model-${i % 4}` },
  afterUrl: { __studioWebAsset: `asset_${i}` },
}))
const start = performance.now()
const { rows } = buildLibrary({ history })
const built = performance.now()
assert.equal(rows.length, count)
assert.equal(searchAssets(rows, 'all').length, 90_000)
assert.equal(searchAssets(rows, 'archived', '户外').length, 10_000)
assert.equal(searchAssets(rows, 'approved', '户外').length, 0)
const durations = []
for (let i = 0; i < 25; i++) {
  const t = performance.now()
  const hits = searchAssets(rows, 'all', `sku-${count - 1 - i}.jpg`)
  durations.push(performance.now() - t)
  assert.equal(hits.length, 1)
}
assert.equal(projectHits({ history }, '系列').length, 20)
durations.sort((a, b) => a - b)
console.log(
  JSON.stringify(
    {
      scope: 'synthetic metadata only; excludes media loading, disk, network and browser rendering',
      count,
      node: process.version,
      buildMs: +(built - start).toFixed(2),
      medianQueryMs: +durations[12].toFixed(2),
      p95QueryMs: +durations[23].toFixed(2),
    },
    null,
    2,
  ),
)
