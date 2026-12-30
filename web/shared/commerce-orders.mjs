import { emptyCommerce, recipe, tasks } from './commerce.mjs'
export const orderId = (c) => c.orderId || 'original'
export const orderName = (c) => c.orderName || '首批套图'
export const activeOrders = (c) => (c ? [c, ...(c.orders || [])].filter((o) => !o.archived).length : 0)
export const orderCapacityReached = (c) => activeOrders(c) >= 10 || c?.orders?.length >= 99
// Project-wide collections must never be nested into a task when changing the active order.
export function splitOrders(c) {
  const { orders = [], recycle, deliveryHistory, ...active } = c
  const shared = { ...(recycle && { recycle }), ...(deliveryHistory && { deliveryHistory }) }
  return { active, orders, shared }
}
export function switchOrder(c, id, name) {
  const { active, orders, shared } = splitOrders(c)
  if (id === orderId(c)) return c
  const saved = orders.find((o) => orderId(o) === id)
  if (!saved && (!name?.trim() || orderCapacityReached(c)))
    throw Error('请填写任务单名称，每个项目最多 10 单进行中、含归档共 100 单')
  const next = saved || {
    ...emptyCommerce(),
    orderName: name.trim(),
    orderId: crypto.randomUUID(),
    style: c.style,
    kinds: c.kinds,
    platforms: c.platforms,
    rules: c.rules,
    scheme: c.scheme,
  }
  return { ...next, ...shared, orders: [active, ...orders.filter((o) => o !== saved)] }
}
export function freezeRun(c, list) {
  return {
    id: crypto.randomUUID(),
    startedAt: new Date().toISOString(),
    rows: list.map(({ id, k }) => {
      const p = c.items.find((o) => o.id === id)
      return { id, k, recipe: recipe(p, k, c.style), before: p.results[k]?.attempt || '' }
    }),
  }
}
export function remaining(c) {
  if (!c.run) return []
  const current = tasks(c)
  return c.run.rows.flatMap((row) => {
    const task = current.find((t) => t.id === row.id && t.k === row.k)
    if (!task || task.paused || task.issue || task.reuse || !['todo', 'stale'].includes(task.state)) return []
    const p = c.items.find((o) => o.id === row.id)
    return (p.results[row.k]?.attempt || '') === row.before && recipe(p, row.k, c.style) === row.recipe ? [task] : []
  })
}
