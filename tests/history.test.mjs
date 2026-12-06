import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, readdir, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const { createHistoryStore } = createRequire(import.meta.url)('../desktop/history-store.cjs')
const setup = async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'image-new-history-test-'))
  return { directory, store: createHistoryStore(directory), file: path.join(directory, 'image-new.history.json') }
}
test('history deduplicates image assets and round-trips all entries', async () => {
  const { directory, store, file } = await setup()
  const image = `data:image/png;base64,${Buffer.from('fake image bytes').toString('base64')}`
  const entries = [{ id: '1', beforeUrl: image, afterUrl: image, inputImages: [{ url: image }] }]
  assert.deepEqual(await store.load(), [])
  await store.save(entries)
  assert.deepEqual(await store.load(), entries)
  assert.equal((await readdir(path.join(directory, 'history-assets'))).length, 1)
  assert.equal((await readFile(file, 'utf8')).includes('data:image'), false)
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600)
})
test('serial writes and clear preserve a recoverable previous revision', async () => {
  const { store, file } = await setup()
  await Promise.all([store.save([{ id: 'a' }]), store.save([{ id: 'b' }])])
  assert.deepEqual(await store.load(), [{ id: 'b' }])
  await store.clear()
  assert.deepEqual(await store.load(), [])
  assert.deepEqual(JSON.parse(await readFile(`${file}.bak`, 'utf8')).entries, [{ id: 'b' }])
})
test('corrupt primary recovers from backup without overwriting it with corrupt data', async () => {
  const { store, file, directory } = await setup()
  await store.save([{ id: 'good' }])
  await store.save([{ id: 'newer' }])
  await writeFile(file, '{broken')
  assert.deepEqual(await store.load(), [{ id: 'good' }])
  await store.save([{ id: 'recovered' }])
  assert.deepEqual(JSON.parse(await readFile(`${file}.bak`, 'utf8')).entries, [{ id: 'good' }])
  assert.equal((await readdir(directory)).some((file) => file.includes('.corrupt-')), true)
})
test('unrecoverable history fails loudly and refuses overwrite', async () => {
  const { store, file } = await setup()
  await writeFile(file, '{broken')
  await assert.rejects(store.load(), /历史记录读取失败/)
  await assert.rejects(store.save([]), /拒绝覆盖/)
  assert.equal(await readFile(file, 'utf8'), '{broken')
})
