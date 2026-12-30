import { emptyCommerce, itemKinds, validateCommerce } from './commerce.mjs'
import { inFlight } from './commerce-direction.mjs'
import { orderId, orderName, splitOrders } from './commerce-orders.mjs'
import { captureVersions, pastVersions, splitVersion, versionKey } from './commerce-versions.mjs'

export const retention = 30 * 86400000
export const isProduct = (e) => e.type === 'item' || e.type === 'archive'
const skuKey = (p) => p.sku.trim().normalize().toLowerCase()
// A project always has an active order. Replace the temporary blank only on undo,
// and only if nobody has started work in it since the last order was removed.
const blankOrder = () => ({ ...emptyCommerce(), orderName: '新任务单' })
function untouchedBlank(order, entries, recycle) {
  const { orderId: id, rules, ...fields } = order
  if (!id || !entries.some((e) => e.placeholder === id) || recycle.some((e) => e.oid === id)) return false
  const blank = blankOrder()
  return (
    Object.keys(fields).length === Object.keys(blank).length &&
    Object.keys(blank).every((key) => JSON.stringify(fields[key]) === JSON.stringify(blank[key]))
  )
}
function checkItems(items) {
  if (items.some(inFlight)) throw Error('有生产中或待找回的任务，请先同步或核对原任务。')
}
function editable(order) {
  if (!order) throw Error('请先从回收站恢复原任务单。')
  if (order.archived) throw Error('请先恢复任务单编辑。')
}
function withoutRun(order, skip) {
  const { run, ...rest } = order
  const rows = run?.rows.filter((row) => !skip(row))
  return rows?.length ? { ...rest, run: { ...run, rows } } : rest
}
function removeShot(order, entry, pid, k) {
  const item = order.items.find((p) => p.id === pid)
  if (!item || !itemKinds(order, item).includes(k)) throw Error('当前图位已变化。')
  checkItems([item])
  const p = { ...item, results: { ...item.results } }
  Object.assign(entry, { pid, sku: p.sku, k })
  const current = item.results[k]
  delete p.results[k]
  if (entry.type === 'result') {
    if (!current) throw Error('本图位尚无记录。')
    const { head, next } = splitVersion(current)
    entry.data = head
    if (next) {
      entry.base = versionKey(next)
      p.results[k] = next
    }
  } else {
    const kinds = item.shotKinds || order.kinds
    entry.index = kinds.indexOf(k)
    entry.inherited = !item.shotKinds
    if (current) entry.data = current
    p.shotKinds = kinds.filter((key) => key !== k)
    if (!itemKinds(order, p).length) throw Error('本款至少需要一个适用图位。要移除整款，请删除商品。')
  }
  return { ...withoutRun(order, (r) => r.id === pid && r.k === k), items: order.items.map((x) => (x === item ? p : x)) }
}
function restoreProduct(order, entry) {
  if (order.items.length >= 50) throw Error('原任务单已满 50 款，请先腾出位置。')
  if (order.items.some((p) => p.id === entry.pid || skuKey(p) === skuKey(entry.data)))
    throw Error(`原任务单已有同名 SKU「${entry.data.sku}」，请先修改重名商品。`)
  const items = [...order.items]
  items.splice(entry.index, 0, entry.data)
  return { ...order, items }
}
function restoreShot(order, e) {
  const item = order.items.find((p) => p.id === e.pid)
  if (!item) throw Error('请先恢复原商品。')
  checkItems([item])
  const k = e.k,
    current = item.results[k]
  const p = { ...item, results: { ...item.results } }
  if (current && (!e.base || versionKey(current) !== e.base))
    throw Error('图位已有其他版本，不能覆盖。请先移走当前成图或记录。')
  if (e.type === 'slot') {
    const kinds = [...(item.shotKinds || order.kinds)]
    if (!kinds.includes(k)) kinds.splice(e.index, 0, k)
    if (e.inherited && kinds.join() === order.kinds.join()) delete p.shotKinds
    else p.shotKinds = kinds
  }
  if (!itemKinds(order, p).includes(k)) throw Error('请先恢复本款图位或改回适用分类。')
  if (e.data) p.results[k] = current ? { ...e.data, ...captureVersions(current) } : e.data
  return { ...order, items: order.items.map((x) => (x === item ? p : x)) }
}

