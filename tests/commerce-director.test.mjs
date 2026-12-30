import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adviseCommerce } from '../desktop/lib/commerce-director.mjs'
import { reviewGroups, reviewRows } from '../web/shared/commerce-review.mjs'
import { nextReview, beginAttempt, emptyCommerce, newItem, validateCommerce, tasks } from '../web/shared/commerce.mjs'
const image = 'data:image/jpeg;base64,/9j/AA=='
const input = { mode: 'review', description: '核对轮廓', images: [image, image] }
const env = {
  STUDIO_VISION_KEY: 'test-only',
  STUDIO_VISION_MODEL: 'director',
  STUDIO_VISION_ENDPOINT: 'https://vision.invalid/v1/chat/completions',
}
const reply = (data) => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] })
test('Director diagnoses an incorrect endpoint without exposing upstream details', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('private provider details', { status: 404 }))
  await assert.rejects(
    adviseCommerce(input, env),
    (error) => error.status === 502 && /404.*Endpoint/.test(error.message) && !error.message.includes('private'),
  )
})
test('Director accepts only bounded advice, distinct reference/candidate messages, no approval or feature mutation', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url: String(url), options })
    return reply({
      summary: '建议核对',
      evidence: '鞋底区域模糊',
      brief: '保持外底颜色',
      feature: '中底双色',
      approved: true,
      model: 'other',
    })
  })
  const answer = await adviseCommerce({ ...input, endpoint: 'https://untrusted.invalid' }, env)
  assert.deepEqual(answer, {
    verdict: 'check',
    summary: '建议核对',
    evidence: '鞋底区域模糊',
    brief: '保持外底颜色',
    feature: '',
  })
  const request = requests[0]
  assert.equal(request.url, env.STUDIO_VISION_ENDPOINT)
  assert.equal(request.options.redirect, 'error')
  const sent = JSON.parse(request.options.body)
  assert.equal(sent.model, 'director')
  assert.deepEqual(
    sent.messages[1].content.map((p) => p.type),
    ['text', 'image_url', 'image_url'],
  )
  assert.ok(!request.options.body.includes(env.STUDIO_VISION_KEY))
  const plan = await adviseCommerce({ ...input, mode: 'plan', images: [image] }, env)
  assert.equal(plan.feature, '中底双色')
  assert.equal(requests.length, 2)
})
test('Director does not fall back to the image endpoint or retry invalid requests and upstream failures', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    if (calls === 1) return reply({ summary: 'ok', evidence: 'ok', brief: 'a'.repeat(201) })
    throw Error('test-only')
  })
  await assert.rejects(adviseCommerce(input, {}), { status: 503 })
  for (const patch of [
    { mode: 'other' },
    { images: [image] },
    { images: [image, 'https://images.invalid/x'] },
    { mode: 'plan', images: Array(9).fill(image) },
    { mode: 'review', images: Array(10).fill(image) },
  ])
    await assert.rejects(adviseCommerce({ ...input, ...patch }, env), { status: 400 })
  assert.equal(calls, 0)
  await assert.rejects(adviseCommerce(input, env), { status: 422 })
  await assert.rejects(adviseCommerce(input, env), (e) => e.status === 502 && !e.message.includes('test-only'))
  assert.equal(calls, 2)
})
test('Review navigation stays within SKU and batch, preserving unassigned historical slots', () => {
  const list = [
    { id: 'one', sku: 'A', k: 'main', state: 'review', batchId: 'x' },
    { id: 'one', sku: 'A', k: 'scene', state: 'review', batchId: 'y' },
    { id: 'two', sku: 'B', k: 'wear', state: 'review', batchId: 'x' },
    { id: 'two', sku: 'B', k: 'main', state: 'failed' },
  ]
  assert.equal(reviewGroups(list, 'x').length, 2)
  assert.equal(reviewGroups(list)[1].issue, 1)
  assert.equal(nextReview(reviewRows(list, 'one', 'x'), list[0]), undefined)
  assert.equal(nextReview(reviewRows(list, 'one'), list[0]), list[1])
  assert.deepEqual(reviewRows(list, 'two', 'legacy', 'issue'), [list[3]])
  const p = newItem('A', [{ id: 'a', name: 'a.png', src: 'blob://w/a.png', view: 'front' }])
  const c = beginAttempt({ ...emptyCommerce(), items: [p] }, p.id, 'main', 'request1', 'x')
  validateCommerce(c)
  assert.equal(tasks(c)[0].batchId, 'x')
  c.items[0].results.main.batchId = {}
  assert.throws(() => validateCommerce(c))
})

