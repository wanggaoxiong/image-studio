import test from 'node:test'
import assert from 'node:assert/strict'
import { visionSettings, visionEndpoint } from '../desktop/lib/vision-config.mjs'

const vault = { masterKey: 'test-only-key-material'.repeat(2) }
const input = {
  action: 'save',
  auth: 'api-key',
  endpoint: 'https://vision.invalid',
  key: 'synthetic-vision-key',
  model: 'plan-test',
  reviewModel: 'review-test',
}
function store() {
  const data = new Map()
  return { data, getMeta: (k) => data.get(k), setMeta: (k, v) => data.set(k, v) }
}

test('vision configuration is sealed, survives restart, and is isolated from image generation', () => {
  const db = store()
  const saved = visionSettings(db, vault, {}).save(input)
  assert.equal(saved.endpoint, 'https://vision.invalid/openai/v1/chat/completions')
  assert.equal('key' in saved, false)
  const [sealed] = db.data.values()
  assert.match(sealed, /^enc:/)
  assert.ok(!sealed.includes(input.key) && !sealed.includes(input.model))
  const vision = visionSettings(db, vault, { AZURE_OPENAI_API_KEY: 'image-only' })
  assert.deepEqual(vision.summary(), saved)
  assert.equal(vision.runtime('storyboard').STUDIO_VISION_MODEL, input.model)
  assert.equal(vision.runtime('review').STUDIO_VISION_MODEL, input.reviewModel)
  assert.equal(vision.runtime('plan').STUDIO_VISION_KEY, input.key)
  const reuse = { ...input, key: '', reviewModel: '', model: 'new-plan' }
  assert.throws(() => vision.save({ ...reuse, endpoint: 'https://other.invalid' }), /重新填写/)
  assert.throws(() => vision.draft({ ...reuse, auth: 'bearer', endpoint: saved.endpoint }), /重新填写/)
  vision.save(reuse)
  assert.equal(vision.runtime('review').STUDIO_VISION_MODEL, 'new-plan')
  assert.equal(vision.runtime('plan').STUDIO_VISION_KEY, input.key)
  assert.deepEqual(vision.save({ action: 'clear' }), { available: false })
  assert.deepEqual(vision.runtime('plan'), {})
  assert.throws(() => vision.save(reuse), /重新填写/)
})

test('environment-managed vision is read-only and does not overwrite the saved settings', () => {
  const db = store()
  const saved = visionSettings(db, vault, {}).save(input)
  const env = { STUDIO_VISION_ENDPOINT: saved.endpoint, STUDIO_VISION_MODEL: 'managed', STUDIO_VISION_KEY: 'env-only' }
  const managed = visionSettings(db, vault, env)
  assert.equal(managed.summary().managed, true)
  assert.equal(managed.runtime('review').STUDIO_VISION_MODEL, 'managed')
  assert.equal(managed.runtime('plan').STUDIO_VISION_AUTH, 'bearer')
  assert.throws(() => managed.save({ action: 'clear' }), { status: 403 })
  assert.throws(() => managed.draft(input), { status: 403 })
  assert.deepEqual(visionSettings(db, vault, {}).summary(), saved)
})

test('vision endpoints accept HTTPS base URLs or full chat routes, not image routes', () => {
  const full = 'https://vision.invalid/v1/chat/completions'
  for (const url of [input.endpoint, `${input.endpoint}/v1/`, full]) assert.equal(visionEndpoint(url, 'bearer'), full)
  for (const url of ['http://vision.invalid', `${full}?key=foo`, `${input.endpoint}/v1/images/generations`])
    assert.throws(() => visionEndpoint(url, 'bearer'), { status: 400 })
})
