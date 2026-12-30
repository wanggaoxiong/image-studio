import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
const MiB = 1024 ** 2
const fail = (message, status = 400) => {
  throw Object.assign(Error(message), { status })
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
export function assertProjectFileAccess(project, role, kind, writing) {
  if (!project || project.deletedAt) fail('项目不可用', 404)
  if (!['original', 'package'].includes(kind)) fail('文件类型无效')
  if (
    writing &&
    (role === 'viewer' ||
      (kind === 'package' && project.visibility === 'workspace' && !['owner', 'admin'].includes(role)))
  )
    fail('缺少项目留存权限', 403)
}
// Attachments are stored apart from the autosaved workspace and included in SQLite backups.
// A digest alone never grants access: the project must be visible and still reference the file.
export function attachmentRefs(workspace) {
  const refs = new Map(),
    c = workspace.commerce
  const recycled = (c?.recycle || []).flatMap((e) =>
    e.type === 'order' ? e.data.items : e.type === 'archive' || e.type === 'item' ? [e.data] : [],
  )
  for (const job of c ? [c, ...(c.orders || []), { items: recycled }, ...(c.deliveryHistory || [])] : []) {
    for (const d of job.deliveries || []) if (d.archive) add('package', d.archive)
    for (const p of job.items || []) for (const f of p.photos) if (f.original) add('original', f.original)
  }
  return refs
  function add(kind, ref) {
    const key = kind + ':' + ref.hash
    const previous = refs.get(key)
    if (previous && (previous.bytes !== ref.bytes || previous.storage !== ref.storage)) fail('同一文件的留存信息不一致')
    refs.set(key, ref)
  }
}
export function assertStoredFiles(db, id, workspace) {
  const refs = attachmentRefs(workspace)
  if (!refs.size) return
  const files = db.prepare('SELECT kind,hash,bytes FROM project_files WHERE project_id=?').all(id)
  for (const { kind, hash, bytes } of files) {
    const key = kind + ':' + hash
    const ref = refs.get(key)
    if (ref?.storage === 'project' && ref.bytes === bytes) refs.delete(key)
  }
  if (refs.size) fail('项目留存文件缺失或大小不符，请重新上传原文件或恢复备份', 409)
}
export async function collectFile(stream, kind) {
  if (!['original', 'package'].includes(kind)) fail('文件类型无效')
  const buffers = []
  let bytes = 0
  for await (const chunk of stream) {
    bytes += chunk.length
    if (bytes > (kind === 'original' ? 20 : 64) * MiB) fail('留存文件超出限制，请分批交付或取消留存', 413)
    buffers.push(chunk)
  }
  const data = Buffer.concat(buffers),
    sig = data.subarray(0, 12).toString('hex')
  if (
    kind === 'package' ? !sig.startsWith('504b0304') : !/^(ffd8ff|89504e470d0a1a0a|52494646........57454250)/.test(sig)
  )
    fail('原图或 ZIP 格式无效')
  return data
}
// Electron serves a new loopback origin on each launch. Store bytes next to the
// project rather than in the renderer's origin-scoped IndexedDB.
export async function desktopFile(dir, project, kind, hash, bytes) {
  if (project.deletedAt) fail('项目已移入最近删除')
  if (!['original', 'package'].includes(kind) || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))
    fail('留存文件标识无效')
  const folder = join(dir, 'retained'),
    path = join(folder, hash)
  const writing = bytes !== undefined
  const ref = attachmentRefs(project.workspace).get(`${kind}:${hash}`)
  if (!writing && ref?.storage !== 'desktop') fail('项目未引用该文件')
  if (writing)
    await mkdir(folder, { mode: 0o700 }).catch((e) => {
      if (e.code !== 'EEXIST') throw e
    })
  if (!(await lstat(folder)).isDirectory()) fail('项目留存目录异常')
  const existing = await lstat(path).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (existing && (!existing.isFile() || existing.size > 64 * MiB)) fail('项目留存文件异常')
  if (!writing) {
    if (!existing || existing.size !== ref.bytes) fail('留存文件缺失，请检查项目备份')
    const data = await readFile(path)
    if (digest(data) !== hash) fail('留存文件校验失败，已阻止下载')
    return data
  }
  if (!(bytes instanceof Uint8Array)) fail('留存数据无效')
  const data = await collectFile([bytes], kind)
  if (digest(data) !== hash) fail('留存文件校验失败')
  const result = { storage: 'desktop', hash, bytes: data.length }
  if (existing) {
    if (digest(await readFile(path)) !== hash) fail('已有文件校验失败，请核对项目备份')
    return result
  }
  const tmp = join(folder, randomUUID() + '.tmp')
  const handle = await open(tmp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(data)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(tmp, path)
  } finally {
    await rm(tmp, { force: true })
  }
  return result
}
export function storeFile(db, project, kind, data) {
  const hash = digest(data),
    bytes = data.length
  const used = db
    .prepare('SELECT COALESCE(SUM(bytes),0) AS n FROM project_files WHERE project_id=? AND NOT(kind=? AND hash=?)')
    .get(project.id, kind, hash).n
  if (used + bytes > 512 * MiB) fail('单项目留存空间已满（512 MB），请分项目或取消留存', 413)
  db.prepare(
    'INSERT OR IGNORE INTO project_files(project_id,kind,hash,bytes,payload,created_at) VALUES (?,?,?,?,?,?)',
  ).run(project.id, kind, hash, bytes, data, new Date().toISOString())
  return { hash, bytes, storage: 'project' }
}
export function loadFile(db, project, kind, hash) {
  if (!attachmentRefs(project.workspace).has(kind + ':' + hash)) fail('项目未引用该文件', 404)
  const row = db
    .prepare('SELECT payload FROM project_files WHERE project_id=? AND kind=? AND hash=?')
    .get(project.id, kind, hash)
  if (!row) fail('留存文件不可用，请核对原包或备份', 404)
  if (digest(row.payload) !== hash) fail('留存文件校验失败，已阻止下载', 409)
  return row.payload
}
