// File export is confined to a new directory chosen through a native dialog.
// Renderer receives an opaque session ID, never authority to write arbitrary paths.
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
function safeFilename(name) {
  if (typeof name !== 'string' || !name || Buffer.byteLength(name) > 220 || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || name.startsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) || !/\.(png|jpe?g|webp|gif|avif|json)$/i.test(name)) throw new Error('导出文件名无效。')
  return name
}
function createExportStore() {
  const sessions = new Map()
  const get = id => { const session = sessions.get(id); if (!session) throw new Error('导出会话无效，请重新选择目录。'); return session }
  async function check(session) {
    const stat = await fs.lstat(session.directory)
    if (stat.isSymbolicLink() || !stat.isDirectory() || stat.ino !== session.ino || stat.dev !== session.dev || await fs.realpath(session.directory) !== session.directory) throw new Error('导出目录已改变，已停止写入。')
  }
  return {
    async begin(parent, name) {
      if ([...sessions.values()].some(s => !s.finished)) throw new Error('已有文件导出进行中。')
      const root = await fs.realpath(parent)
      if (!(await fs.stat(root)).isDirectory()) throw new Error('请选择文件夹。')
      const safe = String(name || 'Image-Studio').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 30).replace(/^\.+|[. ]+$/g, '') || 'Image-Studio'
      const directory = await fs.mkdtemp(path.join(root, `${safe}_交付_${new Date().toISOString().replace(/[:.]/g, '-')}_`))
      const stat = await fs.lstat(directory), id = randomUUID()
      for (const [key, value] of sessions) if (value.finished) sessions.delete(key)
      sessions.set(id, { directory, ino: stat.ino, dev: stat.dev, queue: Promise.resolve(), count: 0, bytes: 0, finished: false })
      return { id, directory }
    },
    write(id, name, bytes) {
      const session = get(id)
      if (session.finished || session.ending) return Promise.reject(new Error('导出会话已结束。'))
      safeFilename(name)
      if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > 128 * 1024 * 1024) return Promise.reject(new Error('导出文件为空或超过 128 MB。'))
      const copy = Buffer.from(bytes)
      const work = session.queue.then(async () => {
        await check(session)
        if (session.count >= 2000 || session.bytes + copy.length > 2 * 1024 ** 3) throw new Error('本次导出超过文件数或总大小限制，请分批导出。')
        // Exclusive creation rejects collisions, including symlinks. Never overwrite.
        const file = path.join(session.directory, name), handle = await fs.open(file, 'wx', 0o600)
        try { await handle.writeFile(copy); await handle.sync() } finally { await handle.close() }
        session.count++; session.bytes += copy.length
        return { count: session.count }
      })
      session.queue = work
      return work
    },
    async finish(id, failed = false) {
      const session = get(id); session.ending = true
      try { await session.queue } catch (error) { if (!failed) { session.ending = false; throw error } }
      try { await check(session) } finally { session.finished = true }
      // Partial files remain visible for diagnosis; never claim a failed export succeeded.
      return { directory: session.directory, count: session.count, failed }
    },
    async directory(id) { const session = get(id); if (!session.finished) throw new Error('请等待导出结束。'); await check(session); return session.directory },
    async abandon() {
      for (const session of sessions.values()) {
        if (session.finished) continue
        session.ending = true
        try { await session.queue } catch { /* Partial files remain; no success claim. */ }
        session.finished = true
      }
    },
    get busy() { return [...sessions.values()].some(s => !s.finished) },
  }
}
module.exports = { createExportStore, safeFilename }
