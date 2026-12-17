import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canonicalModel, getModelCapabilities, validateSize, validateImageOptions,
  fitDimensions, isExperimentalSize,
} from '../web/shared/model-capabilities.mjs'

for (const model of ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst','gpt-image-2.6-flare','gpt-image-2.6-sunburst']) {
  test(`${model}: transparent + all quality levels`, () => {
    const caps = getModelCapabilities(model)
    assert.equal(caps.transparent, true)
    assert.equal(caps.customSize, true)
    for (const quality of ['auto', 'low', 'medium', 'high', 'xhigh', 'max']) {
      assert.equal(validateImageOptions(model, { size: '3840x2160', quality, background: 'transparent' }), '')
    }
    assert.equal(canonicalModel(`${model}-2026-09-08`), model)
  })
}
test('custom dimension boundaries are complete', () => {
  for (const size of ['1024x1024', '1536x864', '3840x2160', '2160x3840', '1024x640', 'auto']) {
    assert.equal(validateSize('gpt-image-2.5-flare', size), '', size)
  }
  for (const size of ['3840x3840', '4096x2048', '1025x1024', '0x1024', '256x256', '3840x1024', 'x1024', 'NaNx1024']) {
    assert.notEqual(validateSize('gpt-image-2.5-flare', size), '', size)
  }
})
test('legacy and unknown model gates stay conservative', () => {
  assert.equal(canonicalModel('  gpt-image-2  '), 'gpt-image-2')
  assert.equal(canonicalModel('   '), '')
  assert.equal(getModelCapabilities('gpt-image-2').transparent, false)
  assert.equal(getModelCapabilities('gpt-image-1.5').customSize, false)
  assert.equal(getModelCapabilities('gpt-image-1.5').transparent, true)
  assert.equal(getModelCapabilities('my-azure-deployment').known, false)
  assert.notEqual(validateImageOptions('gpt-image-2', { quality: 'max' }), '')
  assert.notEqual(validateImageOptions('gpt-image-2', { background: 'transparent' }), '')
  assert.equal(canonicalModel('gpt-image-2.5-flare-unverified'), '')
})
test('all advertised presets meet the same server constraints', () => {
  for (const model of ['gpt-image-1.5', 'gpt-image-2', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst']) {
    for (const size of getModelCapabilities(model).sizes) assert.equal(validateSize(model, size), '', `${model}: ${size}`)
  }
})
test('fit original always proposes a valid size, even for tiny/extreme images', () => {
  for (const [w, h] of [[1, 1], [10000, 50], [50, 10000], [4000, 4000], [1537, 861], [0, 0]]) {
    const fitted = fitDimensions(w, h)
    assert.equal(validateSize('gpt-image-2.5-flare', `${fitted.width}x${fitted.height}`), '')
  }
})
test('experimental resolution threshold', () => {
  assert.equal(isExperimentalSize('2560x1440'), false)
  assert.equal(isExperimentalSize('3840x2160'), true)
  assert.equal(isExperimentalSize('auto'), false)
})
