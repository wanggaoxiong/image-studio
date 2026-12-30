import { getEntryLifecycleState } from './version-lifecycle.mjs'
import { latestSubjectResults } from './workflow.mjs'

export function isVisibleWork(item) {
  const state = getEntryLifecycleState(item)
  return state === 'working' || state === 'starred'
}

export const historyKey = item => item.taskGroupId || item.batchId || item.id
export const emptyFilter = { query: '', day: '', starred: false, single: false }

// Date inputs use the viewer's local calendar, not the UTC date on the server.
function localDay(value) {
  const d = new Date(value)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function historyRows(works, { query, day, starred, single } = emptyFilter) {
  const term = query.trim().toLowerCase()
  // Filter individual versions, never their batch representative. Even an old
  // subject attempt must be searchable and selectable without its siblings.
  if (single || term || day || starred) {
    return works.filter(item => {
      if (starred && getEntryLifecycleState(item) !== 'starred') return false
      if (day && localDay(item.createdAt) !== day) return false
      return !term || [item.versionName, item.filename, item.rootOriginalName, item.subjectName,
        item.parameters?.model, item.parameters?.capabilityModel, item.prompt, item.draftPrompt]
        .some(value => typeof value === 'string' && value.toLowerCase().includes(term))
    }).map(item => ({ id: item.id, entries: [item] }))
  }
  const groups = new Map()
  for (const item of latestSubjectResults(works)) {
    const key = historyKey(item)
    if (!groups.has(key)) groups.set(key, { id: key, entries: [] })
    groups.get(key).entries.push(item)
  }
  for (const group of groups.values()) group.entries.sort((a,b) => (a.batchIndex || 0) - (b.batchIndex || 0))
  return [...groups.values()]
}
