// Version Lineage DAG & 4-State Lifecycle Manager:
// 1) working (Active Exploration DAG)
// 2) starred (Approved Milestone — permanently exempt from clear/archive/GC)
// 3) archived (Reversible, no deletion of source material)
// 4) trash (Soft-deleted with recovery & orphan GC age window)

export function getEntryLifecycleState(entry) {
  if (!entry) return 'working'
  if (entry.deletedAt) return 'trash'
  if (entry.starred || entry.lifecycleState === 'starred') return 'starred'
  if (entry.archived || entry.lifecycleState === 'archived') return 'archived'
  return 'working'
}

export function toggleEntryStarred(entries = [], targetId) {
  return entries.map((entry) => {
    if (entry.id !== targetId) return entry
    const nextStarred = !Boolean(entry.starred || entry.lifecycleState === 'starred')
    return {
      ...entry,
      starred: nextStarred,
      archived: nextStarred ? false : entry.archived,
      lifecycleState: nextStarred ? 'starred' : (entry.archived ? 'archived' : 'working'),
    }
  })
}

/**
 * Groups flat history entries into Version Lineage Trees (DAG roots -> branches/refinements).
 * Each tree surfaces the Starred or Latest active head, total revision count, and ordered lineage chain.
 */
export function buildVersionLineageTrees(entries = []) {
  const byId = new Map(entries.map((item) => [item.id, item]))

  function findRootId(item) {
    const visited = new Set([item.id])
    let current = item
    while (current?.parentResultId && byId.has(current.parentResultId) && !visited.has(current.parentResultId)) {
      visited.add(current.parentResultId)
      current = byId.get(current.parentResultId)
    }
    return current?.taskGroupId || current?.batchId || current?.id || item.id
  }

  const trees = new Map()
  for (const item of entries) {
    const rootKey = findRootId(item)
    if (!trees.has(rootKey)) {
      trees.set(rootKey, {
        rootKey,
        nodes: [],
      })
    }
    trees.get(rootKey).nodes.push(item)
  }

  return Array.from(trees.values())
    .map((tree) => {
      const sortedAsc = [...tree.nodes].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
      const sortedDesc = [...sortedAsc].reverse()
      const starredNode = sortedDesc.find((n) => getEntryLifecycleState(n) === 'starred')
      const activeHead = starredNode || sortedDesc.find((n) => getEntryLifecycleState(n) === 'working') || sortedDesc[0]
      const depthMap = new Map()
      for (const node of sortedAsc) {
        const parentDepth = node.parentResultId && depthMap.has(node.parentResultId)
          ? depthMap.get(node.parentResultId)
          : 0
        depthMap.set(node.id, parentDepth + 1)
      }
      return {
        id: tree.rootKey,
        head: activeHead,
        versionCount: tree.nodes.length,
        maxDepth: Math.max(...depthMap.values(), 1),
        hasStarred: Boolean(starredNode),
        allArchived: tree.nodes.every((n) => getEntryLifecycleState(n) === 'archived'),
        nodes: sortedDesc.map((node, idx) => ({
          ...node,
          versionTag: `v${depthMap.get(node.id) || 1}${tree.nodes.length > 1 ? `.${tree.nodes.length - idx}` : ''}`,
          lifecycle: getEntryLifecycleState(node),
        })),
      }
    })
    .sort((a, b) => {
      if (a.hasStarred !== b.hasStarred) return a.hasStarred ? -1 : 1
      return new Date(b.head.createdAt) - new Date(a.head.createdAt)
    })
}

// A presentation head is not necessarily the only working leaf. Preserve every tip,
// including siblings in the same batch, plus the selected version and milestones.
export function archiveIntermediateVersions(entries = [], _unusedThumbnails = {}, protectedIds = []) {
  const parents = new Set(entries.filter(e => !e.deletedAt).map(e => e.parentResultId).filter(Boolean))
  const keep = new Set(protectedIds)
  const archivedAt = new Date().toISOString()
  let archivedCount = 0
  const nextEntries = entries.map(entry => {
    if (!parents.has(entry.id) || keep.has(entry.id) || entry.finalSnapshot ||
        getEntryLifecycleState(entry) !== 'working') return entry
    archivedCount++
    return { ...entry, archived:true, lifecycleState:'archived', archivedAt, reversibleArchive:true }
  })
  return {entries:nextEntries,archivedCount}
}
export function unarchiveVersion(entry) {
  // Never promote old thumbnail-only records as high-resolution originals.
  if (!entry?.archived || !entry.reversibleArchive) return entry
  const {archivedAt, reversibleArchive, ...rest}=entry
  return {...rest,archived:false,lifecycleState:'working'}
}

/**
 * Clears working/archived history to Trash while strictly protecting Starred (`★ 定稿`) versions!
 */
export function splitClearableHistory(entries = []) {
  const starredKeep = []
  const movedToTrash = []
  const now = new Date().toISOString()
  for (const item of entries) {
    if (getEntryLifecycleState(item) === 'starred' || item.finalSnapshot) {
      starredKeep.push(item)
    } else {
      movedToTrash.push({ ...item, deletedAt: now })
    }
  }
  return { starredKeep, movedToTrash }
}