const storyboard = {
  summary: '运动风格',
  category: 'shoes',
  evidence: '侧标可见',
  feature: '撞色设计',
  frames: [{ kind: 'wear', purpose: '演示上脚', brief: '保留双色鞋底' }],
}
test('Storyboard validates output shape, allowed slots and safety before presenting model suggestions', async (t) => {
  let answer = storyboard
  t.mock.method(globalThis, 'fetch', async () => reply({ ...answer, approved: true, model: 'override' }))
  const plan = () => adviseCommerce({ ...input, mode: 'storyboard' }, env)
  assert.deepEqual(await plan(), storyboard)
  for (const frames of [
    [],
    [null],
    [...storyboard.frames, ...storyboard.frames],
    ['oops'],
    [{ ...storyboard.frames[0], kind: 'constructor' }],
    [{ ...storyboard.frames[0], reference: 3 }],
    [{ ...storyboard.frames[0], kind: 'still', design: 'city' }],
    [{ ...storyboard.frames[0], brief: 'a'.repeat(201) }],
    [{ ...storyboard.frames[0], brief: '博彩充值官网' }],
  ]) {
    answer = { ...storyboard, frames }
    await assert.rejects(plan(), { status: 422 })
  }
})

test('Multi-view comparison: the last image is the candidate; a wrong angle overrides a clear summary', async (t) => {
  let sent,
    answer = {
      summary: '需调整',
      evidence: '成图仅有外底',
      brief: '以侧面全貌重拍',
      verdict: 'clear',
      criteria: { view: 'fix', structure: 'clear', detail: 'check' },
    }
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    sent = JSON.parse(options.body)
    return reply(answer)
  })
  const images = [image, image.replace('AA==', 'AQ=='), image.replace('AA==', 'Ag==')]
  const result = await adviseCommerce({ ...input, images }, env)
  assert.equal(result.verdict, 'fix')
  assert.deepEqual(result.criteria, answer.criteria)
  assert.match(sent.messages[0].content, /图3才是待审成图/)
  assert.match(sent.messages[0].content, /静物或生活场景出现模特/)
  assert.deepEqual(
    sent.messages[1].content.slice(1).map((v) => v.image_url.url),
    images,
  )
  delete answer.criteria
  assert.equal((await adviseCommerce({ ...input, images: Array(9).fill(image) }, env)).verdict, 'check')
  answer = {
    ...storyboard,
    video: '另拍落地动作',
    frames: [{ ...storyboard.frames[0], kind: 'still', reference: 8, design: 'outdoor' }],
  }
  assert.deepEqual(await adviseCommerce({ ...input, mode: 'storyboard', images: Array(8).fill(image) }, env), answer)
})
test('Asset intelligence: only validated tags and search conditions; zero images for search', async (t) => {
  const payloads = []
  let answer = { tags: ['绿色', '侧面', '绿色'], approved: true }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    payloads.push(JSON.parse(options.body))
    return reply(answer)
  })
  assert.deepEqual(await adviseCommerce({ mode: 'tags', images: [image], description: '识别' }, env), {
    tags: ['绿色', '侧面'],
  })
  const search = { mode: 'search', images: [], description: '找出已经定稿的绿色图片' }
  answer = { tags: ['绿色'], filter: 'approved', unsafe: 'anything' }
  assert.deepEqual(await adviseCommerce(search, env), { tags: ['绿色'], filter: 'approved' })
  assert.deepEqual(payloads[1].messages[1].content, [{ type: 'text', text: search.description }])
  await assert.rejects(adviseCommerce({ ...search, images: [image] }, env), { status: 400 })
  answer.filter = 'trash'
  await assert.rejects(adviseCommerce(search, env), { status: 422 })
  answer = { tags: ['x'.repeat(41)] }
  await assert.rejects(adviseCommerce({ mode: 'tags', images: [image], description: '识别' }, env), { status: 422 })
  assert.equal(payloads.length, 4)
})
