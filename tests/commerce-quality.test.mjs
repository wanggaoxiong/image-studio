import { shotPrompt, referencePhotos } from '../web/shared/commerce-prompts.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cutoutTolerance,
  whiteSweep,
  unmatteWhite,
  removeBackdrop,
  contactSpan,
  separateShadow,
} from '../web/shared/commerce-mask.mjs'
import { alignProduct, comparePatch } from '../web/shared/commerce-inspection.mjs'
import {
  emptyCommerce,
  newItem,
  processLabel,
  productionModes,
  directUpgrade,
  shots,
  selectedMode,
  recoverCommerce,
  beginAttempt,
  deliverySpecs,
  defaultRules,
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
  delete p.mainBlend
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
    ['edit', 'edit', 'edit'],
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

test('White sweep preserves connected pale laces, defringes white edges, respects explicit tolerance and masks', () => {
  const w = 80,
    h = 60,
    pixels = new Uint8ClampedArray(w * h * 4).fill(255)
  const at = (x, y) => 4 * (x + w * y)
  for (let y = 25; y < 52; y++) for (let x = 8; x < 72; x++) pixels.set([95, 115, 105, 255], at(x, y))
  for (let y = 16; y < 25; y++) for (let x = 25; x < 44; x++) pixels.set([241, 239, 237, 255], at(x, y))
  pixels.set([224, 226, 226, 255], at(7, 35))
  const bright = whiteSweep(pixels, w, h)
  assert.equal(bright, true)
  const manual = pixels.slice(),
    p = item()
  removeBackdrop(manual, w, h, cutoutTolerance({ ...p, protectLight: false }, bright))
  assert.equal(manual[at(35, 19) + 3], 0)
  removeBackdrop(pixels, w, h, cutoutTolerance(p, bright))
  unmatteWhite(pixels, w, h)
  assert.equal(pixels[at(35, 19) + 3], 255)
  assert.equal(pixels[at(35, 15) + 3], 0)
  assert.ok(pixels[at(7, 35) + 3] < 255 && pixels[at(7, 35)] < 224)
  assert.equal(cutoutTolerance(p, false), 28)
  assert.equal(cutoutTolerance({ ...p, tolerance: 4 }, true), 4)
  const mask = pixels.slice()
  assert.equal(whiteSweep(mask, w, h), false)
  assert.equal(removeBackdrop(mask, w, h, 28), 'alpha')
  assert.deepEqual(mask, pixels)
})

test('Shoe floor: preserve the curved rim, remove disconnected JPEG tails and neutral highlight trapped under shoe', () => {
  const w = 320,
    h = 140,
    data = new Uint8ClampedArray(4 * w * h)
  const pixel = (x, y) => 4 * (x + y * w)
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      const light = y < 120 ? 213 : x >= 100 && x < 220 ? 24 : y < 136 ? null : 156
      if (light != null) data.set([light, light, light, 255], pixel(x, y))
    }
  }
  for (let x = 84; x < 100; x++)
    for (let y = 120; y < 136; y++) {
      const value = y === 134 ? 26 : y === 135 ? 248 : 200
      data.set([value, value, value, 255], pixel(x, y))
    }
  data.set([207, 200, 189, 255], pixel(35, 139))
  assert.equal(separateShadow(data, w, { x: 0, y: 0, width: w, height: h }), true)
  for (const x of [0, 35, 79, 91, 254, 314]) assert.equal(data[pixel(x, 139) + 3], 0)
  assert.equal(data[pixel(91, 135) + 3], 0)
  assert.ok(data[pixel(91, 134) + 3] > 128)
  assert.equal(data[pixel(140, 139) + 3], 255)
})

