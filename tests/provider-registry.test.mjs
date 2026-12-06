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

test('planned Phase 2 providers and models are registered without weakening Phase 1 conservative gates', () => {
  for (const providerId of ['azure-openai', 'openai', 'mai-image', 'bfl-flux', 'custom-openai']) {
    assert.ok(PROVIDER_IDS.includes(providerId), providerId)
    assert.ok(getProviderDefinition(providerId), providerId)
  }
  const allIds = listModels({ includePlanned: true }).map((entry) => entry.id)
  for (const plannedId of ['gpt-image-2.6', 'mai-image-1', 'flux-1.1-pro', 'custom-http-image']) {
    assert.ok(allIds.includes(plannedId), plannedId)
    assert.equal(canonicalModel(plannedId), '', `${plannedId} should stay inactive in Phase 1`)
    assert.equal(getModelCapabilities(plannedId).known, false)
    assert.equal(findModelDefinition(plannedId, { includePlanned: true })?.status, 'planned')
  }
})
