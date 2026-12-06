const { mkdir, readFile, writeFile, rename, open, access } = require('node:fs/promises')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

async function atomicWrite(file, text) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${randomUUID()}.tmp`
  const handle = await open(temp, 'wx', 0o600)
  try { await handle.writeFile(text); await handle.sync() } finally { await handle.close() }
  await rename(temp, file)
}

function createHistoryStore(directory, options = {}) {
  const file = path.join(directory, options.filename || 'image-new.history.json')
  const assets = path.join(directory, options.assetDirectory || 'history-assets')
  let queue = Promise.resolve()
  let recoverySource = null
  const enqueue = (task) => {
    const result = queue.catch(() => {}).then(task)
    queue = result.catch(() => {})
    return result
  }
  async function transform(value, store) {
    if (store && typeof value === 'string' && /^data:image\/[\w.+-]+;base64,/.test(value)) {
      const hash = createHash('sha256').update(value).digest('hex')
      await mkdir(assets, { recursive: true, mode: 0o700 })
      try { await access(path.join(assets, hash)) }
      catch (error) {
        if (error.code !== 'ENOENT') throw error
        await atomicWrite(path.join(assets, hash), value)
      }
      return { __imageNewAsset: hash }
    }
    if (!store && value && typeof value === 'object' && value.__imageNewAsset) {
      if (!/^[a-f0-9]{64}$/.test(value.__imageNewAsset)) throw new Error('历史图片引用无效。')
      return readFile(path.join(assets, value.__imageNewAsset), 'utf8')
    }
    if (Array.isArray(value)) {
      const result = []
      for (const item of value) result.push(await transform(item, store))
      return result
    }
    if (value && typeof value === 'object') {
      const result = {}
      for (const [key, item] of Object.entries(value)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
        result[key] = await transform(item, store)
      }
      return result
    }
    return value
  }
  const parse = (text) => {
    const data = JSON.parse(text)
    if (!Array.isArray(data.entries)) throw new Error('历史记录格式无效。')
    return data.entries
  }
  async function load(hydrate = true) {
    let text
    try {
      text = await readFile(file, 'utf8')
      const entries = hydrate ? await transform(parse(text), false) : parse(text)
      recoverySource = null
      return entries
    } catch (error) {
      if (error.code === 'ENOENT' && text === undefined) return []
      try {
        const backup = await readFile(`${file}.bak`, 'utf8')
        const entries = hydrate ? await transform(parse(backup), false) : parse(backup)
        // Preserve the corrupt original; never rotate it over the good backup.
        if (text !== undefined) await atomicWrite(`${file}.corrupt-${Date.now()}`, text)
        recoverySource = backup
        return entries
      } catch {
        throw new Error('历史记录读取失败，已保留原文件，自动保存已暂停。请从备份恢复。')
      }
    }
  }
  async function save(entries) {
    if (!Array.isArray(entries)) throw new Error('历史记录必须是数组。')
    const encoded = await transform(entries, true)
    let previous = recoverySource
    if (!previous) {
      try { previous = await readFile(file, 'utf8'); parse(previous) }
      catch (error) { if (error.code !== 'ENOENT') throw new Error('历史文件损坏，拒绝覆盖。请先恢复历史。') }
    }
    if (previous) await atomicWrite(`${file}.bak`, previous)
    await atomicWrite(file, JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), entries: encoded }))
    recoverySource = null
  }
  return {
    load: () => enqueue(load),
    loadRaw: () => enqueue(() => load(false)),
    save: (entries) => enqueue(() => save(entries)),
    clear: () => enqueue(() => save([])),
  }
}
module.exports = { createHistoryStore }