// An exported manifest is not a backup of its pixels. If no ZIP was retained, protect
// the matching master (including older versions) from both manual and timed purges.
export function protectedEntries(c) {
  const missing = new Map(),
    protectedIds = new Set()
  for (const order of [c, ...(c.orders || []), ...(c.deliveryHistory || [])]) {
    const keys = new Set()
    for (const d of order.deliveries || []) if (!d.archive) for (const f of d.files) keys.add(f.versionId || f.attempt)
    if (keys.size) missing.set(orderId(order), keys)
  }
  for (const e of c.recycle || []) {
    const keys = missing.get(e.oid)
    if (!keys) continue
    const used = (r) =>
      r && [r, ...pastVersions(r)].some((v) => v.src && (keys.has(versionKey(v)) || keys.has(v.attempt)))
    const linked = (p) => Object.values(p.results).some(used)
    if (e.type === 'order' ? e.data.items.some(linked) : isProduct(e) ? linked(e.data) : used(e.data))
      protectedIds.add(e.id)
  }
  return protectedIds
}
function purge(c, ids, expired) {
  const held = protectedEntries(c)
  const keep = new Set(c.recycle.filter((e) => !ids.has(e.id) || held.has(e.id) || e.type === 'archive'))
  // Never strand a child in the bin after permanently removing its parent.
  const parents = new Set([...keep].filter((e) => e.k).map((e) => `${e.oid}:${e.pid}`))
  for (const e of c.recycle) if (isProduct(e) && parents.has(`${e.oid}:${e.pid}`)) keep.add(e)
  const orders = new Set([...keep].filter((e) => e.type !== 'order').map((e) => e.oid))
  for (const e of c.recycle) if (e.type === 'order' && orders.has(e.oid)) keep.add(e)
  if (!expired && [...keep].some((e) => ids.has(e.id)))
    throw Error('包含未留存 ZIP 的交付母图、归档商品或仍有下级回收记录。请保留母图，或先处理下级记录。')
  c.recycle = c.recycle.filter((e) => keep.has(e))
}

// One immutable transaction per selection. Build and validate the entire next state before saving it.
export function manageCommerce(c, action, ids, { k, now = Date.now() } = {}) {
  const { active, orders, shared } = splitOrders(c)
  let all = [active, ...orders],
    recycle = [...(shared.recycle || [])],
    books = [...(shared.deliveryHistory || [])]
  const chosen = new Set(ids)
  if (!chosen.size || chosen.size !== ids.length) throw Error('请重新选择操作对象。')
  const create = (o, fields) => ({
    id: crypto.randomUUID(),
    type: action,
    at: now,
    oid: orderId(o),
    order: orderName(o),
    ...fields,
  })
  if (action === 'order') {
    const moved = []
    all = all.filter((o, index) => {
      if (!chosen.delete(orderId(o))) return true
      checkItems(o.items)
      const { deliveries, run, ...data } = o
      if (deliveries?.length) books.push({ orderId: orderId(o), orderName: orderName(o), deliveries })
      moved.push(create(o, { data, index }))
      return false
    })
    recycle.unshift(...moved)
    if (!all.length) {
      const placeholder = crypto.randomUUID()
      all.push({ ...blankOrder(), orderId: placeholder })
      for (const e of moved) e.placeholder = placeholder
    }
  } else if (action === 'item' || action === 'archive') {
    editable(active)
    const moved = []
    const items = active.items.filter((p, index) => {
      if (!chosen.delete(p.id)) return true
      checkItems([p])
      moved.push(create(active, { data: p, index, pid: p.id }))
      return false
    })
    recycle.unshift(...moved)
    const removed = new Set(ids)
    all[0] = { ...withoutRun(active, (r) => removed.has(r.id)), items }
  } else if (action === 'slot' || action === 'result') {
    editable(active)
    const entry = create(active)
    chosen.delete(ids[0])
    all[0] = removeShot(active, entry, ids[0], k)
    recycle.unshift(entry)
  } else if (action === 'purge' || action === 'restore' || action === 'unarchive-delete') {
    const entries = recycle.filter((e) => chosen.delete(e.id))
    const selection = new Set(entries)
    if (action === 'purge') {
      const next = { ...c, recycle }
      purge(next, new Set(ids), false)
      recycle = next.recycle
    } else if (action === 'unarchive-delete') {
      if (entries.some((e) => e.type !== 'archive')) throw Error('请选择已归档商品。')
      recycle = [
        ...entries.map((e) => ({ ...e, type: 'item', at: now, id: crypto.randomUUID() })),
        ...recycle.filter((e) => !selection.has(e)),
      ]
    } else {
      // A previously archived SKU can enter the bin after its parent order.
      const rank = (e) => (e.type === 'order' ? 0 : isProduct(e) ? 1 : 2)
      entries.sort((a, b) => rank(a) - rank(b))
      if (all.length === 1 && untouchedBlank(active, entries, recycle)) all = []
      for (const e of entries) {
        const i = all.findIndex((o) => orderId(o) === e.oid)
        if (e.type === 'order') {
          if (i !== -1 || all.length >= 100 || (!e.data.archived && all.filter((o) => !o.archived).length >= 10))
            throw Error('任务单已存在或超过容量，请先归档或移除其他任务单。')
          const book = books.find((b) => b.orderId === e.oid)
          if (book) books = books.filter((b) => b !== book)
          all.splice(e.index, 0, { ...e.data, ...(book && { deliveries: book.deliveries }) })
        } else {
          editable(all[i])
          all[i] = isProduct(e) ? restoreProduct(all[i], e) : restoreShot(all[i], e)
        }
      }
      recycle = recycle.filter((e) => !selection.has(e))
    }
  } else throw Error('未知管理操作。')
  if (chosen.size) throw Error('所选内容已变更，请重新选择。')
  const next = { ...all[0], orders: all.slice(1), recycle, deliveryHistory: books }
  const expired = recycle.filter((e) => e.type !== 'archive' && now - e.at >= retention)
  if (expired.length) purge(next, new Set(expired.map((e) => e.id)), true)
  if (next.recycle.length > 5000) throw Error('回收站与已归档商品已达 5,000 项，请先清理回收站。')
  validateCommerce(next)
  return next
}
