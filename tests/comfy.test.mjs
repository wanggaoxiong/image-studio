import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runComfy } from '../desktop/providers/comfy.mjs'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
const profile = { model: 'sd.safetensors' }
const payload = { prompt: 'example', size: '1536x1024', quality: 'high', n: 2 }
test('1.6.4: ComfyUI only reads its own output node, ignores paths and preserves valid siblings', async () => {
  const result = await runComfy(async (_, route, opts) => {
    if (route === '/prompt') {
      assert.equal(opts.body.prompt[1].inputs.ckpt_name, profile.model)
      assert.equal(opts.body.prompt[4].inputs.width, 1536)
      assert.equal(opts.body.prompt[5].inputs.steps, 30)
      return { prompt_id: 'test' }
    }
    if (route === '/history/test') return { test: { outputs: { 7: { images: [
      { type: 'output', filename: '../other.png' }, { type: 'output', filename: 'result.png' },
    ] } } } }
    assert.equal(route, '/view?filename=result.png&type=output')
    return Buffer.from(samplePngBase64, 'base64')
  }, profile, payload, new AbortController().signal)
  assert.deepEqual(result.images, [{ dataUrl: `data:image/png;base64,${samplePngBase64}` }])
})
test('1.6.4: cancelling only removes the submitted ComfyUI prompt', async () => {
  const control = new AbortController(), routes = []
  await assert.rejects(runComfy(async (_, route, opts) => {
    routes.push(route)
    if (route === '/prompt') return { prompt_id: 'own' }
    if (route === '/queue') assert.deepEqual(opts.body, { delete: ['own'] })
    return {}
  }, profile, payload, control.signal, () => control.abort()))
  assert.deepEqual(routes, ['/prompt', '/history/own', '/queue'])
})
