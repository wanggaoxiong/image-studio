import test from 'node:test'
import assert from 'node:assert/strict'
import {outputCompatibilityErrors} from '../web/shared/model-capabilities.mjs'
import { groupConnections } from '../web/shared/connection-groups.mjs'
import { imageApiBaseUrl } from '../web/shared/provider-registry.mjs'
import { executeProviderEdit, executeProviderGenerate, probeProviderConnection } from '../desktop/providers/index.mjs'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
test('connection switching preserves incompatible settings and reports each actionable error',()=>{
  const settings={size:'2048x2048',quality:'max',background:'transparent',customSize:true}
  const copy=structuredClone(settings)
  assert.equal(outputCompatibilityErrors('gpt-image-2.5-sunburst',settings).length,0)
  assert.equal(outputCompatibilityErrors('gpt-image-2',settings).length,2)
  assert.equal(outputCompatibilityErrors('gpt-image-1.5',settings).length,2)
  for (const model of ['gpt-image-2', 'gpt-image-1.5']) {
    const guidance = outputCompatibilityErrors(model,settings).join(' ')
    assert.doesNotMatch(guidance,/模型|切换连接/)
    assert.match(guidance,/请选择/)
  }
  assert.deepEqual(settings,copy)
})
test('supported output parameters need no confirmation even on a different model',()=>{
  assert.deepEqual(outputCompatibilityErrors('gpt-image-2',{size:'1024x1024',quality:'high',background:'opaque'}),[])
})
test('custom selection unsupported by the new model is not silently converted to a standard size',()=>{
  assert.match(outputCompatibilityErrors('gpt-image-1.5',{size:'1024x1024',quality:'high',background:'transparent',customSize:true})[0],/自定义/)
})

test('connection menu groups exact API roots and provider, preserving distinct saved models and paths', () => {
  const profiles = ['https://EXAMPLE.org:443/a/','https://example.org/a','https://example.org/b','https://other.example/a','https://example.org/a']
    .map((baseUrl,i) => ({ baseUrl,id:i,provider:i === 4 ? 'openai' : 'azure-openai' }))
  const groups = groupConnections(profiles)
  assert.deepEqual(groups.map(g=>g.profiles.map(p=>p.id)), [[0,1],[2],[3],[4]])
  assert.equal(groups[0].label, 'example.org/a')
})

test('Azure resource roots use the OpenAI v1 path without changing saved connections or key boundaries', () => {
  for (const domain of ['services.ai.azure.com', 'cognitiveservices.azure.com', 'openai.azure.com']) {
    const root = `https://demo-swedencentral.${domain}`
    const profile = { provider:'azure-openai', baseUrl:`${root}/`, apiVersion:'' }
    assert.equal(imageApiBaseUrl(profile), `${root}/openai/v1`)
    assert.equal(profile.baseUrl, `${root}/`)
    assert.equal(groupConnections([profile, { ...profile, baseUrl:`${root}/openai/v1` }]).length, 2)
    assert.equal(imageApiBaseUrl({ ...profile, apiVersion:'v1' }), `${root}/openai/v1`)
    assert.equal(imageApiBaseUrl({ ...profile, apiVersion:'2025-04-01-preview' }), root)
    for (const provider of ['mai-image', 'custom-openai', 'openai']) {
      assert.equal(imageApiBaseUrl({ ...profile, provider }), root)
    }
    for (const path of ['/openai/v1', '/gateway', '/api/projects/demo', '.example.org', ':8443']) {
      assert.equal(imageApiBaseUrl({ ...profile, baseUrl:root + path }), root + path)
    }
  }
})

test('Azure probe, generation and editing use the same resource and keep the deployment name', async () => {
  const baseUrl = 'https://demo-swedencentral.services.ai.azure.com'
  const profile = { provider:'azure-openai', baseUrl, apiKey:'test-only', model:'custom-flare', capabilityModel:'gpt-image-2.6-flare' }
  const calls = []
  const options = {
    lookupFn: async () => ['192.0.2.10'],
    fetchFn: async (url, init) => {
      calls.push(`${init.method} ${url.href}`)
      if (init.method === 'GET') return Response.json({ data:[] })
      const model = init.body instanceof FormData ? init.body.get('model') : JSON.parse(init.body).model
      assert.equal(model, profile.model)
      return Response.json({ data:[{ b64_json:samplePngBase64 }] })
    },
  }
  await probeProviderConnection(profile, options)
  await executeProviderGenerate(profile, { prompt:'sample' }, options)
  await executeProviderEdit(profile, { prompt:'sample', image:{ dataUrl:`data:image/png;base64,${samplePngBase64}` } }, options)
  assert.deepEqual(calls, [
    `GET ${baseUrl}/openai/v1/models`,
    `POST ${baseUrl}/openai/v1/images/generations`,
    `POST ${baseUrl}/openai/v1/images/edits`,
  ])
  await assert.rejects(executeProviderGenerate(profile, { prompt:'sample' }, {
    ...options,
    fetchFn: async () => Response.json({ error:{ message:'Resource not found' } }, { status:404 }),
  }), { message:/404.*部署名称.*Resource not found/, upstreamStatus:404, retryableFailover:false })
})
