import { emptyCommerce, recipe, tasks } from './commerce.mjs'
export const orderId = (c) => c.orderId || 'original'
export const orderName = (c) => c.orderName || '首批套图'
export function switchOrder(c, id, name) {
  const { orders = [], ...active } = c
  if (id === orderId(c)) return c
  const saved = orders.find((o) => orderId(o) === id)
  if (!saved && (!name?.trim() || orders.length >= 9)) throw Error('请填写任务单名称，每个项目最多 10 单')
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
  return { ...next, orders: [active, ...orders.filter((o) => o !== saved)] }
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
