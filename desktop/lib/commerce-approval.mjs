import { isDeepStrictEqual as same } from 'node:util'
import { existsSync } from 'node:fs'
const packed = new URL('../shared/commerce-versions.mjs', import.meta.url)
const { pastVersions, versionKey, splitVersion } = await import(
  existsSync(packed) ? packed : '../../web/shared/commerce-versions.mjs'
)
const { protectedEntries } = await import(
  existsSync(packed) ? '../shared/commerce-recycle.mjs' : '../../web/shared/commerce-recycle.mjs'
)
function deny(message) {
  throw Object.assign(Error(message), { status: 403 })
}
function index(c) {
  const decisions = new Map(),
    slots = new Map(),
    books = new Map(),
    pending = []
  for (const order of c ? [c, ...(c.orders || [])] : []) {
    const id = order.orderId || 'original'
    if (order.deliveries?.length) books.set(id, order.deliveries)
    for (const p of order.items)
      for (const [k, r] of Object.entries(p.results)) {
        slots.set(JSON.stringify([id, p.id, k]), r)
        if (r.cloud && r.state === 'uncertain') pending.push(r.attempt)
        if (['approved', 'rejected'].includes(r.state))
          decisions.set(JSON.stringify([id, p.id, k]), { result: r, photos: p.photos })
      }
  }
  for (const book of c?.deliveryHistory || []) books.set(book.orderId, book.deliveries)
  return { decisions, books, pending, slots }
}
function recycledSlots(entries) {
  const slots = new Map()
  for (const e of entries) {
    const put = (pid, k, result) => slots.set(JSON.stringify([e.oid, pid, k]), { result, type: e.type })
    if (e.type === 'slot' || e.type === 'result') put(e.pid, e.k, e.data)
    else
      for (const p of e.type === 'order' ? e.data.items : [e.data])
        for (const [k, r] of Object.entries(p.results)) put(p.id, k, r)
  }
  return slots
}
function preserved(result, chain) {
  // Restoring several records together may put newer heads back above this one.
  if (!chain) return false
  const records = (v) => [splitVersion(v).head, ...pastVersions(v)]
  const saved = records(chain)
  const index = saved.findIndex((r) => versionKey(r) === versionKey(result))
  return index !== -1 && same(saved.slice(index, index + records(result).length), records(result))
}
function checkRecycle(previous, next, manager, after) {
  const beforeBin = new Map((previous?.recycle || []).map((e) => [e.id, e]))
  const afterBin = new Map((next?.recycle || []).map((e) => [e.id, e]))
  if (!manager && (!same(beforeBin, afterBin) || !same(previous?.deliveryHistory || [], next?.deliveryHistory || [])))
    deny('共享项目仅空间管理员可管理回收站和归档商品')
  const moved = recycledSlots([...afterBin.values()].filter((e) => !beforeBin.has(e.id)))
  const protectedIds = beforeBin.size ? protectedEntries(previous) : new Set()
  const removedHeads = new Map()
  for (const [id, e] of beforeBin) {
    if (afterBin.has(id)) {
      if (!same(e, afterBin.get(id))) deny('回收站内的记录不可改写')
      continue
    }
    if (e.type === 'result') {
      const key = JSON.stringify([e.oid, e.pid, e.k])
      if (!removedHeads.has(key)) removedHeads.set(key, [])
      removedHeads.get(key).push(e.data)
    }
    if (protectedIds.has(id)) {
      for (const [key, { result }] of recycledSlots([e])) {
        if (result && !same(moved.get(key)?.result, result) && !preserved(result, after.slots.get(key)))
          deny('未留存交付包的母图只能恢复，不能彻底删除')
      }
    }
  }
  return { moved, removedHeads }
}
// Compare persisted blob references after externalization, keyed by order, not display position.
export function reviewChanges(previous, next, { role, sharing = false, privateProject = false }) {
  const manager = ['owner', 'admin'].includes(role)
  const before = index(previous),
    after = index(next),
    events = []
  const { moved, removedHeads } = checkRecycle(previous, next, manager, after)
  if (!privateProject && (after.pending.length || before.pending.length))
    deny('云端批次请先在个人项目中同步完毕，再共享')
  if (sharing && !manager && (after.decisions.size || after.books.size || before.decisions.size || before.books.size))
    deny('含审核或交付记录的项目仅管理员可更改共享范围')
  // Existing images must survive a regeneration, even if it later fails. The only
  // valid new history entry is the prior head, not a client-supplied "old approval".
  for (const [key, old] of before.slots) {
    const now = after.slots.get(key)
    const transfer = moved.get(key)
    if (manager && transfer) {
      if (['running', 'uncertain'].includes(old.state)) deny('请先同步或核对在途任务')
      // A one-head deletion may expose only its exact previous version. Removing a
      // whole slot/SKU/order must move the complete chain, never a rewritten copy.
      const expected = transfer.type === 'result' ? splitVersion(old) : { head: old }
      if (same(transfer.result, expected.head) && same(now, expected.next)) continue
    }
    if (manager && now && removedHeads.has(key)) {
      // A batch undo can restore more than one head. Every added record must be
      // an exact match from the bin and the complete original tail must survive.
      let chain = now
      for (const removed of removedHeads.get(key).reverse()) {
        if (!chain) break
        const { head, next } = splitVersion(chain)
        if (same(head, removed)) chain = next
      }
      if (same(chain, old)) continue
    }
    const past = pastVersions(old)
    if (!now && (old.src || past.length)) deny('已有成果的图位不可删除，请归档任务单')
    if (!now) continue
    if (old.src && versionKey(now) !== versionKey(old)) {
      const { previous, older, ...head } = old
      past.unshift(head)
    } else if (old.src && now.src !== old.src) deny('不可替换已保存的版本图片')
    if (!same(past, pastVersions(now))) deny('不可覆盖图位历史记录')
  }
  if (!manager)
    for (const [key, r] of after.slots) {
      if (!before.slots.has(key) && pastVersions(r).some((v) => ['approved', 'rejected'].includes(v.state)))
        deny('共享项目仅空间管理员可导入审核记录')
    }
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
