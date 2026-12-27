// Offline maintenance: run with writers stopped. Restore only into a new directory.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { DatabaseSync, backup } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { parseBlobUri } from '../desktop/lib/blob-store.mjs'

const databases = ['core_oltp.db', 'telemetry.db']
const manifestName = 'studio-snapshot.json'

function ensureFile(root, relative) {
  let file = root
  for (const part of relative.split('/')) {
    file = path.join(file, part)
    const stat = fs.lstatSync(file)
    if (stat.isSymbolicLink()) throw new Error('备份不接受符号链接')
  }
  if (!fs.statSync(file).isFile()) throw new Error('缺少必要文件')
  return file
}

async function digest(file) {
  const h = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) h.update(chunk)
  return h.digest('hex')
}

function checkDatabase(file, core) {
  const db = new DatabaseSync(file, { readOnly: true })
  const refs = new Set()
  const collect = value => {
    if (value && typeof value === 'object') { for (const child of Object.values(value)) collect(child); return }
    const info = parseBlobUri(value)
    if (info) refs.add(`blobs/${info.key}`)
  }
  try {
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('数据库完整性校验失败')
    if (core) {
      if (db.prepare(`SELECT 1 FROM generation_jobs WHERE status IN ('running','queued') LIMIT 1`).get() ||
          db.prepare(`SELECT 1 FROM usage_ledger WHERE status = 'reserved' LIMIT 1`).get()) throw new Error('存在活动任务或预留，请先完成结算')
      for (const row of db.prepare('SELECT workspace_json FROM web_projects').iterate()) collect(JSON.parse(row.workspace_json))
      for (const row of db.prepare('SELECT before_data_url,after_data_url FROM share_links').iterate()) collect(row)
      for (const row of db.prepare('SELECT result_json FROM generation_jobs WHERE result_json IS NOT NULL').iterate()) {
        for (const image of JSON.parse(row.result_json)?.images || []) collect(image.dataUrl)
      }
    }
    return refs
  } finally { db.close() }
}

function copyFile(source, target, relative) {
  const dest = path.join(target, relative)
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 })
  fs.copyFileSync(ensureFile(source, relative), dest, fs.constants.COPYFILE_EXCL)
  fs.chmodSync(dest, 0o600)
}

async function inventory(root) {
  const blobs = checkDatabase(ensureFile(root, databases[0]), true)
  checkDatabase(ensureFile(root, databases[1]), false)
  const files = {}
  for (const name of [...databases, ...blobs]) {
    const sha = await digest(ensureFile(root, name))
    if (name.startsWith('blobs/') && !path.basename(name).startsWith(`${sha}.`)) throw new Error('素材内容与地址不匹配')
    files[name] = sha
  }
  return files
}

export async function verifySnapshot(directory) {
  const root = fs.realpathSync(directory)
  const manifest = JSON.parse(fs.readFileSync(ensureFile(root, manifestName), 'utf8'))
  if (manifest.format !== 1 || !manifest.files) throw new Error('未知备份格式')
  for (const name of databases) {
    if (['-wal','-journal'].some(suffix => fs.existsSync(path.join(root, name + suffix)))) throw new Error('快照包含未合并的数据库日志')
    if (await digest(ensureFile(root, name)) !== manifest.files[name]) throw new Error('数据库摘要校验失败')
  }
  const files = await inventory(root)
  if (Object.keys(files).length !== Object.keys(manifest.files).length || Object.keys(files).some(name => files[name] !== manifest.files[name])) {
    throw new Error('快照文件清单不匹配')
  }
  return files
}

export async function snapshot(action, directory, destination) {
  const root = fs.realpathSync(directory)
  if (action === 'verify') return { verified: true, files: Object.keys(await verifySnapshot(root)).length }
  if (!destination || !['backup', 'restore'].includes(action)) throw new Error('用法: node deploy/studio-backup.mjs backup|verify|restore 来源目录 [新目录]')
  const target = path.join(fs.realpathSync(path.dirname(destination)), path.basename(destination))
  if (target === root || target.startsWith(root + path.sep)) throw new Error('目标必须位于源目录之外')
  const verified = action === 'restore' ? await verifySnapshot(root) : null
  fs.mkdirSync(target, { mode: 0o700 }) // deliberately fails if the target already exists
  const marker = path.join(target, '.snapshot-incomplete')
  fs.writeFileSync(marker, 'Do not use this incomplete copy.')
  if (verified) {
    for (const name of Object.keys(verified)) copyFile(root, target, name)
    const copied = await inventory(target)
    if (Object.keys(verified).some(name => copied[name] !== verified[name])) throw new Error('恢复副本校验失败')
  } else {
    for (const name of databases) {
      const db = new DatabaseSync(ensureFile(root, name), { readOnly: true })
      const out = path.join(target, name)
      try { await backup(db, out) } finally { db.close() }
      const copy = new DatabaseSync(out)
      try { copy.exec('PRAGMA journal_mode = DELETE') } finally { copy.close() }
      fs.chmodSync(out, 0o600)
    }
    const refs = checkDatabase(path.join(target, databases[0]), true)
    for (const name of refs) copyFile(root, target, name)
    const files = await inventory(target)
    fs.writeFileSync(path.join(target, manifestName), JSON.stringify({ format: 1, createdAt: new Date().toISOString(), files }, null, 2), { mode: 0o600 })
    await verifySnapshot(target)
  }
  fs.unlinkSync(marker)
  return { action, verified: true, directory: target }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try { console.log(await snapshot(...process.argv.slice(2))) }
  catch (error) { console.error(`操作中止，勿使用未完成的副本：${error.message}`); process.exitCode = 1 }
}
