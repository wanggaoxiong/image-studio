import test from 'node:test'
import assert from 'node:assert/strict'
import { contactSpan, separateShadow } from '../web/shared/commerce-mask.mjs'
import { alignProduct, comparePatch } from '../web/shared/commerce-inspection.mjs'
import {
  emptyCommerce,
  newItem,
  photoLabels,
  photoFor,
  recipe,
  reviewKey,
  tasks,
  validateCommerce,
  canRecompose,
} from '../web/shared/commerce.mjs'

function item() {
  return newItem(
    'SH-01',
    [{ id: 'reference', src: 'blob://test/reference.jpg', view: 'side', name: 'shoe.jpg' }],
    'shoes',
  )
}

test('Commerce shading / only bilateral detached neutral shadows, never a continuous dark outsole', () => {
  const width = 160,
    h = 80,
    data = new Uint8ClampedArray(width * h * 4)
  const rect = (x0, x1, y0, y1, color) => {
    for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) data.set([...color, 255], 4 * (y * width + x))
  }
  const b = { x: 0, y: 0, width, height: h }
  rect(25, 135, 0, 77, [140, 160, 160])
  rect(25, 135, 77, 80, [25, 25, 25])
  const base = data.slice()
  assert.equal(separateShadow(data, width, b), false)
  assert.ok(data.every((v, i) => v === base[i] || (i % 4 !== 3 && data[i - (i % 4) + 3] === 0)))
  rect(0, 25, 78, 80, [150, 150, 150])
  assert.equal(separateShadow(data, width, b), false)
  rect(135, 160, 78, 80, [125, 125, 125])
  assert.ok(separateShadow(data, width, b))
  assert.ok(data.every((v, i) => v === base[i] || (i % 4 !== 3 && data[i - (i % 4) + 3] === 0)))
  assert.deepEqual(contactSpan(data, width, b), [25 / 160, 135 / 160])
})
test('Commerce recipes / upgrades preserve legacy billed scenes; only edit and wear depend on extra references', () => {
  const p = item(),
    k = 'scene',
    style = 'sun',
    legacy = JSON.stringify(['commerce-1', 'scene', 'shoes', '', 'reference', 'side', 28, null, ['sun', '']])
  delete p.sceneBlend // beta.1
  assert.equal(recipe(p, k, style), legacy)
  p.results.scene = {
    recipe: legacy,
    src: 'blob://test/master.jpg',
    state: 'review',
    attempt: 'a',
    receipt: { jobId: 'bg-23' },
  }
  const c = { ...emptyCommerce(), kinds: ['scene', 'wear', 'main'], style, items: [p] }
  p.ground = 85
  p.removeShadow = false
  p.tolerance = 35
  assert.equal(tasks(c)[0].state, 'stale')
  assert.equal(tasks(c)[0].reuse, true)
  assert.equal(canRecompose(p, k, 'shade'), false)
  p.sceneBlend = 'edit'
  assert.equal(tasks(c)[0].ai, 'edit')
  assert.equal(canRecompose(p, k, style), false)
  const edit = recipe(p, k, style),
    main = reviewKey(c, p, 'main')
  p.look = 'sport'
  assert.equal(recipe(p, k, style), edit)
  p.photos.push({ ...p.photos[0], id: 'second', view: 'back' })
  assert.notEqual(recipe(p, k, style), edit)
  assert.equal(reviewKey(c, p, 'main'), main)
  p.sceneBlend = 'composite'
  p.aiEdge = 2048
  assert.equal(canRecompose(p, k, style), false)
  assert.equal(tasks(c)[0].edge, 2048)
  assert.equal(tasks(c)[1].edge, 2048)
  validateCommerce(c)
  for (const patch of [
    { ground: 95 },
    { aiEdge: 4096 },
    { modelType: 'kid' },
    { look: 'x' },
    { removeShadow: 1 },
    { sceneBlend: 'unknown' },
    { stillBlend: 'bad' },
    { sceneBrief: 'x'.repeat(201) },
  ])
    assert.throws(() => validateCommerce({ ...c, items: [{ ...p, ...patch }] }))
})
test('Commerce direct shots / briefs and modes only invalidate the selected shot', () => {
  const p = item(),
    c = { ...emptyCommerce(), items: [p], kinds: ['still', 'scene', 'wear'] }
  assert.deepEqual(
    tasks(c).map((t) => t.ai),
    ['generate', 'edit', 'edit'],
  )
  const recipes = () => c.kinds.map((k) => recipe(p, k, c.style))
  const original = recipes()
  p.sceneBrief = '跑道，清晨'
  assert.deepEqual(
    recipes().map((r, i) => r === original[i]),
    [true, false, true],
  )
  p.stillBlend = 'edit'
  p.sceneBlend = 'composite'
  assert.deepEqual(
    tasks(c).map((t) => t.ai),
    ['edit', 'generate', 'edit'],
  )
  const plate = recipe(p, 'scene', c.style)
  delete p.sceneBrief
  assert.equal(recipe(p, 'scene', c.style), plate)
  validateCommerce(c)
})
test('Commerce views / missing angles are blocked and explicit angle photos take priority', () => {
  const p = item(),
    c = { ...emptyCommerce(), items: [p], kinds: ['side', 'sole'] }
  assert.equal(tasks(c)[0].issue, '')
  assert.match(tasks(c)[1].issue, /缺少鞋底/)
  p.photos.push({ ...p.photos[0], id: 'actual-sole', view: 'sole' })
  assert.equal(tasks(c)[1].issue, '')
  assert.equal(photoFor(p, 'sole').id, 'actual-sole')
  assert.deepEqual(photoLabels('SHOE-Blue__side.JPG'), { category: 'shoes', view: 'side' })
  assert.deepEqual(photoLabels('候选图-14.jpg'), { category: undefined, view: undefined })
})
test('Commerce inspection / finds a shifted product, refuses a blank frame, flags changed patches', () => {
  const ref = new Uint8ClampedArray(64 * 64 * 4),
    out = new Uint8ClampedArray(128 * 128 * 4).fill(255)
  for (let x = 5; x < 59; x++)
    for (let y = 14; y < 50; y++) {
      ref.set([10, 160, 90, 255], 4 * (x + y * 64))
      out.set([10, 160, 90, 255], 4 * (x + 26 + (y + 48) * 128))
    }
  const fit = alignProduct(ref, out)
  assert.ok(fit)
  assert.ok(Math.abs(fit.left - 26 / 128) < 0.04)
  assert.ok(Math.abs(fit.top - 48 / 128) < 0.04)
  assert.equal(alignProduct(ref, out.fill(255)), null)
  assert.equal(comparePatch(ref, ref).changed, 0)
  assert.equal(
    comparePatch(
      ref,
      ref.map((v) => 255 - v),
    ).changed,
    100,
  )
  assert.equal(comparePatch(ref.fill(0), ref), null)
})
