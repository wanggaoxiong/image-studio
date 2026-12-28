import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyBoard, currentAdvice, withAdvice, reviewCandidates, runAudit } from '../web/shared/commerce-direction.mjs'
import { reviewRows, reviewGroups } from '../web/shared/commerce-review.mjs'
import {
  beginAttempt,
  emptyCommerce,
  newItem,
  validateCommerce,
  tasks,
  goals,
  recipe,
  reviewKey,
  approved,
} from '../web/shared/commerce.mjs'
import { shotPrompt } from '../web/shared/commerce-prompts.mjs'
const item = (sku) => newItem(sku, [{ id: 'photo', name: 'authentic.png', view: 'side', src: 'blob://w/a.png' }])
const order = () => ({ ...emptyCommerce(), items: [item('A'), item('B')] })
const board = {
  category: 'shoes',
  goal: goals[1],
  intent: '通勤',
  feature: '撞色设计',
  source: 'vision',
  summary: '展示外底',
  evidence: '图 1',
  frames: [
    { kind: 'wear', brief: '光线柔和' },
    { kind: 'feature', brief: '左上留白' },
  ],
}
function finish(c, p, k, state = 'review') {
  p.results[k] = {
    attempt: 'a_' + k,
    src: 'blob://w/result.png',
    state,
    recipe: recipe(p, k, c.style),
    verified: state === 'approved',
    reviewKey: reviewKey(c, p, k),
  }
}
test('Per-SKU storyboard isolates the other product, and new kinds reach the production prompt', () => {
  const c = order(),
    [p, b] = c.items
  assert.throws(() => applyBoard(c, p.id, board), /卖点/)
  const next = applyBoard(c, p.id, { ...board, confirmed: true })
  const [a, other] = next.items
  assert.equal(other, b)
  assert.equal(p.feature, '')
  assert.equal(p.category, 'goods')
  assert.deepEqual(
    tasks(next, [a]).map((t) => t.k),
    ['wear', 'feature'],
  )
  assert.deepEqual(tasks(next, [b]), tasks(c, [b]))
  assert.match(shotPrompt(a, 'wear', c.style, a.photos), /光线柔和/)
  assert.match(shotPrompt(a, 'feature', c.style, a.photos), /撞色设计/)
  validateCommerce(JSON.parse(JSON.stringify(next)))
  for (const patch of [
    { shotKinds: [] },
    { shotKinds: ['wear', 'wear'] },
    { direction: { ...a.direction, goal: 'invalid' } },
  ])
    assert.throws(() => validateCommerce({ ...next, items: [{ ...a, ...patch }] }))
  for (const kind of ['sole', 'constructor', 'back'])
    assert.throws(() => applyBoard(c, p.id, { ...board, frames: [{ kind, brief: '拍摄' }] }))
})
test('No changed category, removed approvals, in-flight writes or replacement of produced shots', () => {
  const c = order(),
    p = c.items[0]
  p.category = 'shoes'
  p.feature = '登记卖点'
  p.detailBrief = '保留'
  finish(c, p, 'main', 'approved')
  const next = applyBoard(c, p.id, { ...board, confirmed: true })
  assert.equal(next.items[0].feature, '登记卖点')
  assert.equal(next.items[0].detailBrief, '保留')
  assert.ok(approved(next, next.items[0], 'main'))
  assert.deepEqual(next.items[0].shotKinds, ['wear', 'feature', 'main', 'detail'])
  assert.throws(() => applyBoard(c, p.id, { ...board, category: 'apparel' }))
  assert.throws(() => applyBoard(c, p.id, { ...board, frames: [{ kind: 'main', brief: '替换' }] }))
  assert.throws(() => applyBoard(beginAttempt(c, p.id, 'detail', 'pending'), p.id, board))
})
const advice = {
  summary: '复核',
  evidence: '边缘模糊',
  brief: '还原边缘',
  verdict: 'fix',
  verified: true,
  state: 'approved',
}
test('Review cache is tied to the result and criteria and cannot approve, survive a new attempt, or replace other SKUs', () => {
  const c = order(),
    p = c.items[0]
  finish(c, p, 'main')
  finish(c, p, 'detail', 'approved')
  assert.throws(() => withAdvice(c, p.id, 'main', 'other', advice))
  const next = withAdvice(c, p.id, 'main', 'a_main', advice),
    updated = next.items[0]
  validateCommerce(next)
  assert.equal(updated.results.main.state, 'review')
  assert.equal(updated.results.main.verified, false)
  assert.equal(currentAdvice(next, updated, 'main').verdict, 'fix')
  assert.equal(reviewCandidates(next, tasks(next)).length, 0)
  assert.equal(currentAdvice({ ...next, platforms: ['amazon'] }, updated, 'main'), null)
  assert.equal(currentAdvice(next, { ...updated, mainBrief: '改动' }, 'main'), null)
  const newer = beginAttempt(next, p.id, 'main', 'new')
  assert.equal(currentAdvice(newer, newer.items[0], 'main'), null)
  validateCommerce(newer)
  updated.results.main.advice.verdict = 'approve'
  assert.throws(() => validateCommerce(next))
})
test('Audits checkpoint before dispatch, stop on failure or cancellation, and omit saved or local-only items on resume', async () => {
  const c = order()
  for (const p of c.items) for (const k of c.kinds) finish(c, p, k)
  c.items[1].localOnly = true
  let calls = 0,
    last = c
  const io = {
    ask: async () => {
      calls++
      return advice
    },
    save: async (value) => {
      last = value
    },
    stopped: () => false,
    progress: () => {},
  }
  const eligible = reviewCandidates(c, tasks(c))
  assert.equal(eligible.length, 3)
  await assert.rejects(runAudit(c, [...eligible, ...eligible], io))
  assert.equal(calls, 0)
  assert.equal(await runAudit(c, eligible, { ...io, stopped: () => calls === 1 }), 1)
  const todo = reviewCandidates(last, tasks(last))
  assert.deepEqual(
    todo.map((t) => t.k),
    ['alpha', 'detail'],
  )
  await assert.rejects(
    runAudit(last, todo, {
      ...io,
      save: async () => {
        throw Error('conflict')
      },
    }),
    /conflict/,
  )
  assert.equal(calls, 2)
  const flagged = eligible.map((t, i) => ({ ...t, verdict: ['clear', 'fix', 'check'][i] }))
  assert.equal(reviewRows(flagged, '', '', 'flagged').length, 2)
  assert.equal(reviewGroups(flagged)[0].flagged, 2)
})