test('Studio modes preserve original provenance, direct main has its own review gate, recipe and AI delivery', () => {
  const p = item()
  delete p.stillBlend
  const c = { ...emptyCommerce(), items: [p], kinds: ['main', 'still', 'scene', 'wear', 'alpha'] }
  assert.equal(tasks(c)[1].ai, 'generate')
  const old = { src: 'blob://w/prior.jpg', processing: 'composite' }
  Object.assign(p, productionModes.professional)
  assert.equal(selectedMode(p), 'professional')
  assert.equal(processLabel(p, 'still', old), 'AI 背景＋原图合成')
  assert.equal(processLabel(p, 'still'), 'AI 直出')
  assert.equal(tasks(c)[0].ai, 'edit')
  assert.equal(tasks(c)[4].ai, 'edit')
  const key = recipe(p, 'main', 'sun')
  p.tolerance = 51
  assert.equal(recipe(p, 'main', 'cloud'), key)
  const prompt = shotPrompt(p, 'main', 'red floor', p.photos)
  assert.match(prompt, /浅色鞋带/)
  assert.match(prompt, /纯白/)
  assert.doesNotMatch(prompt, /red floor/)
  const rules = defaultRules()
  rules.targets.shopify.format = 'png'
  assert.equal(deliverySpecs(p, 'main', ['shopify'], rules)[0].format, 'jpeg')
  const pending = beginAttempt(c, p.id, 'main', 'new')
  recoverCommerce(pending)
  validateCommerce(pending)
  assert.equal(pending.items[0].results.main.state, 'uncertain')
  p.results.main = {
    src: 'blob://w/main.jpg',
    attempt: 'id',
    state: 'approved',
    recipe: key,
    reviewKey: reviewKey(c, p, 'main'),
    processing: 'edit',
  }
  assert.equal(tasks(c)[0].state, 'review')
  p.results.main.verified = true
  assert.equal(tasks(c)[0].state, 'approved')
  Object.assign(p, productionModes.economy)
  assert.deepEqual(
    tasks(c)
      .filter((t) => t.paused)
      .map((t) => t.k),
    ['still', 'scene', 'wear'],
  )
  assert.equal(tasks(c)[0].state, 'stale')
  assert.equal(deliverySpecs(p, 'main', ['shopify'], rules)[0].format, 'png')
  for (const patch of [{ mainBlend: 'invalid' }, { localOnly: 1 }, { protectLight: 'no' }])
    assert.throws(() => validateCommerce({ ...c, items: [{ ...p, ...patch }] }))
})

test('AI suite: all slots use reference editing, honor the actual angle and reject missing product facts', () => {
  const p = item(),
    c = { ...emptyCommerce(), items: [p], kinds: Object.keys(shots) }
  assert.equal(selectedMode(p), 'professional')
  assert.ok(tasks(c).every((t) => t.ai === 'edit'))
  assert.match(tasks(c).find((t) => t.k === 'feature').issue, /卖点/)
  assert.match(tasks(c).find((t) => t.k === 'sole').issue, /实拍/)
  p.feature = '轻量设计'
  p.photos.push({ ...p.photos[0], id: 'close', view: 'detail' }, { ...p.photos[0], id: 'bottom', view: 'sole' })
  for (const k of ['detail', 'sole']) {
    const single = referencePhotos(p, { model: { model: 'single-image' } }, k)
    assert.equal(single.length, 1)
    assert.equal(single[0].view, k)
    const multi = referencePhotos(p, { model: { model: 'gpt-image-2.6-flare' } }, k)
    assert.equal(multi[0].view, k)
    assert.equal(new Set(multi).size, 3)
    assert.equal(p.photos[0].view, 'side')
  }
  assert.match(shotPrompt(p, 'feature', 'studio', p.photos), /轻量设计/)
  assert.match(shotPrompt(p, 'detail', 'studio', p.photos), /微距/)
  const alpha = shotPrompt(p, 'alpha', 'red floor', p.photos)
  assert.match(alpha, /Alpha/)
  assert.doesNotMatch(alpha, /red floor/)
  for (const k of c.kinds) {
    assert.match(shotPrompt(p, k, 'studio', p.photos), /海报标题/)
    if (k !== 'wear') assert.throws(() => validateCommerce({ ...c, items: [{ ...p, [k + 'Blend']: 'invalid' }] }))
    assert.throws(() => validateCommerce({ ...c, items: [{ ...p, [k + 'Brief']: 'x'.repeat(201) }] }))
  }
})

test('Poster upgrade queues only the two failed local cutouts and center crop, not completed AI shots', () => {
  const p = item(),
    c = { ...emptyCommerce(), items: [p], kinds: ['main', 'alpha', 'detail', 'still', 'scene', 'wear'] }
  for (const k of ['main', 'alpha', 'detail']) delete p[k + 'Blend']
  for (const k of c.kinds)
    p.results[k] = {
      attempt: k,
      recipe: recipe(p, k, c.style),
      ...(['main', 'alpha'].includes(k)
        ? { state: 'failed' }
        : {
            state: 'review',
            src: 'blob://w/photo.jpg',
            processing: k === 'detail' ? 'local' : k === 'wear' ? 'wear' : 'edit',
          }),
    }
  const before = structuredClone(p.results)
  const keys = directUpgrade(p, c.kinds)
  assert.deepEqual(keys, ['main', 'alpha', 'detail'])
  for (const k of keys) p[k + 'Blend'] = 'edit'
  validateCommerce(c)
  assert.deepEqual(p.results, before)
  assert.deepEqual(
    tasks(c).map((t) => t.state),
    ['todo', 'todo', 'stale', 'review', 'review', 'review'],
  )
  assert.ok(tasks(c).every((t) => t.ai === 'edit'))
  p.detailBlend = 'local'
  p.results.detail.state = 'approved'
  assert.deepEqual(directUpgrade(p, c.kinds), [])
})

