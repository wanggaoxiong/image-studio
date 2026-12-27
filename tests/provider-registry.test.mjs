import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ACTIVE_MODEL_IDS,
  PROVIDER_IDS,
  findModelDefinition,
  getProviderDefinition,
  listModels,
  resolveModelCapabilities,
} from '../web/shared/provider-registry.mjs'
import {
  MODEL_IDS,
  canonicalModel,
  getModelCapabilities,
} from '../web/shared/model-capabilities.mjs'

test('provider registry delegates active models to model-capabilities with full backward compatibility', () => {
  assert.deepEqual(MODEL_IDS, [...ACTIVE_MODEL_IDS])
  for (const id of ACTIVE_MODEL_IDS) {
    assert.equal(canonicalModel(id), id)
    assert.deepEqual(getModelCapabilities(id), resolveModelCapabilities(id))
    const def = findModelDefinition(id)
    assert.ok(def)
    assert.equal(def.status, 'active')
    assert.ok(getProviderDefinition(def.provider))
  }
})

test('Phase 2 multi-model providers and custom model registration are active and validated', () => {
  for (const providerId of ['azure-openai', 'openai', 'mai-image', 'bfl-flux', 'custom-openai']) {
    assert.ok(PROVIDER_IDS.includes(providerId), providerId)
    assert.equal(getProviderDefinition(providerId)?.status, 'active', providerId)
  }
  const allIds = listModels().map((entry) => entry.id)
  for (const activeId of ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'mai-image-1', 'flux-1.1-pro', 'flux-kontext-pro']) {
    assert.ok(allIds.includes(activeId), activeId)
    assert.equal(canonicalModel(activeId), activeId)
    assert.equal(getModelCapabilities(activeId).known, true)
  }
})

test('GPT Image suggestions exclude bare 2.6 and legacy 1.5 without breaking old profiles', () => {
  const expected = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2']
  assert.deepEqual(MODEL_IDS.filter(id => id.startsWith('gpt-image-')), expected)
  assert.deepEqual(listModels({ provider: 'azure-openai', includePlanned: true }).map(entry => entry.id), expected)
  assert.equal(canonicalModel('gpt-image-2.6'), '')
  assert.equal(findModelDefinition('gpt-image-1.5')?.status, 'legacy')
})
