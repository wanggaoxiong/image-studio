// A view of one order. Never use filtered rows as the source for quotes or dispatch.
export function matrixView(items, tasks, { query = '', status = '', page = 0 } = {}, hosted = [], blocked = []) {
  const cells = new Map(items.map((item) => [item.id, new Map()]))
  const syncedLater = new Set(hosted)
  const issues = new Set(blocked)
  for (const t of tasks) cells.get(t.id)?.set(t.k, t)
  const term = query.trim().toLowerCase()
  const matches = items.filter((item) => {
    if (term && ![item.sku, item.name, item.color].some((s) => s?.toLowerCase().includes(term))) return false
    if (!status) return true
    const row = [...cells.get(item.id).values()]
    if (status === 'complete') return row.length > 0 && row.every((t) => t.state === 'approved')
    if (status === 'blocked') return row.some((t) => issues.has(t))
    return row.some((t) => (syncedLater.has(t) ? 'hosted' : t.state) === status)
  })
  const size = 12
  const pages = Math.max(1, Math.ceil(matches.length / size))
  const index = Math.max(0, Math.min(page, pages - 1))
  return { cells, total: matches.length, pages, index, rows: matches.slice(index * size, (index + 1) * size) }
}
