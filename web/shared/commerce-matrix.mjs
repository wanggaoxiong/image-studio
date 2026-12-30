// A filter finds products, but never authorizes work on those products.
export function matrixView(items, tasks, filter = {}, hosted = [], blocked = [], planned = []) {
  const { query = '', status = '', page = 0, selected } = filter
  const cells = new Map(items.map((item) => [item.id, new Map()]))
  const syncedLater = new Set(hosted)
  const issues = new Set(blocked)
  const ready = new Set(planned)
  for (const t of tasks) cells.get(t.id)?.set(t.k, t)
  const term = query.trim().toLowerCase()
  const matches = items.filter((item) => {
    if (term && ![item.sku, item.name, item.color].some((s) => s?.toLowerCase().includes(term))) return false
    if (!status) return true
    const row = [...cells.get(item.id).values()]
    if (status === 'complete') return row.length > 0 && row.every((t) => t.state === 'approved')
    if (status === 'blocked') return row.some((t) => issues.has(t))
    if (status === 'ready') return row.some((t) => ready.has(t))
    return row.some((t) => (syncedLater.has(t) ? 'hosted' : t.state) === status)
  })
  const size = 12
  const pages = Math.max(1, Math.ceil(matches.length / size))
  const index = Math.max(0, Math.min(page, pages - 1))
  const matchIds = matches.map((item) => item.id)
  const checked = new Set(matchIds.filter((id) => selected?.includes(id)))
  // Unchecking the last row, an empty search or a status change must not widen a batch.
  const whole = !term && !status && pages === 1 && selected === undefined
  return {
    cells,
    total: matches.length,
    pages,
    index,
    rows: matches.slice(index * size, (index + 1) * size),
    matchIds,
    checked,
    whole,
    selection: whole ? null : checked,
  }
}