test('Shoe hero routes by business angle even when the action/sole photo was first; legacy decisions survive', () => {
  const p = item(),
    c = { ...emptyCommerce(), kinds: ['main', 'still', 'wear'], items: [p] },
    side = p.photos[0]
  const sole = { ...side, id: 'runner', view: 'sole' },
    front = { ...side, id: 'front', view: 'front' }
  p.photos = [sole, side]
  for (const photos of [
    [sole, side],
    [side, sole],
  ]) {
    const sku = { ...p, photos }
    for (const k of ['main', 'still', 'alpha', 'scene', 'wear']) {
      assert.equal(photoFor(sku, k), side)
      assert.equal(referencePhotos(sku, { model: { model: 'single-image' } }, k)[0], side)
    }
    const refs = referencePhotos(sku, { model: { model: 'gpt-image-2.6-flare' } }, 'main')
    assert.deepEqual(refs, [side, sole])
    assert.match(shotPrompt(sku, 'main', '', refs), /图1：侧面.*图2：鞋底/)
    assert.match(shotPrompt(sku, 'main', '', refs), /禁止以鞋底/)
    assert.equal(photoFor(sku, 'sole'), sole)
  }
  for (const k of c.kinds) {
    const fields = JSON.parse(recipe(p, k, c.style))
    fields[4] = sole.id
    fields[5] = sole.view
    const legacy = JSON.stringify(fields)
    p.results[k] = {
      attempt: 'old',
      recipe: legacy,
      state: 'approved',
      verified: true,
      reviewKey: JSON.stringify([p.sku, p.name, legacy]),
      src: 'blob://test/old.jpg',
      sourceId: sole.id,
    }
  }
  validateCommerce(c)
  assert.ok(tasks(c).every((t) => t.state === 'approved'))
  assert.equal(JSON.parse(beginAttempt(c, p.id, 'main', 'retry').items[0].results.main.recipe)[4], side.id)
  p.primaryRefs = { main: side.id }
  assert.deepEqual(
    tasks(c).map((t) => t.state),
    ['stale', 'approved', 'approved'],
  )
  p.primaryRefs = { main: sole.id }
  assert.throws(() => validateCommerce(c))
  p.primaryRefs = {}
  p.photos.push(front)
  assert.ok(tasks(c).every((t) => t.state === 'stale'))
  p.primaryRefs = { main: front.id }
  assert.equal(photoFor(p, 'main'), front)
  assert.equal(photoFor(p, 'still'), side)
  assert.equal(photoFor({ ...p, category: 'apparel' }, 'still'), front)
  for (const view of ['sole', 'detail', 'action']) {
    const row = { ...p, primaryRefs: {}, photos: [{ ...sole, view }] }
    assert.match(tasks({ ...c, items: [row] })[0].issue, /完整商品/)
  }
})

test('Still, lifestyle and try-on have distinct scene contracts and independent designs', () => {
  const p = item(),
    c = { ...emptyCommerce(), kinds: ['still', 'scene', 'wear'], items: [p] }
  const prompt = (k) => shotPrompt(p, k, c.style, p.photos)
  assert.match(prompt('still'), /户外细纹石面/)
  assert.match(prompt('still'), /单鞋独立展示/)
  assert.match(prompt('scene'), /使用地点和尺度/)
  assert.match(prompt('wear'), /必须由成年模特穿戴/)
  const before = c.kinds.map((k) => recipe(p, k, c.style))
  p.stillDesign = 'studio'
  assert.match(prompt('still'), /无缝哑光影棚/)
  assert.notEqual(recipe(p, 'still', c.style), before[0])
  assert.equal(recipe(p, 'scene', c.style), before[1])
  p.sceneDesign = 'track'
  assert.notEqual(recipe(p, 'scene', c.style), before[1])
  assert.equal(recipe(p, 'wear', c.style), before[2])
  assert.match(prompt('scene'), /田径场跑道/)
  p.stillBlend = 'composite'
  p.stillDesign = 'graphic'
  assert.match(shotPrompt(p, 'still', c.style, []), /建筑光影/)
  validateCommerce(c)
  p.stillDesign = 'track'
  assert.throws(() => validateCommerce(c))
})

test('Existing wear directions do not leak into empty lifestyle sets and library numbers remap to shot order', () => {
  const p = item()
  p.photos.unshift({ ...p.photos[0], id: 'running', view: 'sole' })
  p.sceneBrief = '街角全身照。模特穿运动裤，侧向迈步。'
  p.stillBrief = '沿用图2可见的材质与配色。'
  const original = structuredClone(p)
  for (const model of ['single-image', 'gpt-image-2.6-flare']) {
    const prompt = (k) => shotPrompt(p, k, '', referencePhotos(p, { model: { model } }, k))
    assert.doesNotMatch(prompt('scene'), /全身照|侧向迈步/)
    assert.match(prompt('still'), /沿用图1可见的材质/)
  }
  assert.deepEqual(p, original)
})
