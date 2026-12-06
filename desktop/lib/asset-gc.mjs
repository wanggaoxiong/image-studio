import fs from 'node:fs/promises'
import path from 'node:path'

const SHA256_HEX = /^[a-f0-9]{64}$/
const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

function collectAssetHashes(node, outSet) {
  if (!node || typeof node !== 'object') return
  if (typeof node.__imageNewAsset === 'string' && SHA256_HEX.test(node.__imageNewAsset)) {
    outSet.add(node.__imageNewAsset)
    return
  }
  if (Array.isArray(node)) {
    for (const item of node) collectAssetHashes(item, outSet)
    return
  }
  for (const value of Object.values(node)) {
    collectAssetHashes(value, outSet)
  }
}

async function collectHashesFromJsonFile(filePath, outSet) {
  let text
  try {
    const info = await fs.lstat(filePath)
    if (info.isSymbolicLink() || !info.isFile()) return false
    text = await fs.readFile(filePath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return true
    throw error
  }
  const parsed = JSON.parse(text)
  collectAssetHashes(parsed, outSet)
  return true
}

export async function scanOrphanAssets(userDataDir, options = {}) {
  const root = path.resolve(userDataDir)
  const minAgeMs = Number.isFinite(options.minAgeMs) ? Math.max(0, Number(options.minAgeMs)) : 3600_000
  const now = Number.isFinite(options.now) ? Number(options.now) : Date.now()

  const referenced = new Set()
  const assetDirs = [
    path.join(root, 'history-assets'),
    path.join(root, 'library-assets'),
  ]

  // Abort GC if any index/backup JSON is unreadable or corrupt, preventing accidental data loss.
  for (const topIndex of ['image-new.history.json', 'image-new.library.json']) {
    const full = path.join(root, topIndex)
    await collectHashesFromJsonFile(full, referenced)
    await collectHashesFromJsonFile(`${full}.bak`, referenced)
  }

  const projectsRoot = path.join(root, 'projects')
  let projectFolders = []
  try {
    const entries = await fs.readdir(projectsRoot, { withFileTypes: true })
    projectFolders = entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && UUID_PATTERN.test(entry.name)).map((entry) => entry.name)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  for (const projectId of projectFolders) {
    const projectDir = path.join(projectsRoot, projectId)
    const projectFile = path.join(projectDir, 'project.json')
    await collectHashesFromJsonFile(projectFile, referenced)
    await collectHashesFromJsonFile(`${projectFile}.bak`, referenced)
    assetDirs.push(path.join(projectDir, 'assets'))
  }

  const orphans = []
  let protectedRecentCount = 0

  for (const assetDir of assetDirs) {
    let dirEntries
    try {
      const dirStat = await fs.lstat(assetDir)
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue
      dirEntries = await fs.readdir(assetDir, { withFileTypes: true })
    } catch (error) {
      if (error.code === 'ENOENT') continue
      throw error
    }

    for (const entry of dirEntries) {
      if (entry.isSymbolicLink() || !entry.isFile() || !SHA256_HEX.test(entry.name)) continue
      if (referenced.has(entry.name)) continue
      const target = path.join(assetDir, entry.name)
      const stat = await fs.lstat(target)
      if (stat.isSymbolicLink() || !stat.isFile()) continue
      const ageMs = Math.max(0, now - stat.mtimeMs)
      if (ageMs < minAgeMs) {
        protectedRecentCount += 1
        continue
      }
      orphans.push({
        relativePath: path.relative(root, target).replaceAll(path.sep, '/'),
        sha256: entry.name,
        bytes: stat.size,
        ageMs: Math.round(ageMs),
      })
    }
  }

  return {
    referencedCount: referenced.size,
    orphanCount: orphans.length,
    reclaimableBytes: orphans.reduce((sum, item) => sum + item.bytes, 0),
    protectedRecentCount,
    minAgeMs,
    orphans,
  }
}

export async function sweepOrphanAssets(userDataDir, options = {}) {
  const root = path.resolve(userDataDir)
  const realRoot = await fs.realpath(root)
  const scan = await scanOrphanAssets(root, options)
  let deletedCount = 0
  let freedBytes = 0

  for (const item of scan.orphans) {
    const candidate = path.resolve(root, item.relativePath)
    const rel = path.relative(root, candidate)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue
    try {
      const stat = await fs.lstat(candidate)
      if (stat.isSymbolicLink() || !stat.isFile()) continue
      const realParent = await fs.realpath(path.dirname(candidate))
      const parentRel = path.relative(realRoot, realParent)
      if (parentRel.startsWith('..') || path.isAbsolute(parentRel)) continue
      await fs.unlink(candidate)
      deletedCount += 1
      freedBytes += stat.size
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }

  return {
    deletedCount,
    freedBytes,
    protectedRecentCount: scan.protectedRecentCount,
    referencedCount: scan.referencedCount,
  }
}
