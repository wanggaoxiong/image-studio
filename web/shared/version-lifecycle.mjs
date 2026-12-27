// Version Lineage DAG & 4-State Lifecycle Manager:
// 1) working (Active Exploration DAG)
// 2) starred (Approved Milestone — permanently exempt from clear/archive/GC)
// 3) archived (Cold Slimmed — retains <40KB preview + full prompt/recipe/lineage, frees heavy PNG payload)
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

/**
 * Slims intermediate non-starred, non-head versions into Cold Archive state.
 * Preserves recipe, prompt, parameters, layers, lineage, and compact thumbnailUrl while releasing heavy PNG strings.
 */
export function archiveIntermediateVersions(entries = [], thumbnailLookup = {}) {
  const trees = buildVersionLineageTrees(entries)
  const headIds = new Set(trees.map((t) => t.head.id))
  let archivedCount = 0

  const nextEntries = entries.map((entry) => {
    const state = getEntryLifecycleState(entry)
    // Never archive Starred versions or the active head of a version tree!
    if (state === 'starred' || headIds.has(entry.id) || state === 'archived') {
      return entry
    }
    const thumb = thumbnailLookup[entry.id] || entry.thumbnailUrl || entry.afterUrl
    archivedCount += 1
    return {
      ...entry,
      archived: true,
      lifecycleState: 'archived',
      archivedAt: new Date().toISOString(),
      thumbnailUrl: thumb,
      afterUrl: thumb,
      unformattedUrl: undefined,
      beforeUrl: undefined,
      requestMaskUrl: undefined,
      inputImages: undefined,
    }
  })

  return { entries: nextEntries, archivedCount }
}

/**
 * Clears working/archived history to Trash while strictly protecting Starred (`★ 定稿`) versions!
 */
export function splitClearableHistory(entries = []) {
  const starredKeep = []
  const movedToTrash = []
  const now = new Date().toISOString()
  for (const item of entries) {
    if (getEntryLifecycleState(item) === 'starred') {
      starredKeep.push(item)
    } else {
      movedToTrash.push({ ...item, deletedAt: now })
    }
  }
  return { starredKeep, movedToTrash }
}