test('Adopting a board binds only matching designs and actual reference IDs; optional video is not a job', () => {
  const c = order(),
    p = c.items[0]
  p.photos.unshift({ ...p.photos[0], id: 'runner', view: 'sole' })
  const frame = { kind: 'still', design: 'outdoor', refId: 'photo', brief: '低机位侧面单鞋' }
  const next = applyBoard(c, p.id, {
    ...board,
    video: '跟拍落地动作',
    frames: [frame, { kind: 'scene', design: 'city', brief: '路面反光，无模特' }],
  })
  const saved = JSON.parse(JSON.stringify(next))
  validateCommerce(saved)
  assert.equal(saved.items[0].stillDesign, 'outdoor')
  assert.equal(saved.items[0].sceneDesign, 'city')
  assert.equal(saved.items[0].primaryRefs.still, 'photo')
  assert.equal(saved.items[0].direction.video, '跟拍落地动作')
  assert.deepEqual(saved.items[0].shotKinds, ['still', 'scene'])
  assert.deepEqual(saved.items[1], c.items[1])
  for (const patch of [{ refId: 'runner' }, { refId: 'unknown' }, { design: 'city' }, { brief: '模特穿运动服迈步' }])
    assert.throws(() => applyBoard(c, p.id, { ...board, frames: [{ ...frame, ...patch }] }))
})
