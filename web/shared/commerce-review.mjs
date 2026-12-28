// The visible scope is a work order, optionally narrowed to a production run and SKU.
export function reviewRows(list, id = '', batch = '', filter = 'all') {
  return list.filter(
    (t) =>
      (!id || t.id === id) &&
      (!batch || (t.batchId || 'legacy') === batch) &&
      (filter === 'all' ||
        t.state === filter ||
        (filter === 'flagged' && ['check', 'fix'].includes(t.verdict)) ||
        (filter === 'issue' && (t.issue || ['uncertain', 'failed'].includes(t.state)))),
  )
}
export function reviewGroups(list, batch = '') {
  const groups = new Map()
  for (const t of reviewRows(list, '', batch)) {
    const g = groups.get(t.id) || { id: t.id, sku: t.sku, total: 0, approved: 0, review: 0, issue: 0, flagged: 0 }
    g.total++
    if (['check', 'fix'].includes(t.verdict)) g.flagged++
    if (t.state === 'approved') g.approved++
    if (t.state === 'review') g.review++
    if (t.issue || ['uncertain', 'failed'].includes(t.state)) g.issue++
    groups.set(t.id, g)
  }
  return [...groups.values()]
}
