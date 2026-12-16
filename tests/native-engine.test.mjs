import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { installModel, removeModel, installedModels, runNative, registerEngine } from '../desktop/lib/native-engine.mjs'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
import { writeSyntheticModel } from './fixtures/native-model.mjs'

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-native-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const file = path.join(root, process.platform === 'win32' ? 'sd-cli.exe' : 'sd-cli')
  await fs.writeFile(file, 'fixture', { mode: 0o700 })
  const source = await writeSyntheticModel(root)
  await registerEngine(root, file, () => true)
  const model = await installModel(root, source)
  return { root, file, model, source }
}
const payload = { size: '1024x1024', n: 2, prompt: 'test private prompt' }
test('1.8: import, catalog, refuse replacement, verify mutations, remove only owned copy', async t => {
  const { root, file, source, model } = await setup(t)
  assert.deepEqual(await installedModels(root), [model])
  await assert.rejects(installModel(root, source), { code: 'EEXIST' })
  await fs.appendFile(path.join(root, 'native-models', model + '.safetensors'), 'modified')
  await assert.rejects(runNative(root, { model }, payload, new AbortController().signal), /模型文件已变更/)
  await fs.appendFile(file, 'changed')
  await assert.rejects(installedModels(root), /引擎文件已变更/)
  await removeModel(root, model)
  await fs.access(source)
  await assert.rejects(removeModel(root, '../bad'), /编号/)
})

test('1.8: serialize device execution, keep partial result, avoid prompt in arguments and remove working files', async t => {
  const { root, model } = await setup(t)
  const dirs = new Set()
  let active = 0, peak = 0
  async function run(exe, args, cwd) {
    dirs.add(cwd)
    if (args.includes('image-1.png')) throw new Error('simulated out of memory')
    active++; peak = Math.max(peak, active)
    assert.equal(await fs.readFile(path.join(cwd, 'prompt.txt'), 'utf8'), payload.prompt)
    assert.ok(!args.includes(payload.prompt) && args.includes('cpu'))
    await fs.writeFile(path.join(cwd, 'image-0.png'), Buffer.from(samplePngBase64, 'base64'))
    active--
  }
  const call = () => runNative(root, { model, cpu: true }, payload, new AbortController().signal, () => {}, run)
  const results = await Promise.all([call(), call()])
  assert.equal(peak, 1)
  assert.deepEqual(results.map(r => r.images.length), [1,1])
  for (const dir of dirs) await assert.rejects(fs.access(dir))
})
