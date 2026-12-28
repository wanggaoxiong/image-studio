import { isDeepStrictEqual as same } from 'node:util'
function deny(message) {
  throw Object.assign(Error(message), { status: 403 })
}
function index(c) {
  const decisions = new Map(),
    books = new Map(),
    pending = []
  for (const order of c ? [c, ...(c.orders || [])] : []) {
    const id = order.orderId || 'original'
    if (order.deliveries?.length) books.set(id, order.deliveries)
    for (const p of order.items)
      for (const [k, r] of Object.entries(p.results)) {
        if (r.cloud && r.state === 'uncertain') pending.push(r.attempt)
        if (['approved', 'rejected'].includes(r.state))
          decisions.set(JSON.stringify([id, p.id, k]), { result: r, photos: p.photos })
      }
  }
  return { decisions, books, pending }
}
// Compare persisted blob references after externalization, keyed by order, not display position.
export function reviewChanges(previous, next, { role, sharing = false }) {
  const manager = ['owner', 'admin'].includes(role)
  const before = index(previous),
    after = index(next),
    events = []
  if (after.pending.length || before.pending.length) deny('云端批次请先在个人项目中同步完毕，再共享')
  if (sharing && !manager && (after.decisions.size || after.books.size || before.decisions.size || before.books.size))
    deny('含审核或交付记录的项目仅管理员可更改共享范围')
  for (const [key, old] of before.decisions) {
    if (!manager && old.result.state === 'approved' && !same(old, after.decisions.get(key)))
      deny('请由空间管理员先撤销定稿')
  }
  for (const [key, now] of after.decisions) {
    const old = before.decisions.get(key)
    if (same(old, now)) continue
    if (!manager) deny('共享项目仅空间管理员可定稿或退回')
    const r = now.result
    if (old?.result.state !== r.state || old.result.attempt !== r.attempt || old.result.src !== r.src)
      events.push({ type: r.state, attempt: r.attempt })
  }
  if (!manager && !same(before.books, after.books)) deny('共享项目仅空间管理员可登记交付')
  for (const [key, book] of before.books) {
    for (const [i, snapshot] of book.entries()) {
      const current = after.books.get(key)?.[i]
      if (
        !current ||
        !same(snapshot, {
          ...current,
          status: snapshot.status,
          events: current.events.slice(0, snapshot.events.length),
        })
      )
        deny('已登记的交付快照不可覆盖或移除')
    }
  }
  for (const [key, book] of after.books)
    for (const [i, d] of book.entries()) {
      for (const event of d.events.slice(before.books.get(key)?.[i]?.events.length || 0))
        events.push({ type: event.status, order: key, number: d.number })
    }
  return events
}
export function commerceOverview(db, now = Date.now()) {
  const since = new Date(now - 7 * 86400000).toISOString()
  const rows = db
    .prepare(
      `SELECT event_name, COUNT(*) AS n FROM telemetry_business_events WHERE event_name LIKE 'commerce_%' AND created_at>=? GROUP BY event_name`,
    )
    .all(since)
  return { since, counts: Object.fromEntries(rows.map((r) => [r.event_name, r.n])) }
}
