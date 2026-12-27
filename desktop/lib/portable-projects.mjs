// Deliberately exclude account data, connection settings, device keys, caches and engines.
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, constants } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const roots = ['projects', 'image-new.library.json', 'library-assets', 'image-new.history.json', 'history-assets']
async function inventory(root) {
  const files = {}
  async function visit(name) {
    const file = path.join(root, name)
    const info = await fs.lstat(file)
    if (info.isDirectory()) {
      for (const part of await fs.readdir(file)) await visit(`${name}/${part}`)
    } else {
      if (!info.isFile() || info.isSymbolicLink()) throw new Error('不支持链接或特殊文件')
      if (name.endsWith('.tmp') || name.endsWith('.DS_Store')) return
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(file)) hash.update(chunk)
      files[name] = hash.digest('hex')
      if (/^[a-f0-9]{64}$/.test(path.basename(name)) && files[name] !== path.basename(name)) throw new Error('图片内容校验失败')
    }
  }
  for (const name of roots) {
    try { await fs.lstat(path.join(root, name)) } catch (e) { if (e.code === 'ENOENT') continue; throw e }
    await visit(name)
  }
  if (!Object.keys(files).length) throw new Error('未找到本地项目、模板或历史')
  for (const name of Object.keys(files).filter(n => n.endsWith('.json'))) {
    const dir = name.includes('/') ? `${path.posix.dirname(name)}/assets` : name.includes('library') ? 'library-assets' : 'history-assets'
    JSON.parse(await fs.readFile(path.join(root, name), 'utf8'), (key, value) => {
      if (key === '__imageNewAsset' && !files[`${dir}/${value}`]) throw new Error('缺少项目图片')
      return value
    })
  }
  return files
}
export async function portableProjects(action, source, destination) {
  if (!['backup', 'verify', 'restore'].includes(action)) throw new Error('请选择 backup / verify / restore')
  const root = await fs.realpath(source)
  const files = await inventory(root)
  const manifest = { format: 'studio-projects-1', files }
  if (action !== 'backup') {
    const file = path.join(root, 'portable.json')
    if (!(await fs.lstat(file)).isFile() || !isDeepStrictEqual(JSON.parse(await fs.readFile(file, 'utf8')), manifest)) throw new Error('备份清单不匹配')
  }
  if (action !== 'verify') {
    const parent = await fs.realpath(path.dirname(destination))
    const target = path.join(parent, path.basename(destination))
    if (target === root || target.startsWith(root + path.sep)) throw new Error('目标必须位于源目录外')
    await fs.mkdir(target, { mode: 0o700 })
    const marker = path.join(target, '.snapshot-incomplete')
    await fs.writeFile(marker, randomUUID())
    for (const name of Object.keys(files)) {
      const output = path.join(target, name)
      await fs.mkdir(path.dirname(output), { recursive: true, mode: 0o700 })
      await fs.copyFile(path.join(root, name), output, constants.COPYFILE_EXCL)
    }
    if (!isDeepStrictEqual(files, await inventory(target)) || !isDeepStrictEqual(files, await inventory(root))) throw new Error('复制期间内容改变，请重新备份')
    if (action === 'backup') await fs.writeFile(path.join(target, 'portable.json'), JSON.stringify(manifest), { flag: 'wx', mode: 0o600 })
    await fs.unlink(marker)
  }
  return { verified: true, count: Object.keys(files).length }
}
