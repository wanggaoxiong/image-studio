import { boardStates, boardStatus } from './industry-boards.mjs'
import { categories, shots, views, tasks, itemKinds } from './commerce.mjs'
import { orderId, orderName } from './commerce-orders.mjs'
import { deliveryLabels } from './commerce-delivery.mjs'
import { pastVersions } from './commerce-versions.mjs'

export const labels = {
  source: '参考素材',
  working: '创作稿',
  approved: '已定稿',
  review: '待审核',
  rejected: '需返工',
  uncertain: '待找回',
  running: '生产中',
  failed: '失败',
  stale: '资料已变更',
  todo: '待生产',
  archived: '已归档',
  history: '历史版',
  trash: '最近删除',
}
export const filters = {
  all: '全部资产',
  source: '参考素材',
  working: '创作稿',
  review: '待审核',
  rejected: '需返工',
  approved: '已定稿',
  accepted: '已验收',
  history: '历史版',
  archived: '已归档',
  trash: '最近删除',
}
const text = (s, n) => typeof s === 'string' && s.length <= n
export function validateLibrary(lib) {
  const valid =
    lib &&
    typeof lib === 'object' &&
    !Array.isArray(lib) &&
    Object.keys(lib).every(
      (k) => ['tags', 'queries', 'brand'].includes(k) && (lib.brand === undefined || text(lib.brand, 480)),
    )
  const tags = lib?.tags ?? {},
    queries = lib?.queries ?? []
  if (
    !valid ||
    typeof tags !== 'object' ||
    Array.isArray(tags) ||
    Object.entries(tags).some(
      ([id, list]) =>
        !id.startsWith('asset:') ||
        id.length > 512 ||
        !Array.isArray(list) ||
        list.length > 24 ||
        list.some((t) => !text(t, 40) || !t.trim()),
    ) ||
    !Array.isArray(queries) ||
    queries.length > 32 ||
    queries.some(
      (q) =>
        !text(q?.name, 48) ||
        !q.name.trim() ||
        !text(q.query, 160) ||
        !Object.hasOwn(filters, q.filter) ||
        Object.keys(q).some((k) => !['name', 'query', 'filter'].includes(k)),
    )
  )
    throw Error('资产标签或智能集合无效（最多 24 个标签、32 个集合）')
}
export function tagAssets(lib = {}, ids, raw, remove = false) {
  const input = raw
    .split(/[,，、]/)
    .map((t) => t.trim())
    .filter(Boolean)
  if (!input.length || !ids.length) throw Error('请选择资产并输入标签')
  const tags = { ...lib.tags }
  for (const id of ids) {
    const prev = tags[id] || []
    const value = remove ? prev.filter((t) => !input.includes(t)) : [...new Set([...prev, ...input])]
    if (value.length) tags[id] = value
    else delete tags[id]
  }
  const next = { ...lib, tags }
  validateLibrary(next)
  return next
}
export const assetKey = (...parts) => 'asset:' + parts.map(encodeURIComponent).join(':')
export function orderList(c) {
  return c ? [c, ...(c.orders || [])] : []
}
export function projectCounts(workspace = {}) {
  const versions = (workspace.boards || []).reduce((n, b) => n + b.versions.length, 0)
  let assetCount = versions + (workspace.batchFiles?.length || 0)
  let resultCount = versions + (workspace.history?.length || 0)
  for (const order of orderList(workspace.commerce))
    for (const p of order.items) {
      assetCount += p.photos.length
      resultCount += Object.values(p.results).filter((r) => r.src).length
    }
  return { assetCount, resultCount }
}
export function variants(r) {
  return [r, ...pastVersions(r)].filter((v) => v?.src)
}
export function buildLibrary(workspace) {
  const { commerce, history = [], trash = [], batchFiles = [], assetLibrary = {} } = workspace
  const rows = [],
    jobs = [],
    deliveries = []
  function add(row) {
    row.tags = assetLibrary.tags?.[row.id] || []
    row.search = [
      row.title,
      row.record?.state && labels[row.record.state],
      row.sku,
      row.order,
      row.batch,
      row.description,
      row.model,
      row.prompt,
      labels[row.state],
      row.at,
      ...row.tags,
      ...(row.links || []).flatMap((l) => [l.platform, '交付V' + l.number, deliveryLabels[l.status]]),
    ]
      .join(' ')
      .normalize()
      .toLowerCase()
    rows.push(row)
  }
  for (const b of workspace.boards || []) {
    const order = b.kind === 'menu' ? '餐饮菜单' : '房源展示'
    for (const [i, v] of b.versions.entries()) {
      const status = boardStatus(v),
        version = i + 1,
        part = {
          order,
          version,
          board: b,
          boardVersion: v,
          at: v.events[0].at,
          title: v.title,
          description: [
            v.subtitle,
            v.detail,
            v.assignee,
            v.sourceName,
            boardStates[status],
            ...v.events.map((e) => e.note),
          ].join(' '),
        }
      add({ ...part, id: assetKey(b.id, v.id, 'src'), state: 'source', src: v.src })
      add({
        ...part,
        id: assetKey(b.id, v.id, 'master'),
        state:
          version !== b.versions.length
            ? 'history'
            : { sent: 'approved', accepted: 'approved', returned: 'rejected' }[status] || status,
        src: v.master,
        accepted: status === 'accepted',
      })
    }
  }
  for (const f of batchFiles)
    add({
      id: assetKey('file', f.id),
      title: f.name || '创作素材',
      src: f.preview,
      state: 'source',
      description: '创作台',
      source: f,
    })
  for (const [list, deleted] of [
    [history, false],
    [trash, true],
  ])
    for (const v of list) {
      add({
        id: assetKey('editor', v.id),
        title: v.versionName || v.subjectName || v.filename || '创作结果',
        src: v.finalSnapshot?.afterUrl || v.afterUrl,
        state: deleted ? 'trash' : v.archived ? 'archived' : v.starred ? 'approved' : 'working',
        editor: v,
        at: v.createdAt,
        model: v.parameters?.model,
        prompt: v.prompt,
        batch: v.taskGroupId || v.batchId,
        description: v.filename,
      })
    }
  for (const c of orderList(commerce)) {
    const oid = orderId(c),
      order = orderName(c),
      links = new Map(),
      taskList = tasks(c)
    jobs.push({ oid, order, archived: !!c.archived, rows: taskList })
    for (const d of c.deliveries || []) {
      deliveries.push({ oid, order, record: d })
      for (const f of d.files) {
        const key = JSON.stringify([f.kind, f.versionId || f.attempt])
        if (!links.has(key)) links.set(key, [])
        links.get(key).push({
          file: f,
          number: d.number,
          status: d.status,
          platform: f.platform,
          hash: f.hash,
          sku: f.sku,
          itemId: f.itemId,
          versionId: f.versionId,
        })
      }
    }
    const states = new Map(taskList.map((t) => [t.id + ':' + t.k, t.state]))
    for (const p of c.items) {
      const common = { oid, order, sku: p.sku, pid: p.id, archived: !!c.archived, product: p }
      const about = [p.color, p.name, categories[p.category]].filter(Boolean).join(' ')
      for (const f of p.photos)
        add({
          ...common,
          id: assetKey(oid, p.id, 'photo', f.id),
          src: f.src,
          title: views[f.view] || '商品参考',
          description: [about, f.name].join(' '),
          state: 'source',
          source: f,
        })
      for (const [k, r] of Object.entries(p.results)) {
        const all = variants(r)
        for (const [i, v] of all.entries()) {
          const version = v.versionId || v.attempt
          const direct = links.get(JSON.stringify([k, version])) || []
          const linked = direct.filter(
            (l) =>
              (l.itemId ? l.itemId === p.id : l.sku === p.sku.trim()) &&
              (l.versionId || all.filter((other) => other.attempt === v.attempt).length === 1),
          )
          add({
            ...common,
            id: assetKey(oid, p.id, k, version),
            group: assetKey(oid, p.id, k),
            title: shots[k].name,
            kind: k,
            src: v.src,
            at: v.createdAt,
            batch: v.batchId,
            description: [about, v.rework?.map((x) => x.reason).join(' '), v.advice?.summary].join(' '),
            model: v.model,
            prompt: v.prompt,
            links: linked,
            record: v,
            version: all.length - i,
            state: v === r ? states.get(p.id + ':' + k) || 'history' : 'history',
            enabled: itemKinds(c, p).includes(k),
          })
        }
      }
    }
  }
  for (const book of commerce?.deliveryHistory || [])
    for (const record of book.deliveries)
      deliveries.push({ oid: book.orderId, order: book.orderName, record, detached: true })
  deliveries.sort((a, b) => String(b.record.events[0]?.at).localeCompare(String(a.record.events[0]?.at)))
  return { rows, jobs, deliveries }
}
export function matchesFilter(r, filter) {
  if (filter === 'trash') return r.state === 'trash'
  if (r.state === 'trash') return false
  if (filter === 'archived') return r.archived || r.state === 'archived'
  if (filter === 'accepted') return r.accepted || r.links?.some((l) => l.status === 'accepted')
  if (filter === 'all') return !r.archived && !['history', 'archived'].includes(r.state)
  return r.state === filter && (!r.archived || filter === 'history')
}
export function searchAssets(rows, filter = 'all', query = '') {
  const words = query.toLowerCase().normalize().trim().split(/\s+/).filter(Boolean)
  return rows.filter(
    (r) =>
      (filter === 'all' && words.length ? r.state !== 'trash' : matchesFilter(r, filter)) &&
      words.every((w) => r.search.includes(w)),
  )
}
// No pixel data or prompts in cross-project search responses.
export function projectHits(workspace, query, limit = 20) {
  const { rows } = buildLibrary(workspace)
  return searchAssets(rows, 'all', query)
    .slice(0, limit)
    .map(({ id, title, sku, state, order }) => ({ id, title, sku, state, order }))
}

// A project index, not a global SKU identity. Two orders may reuse a code or a product id.
export function orderProducts({ rows, jobs }) {
  const products = new Map()
  for (const r of rows) {
    if (!r.product) continue
    const key = JSON.stringify([r.oid, r.pid])
    if (!products.has(key)) {
      const { oid, pid, order, archived, product, sku } = r
      products.set(key, {
        key,
        oid,
        pid,
        order,
        archived,
        sku,
        name: product.name,
        color: product.color,
        preview: product.photos[0]?.src,
        assets: [],
        tasks: [],
        approved: 0,
        lastDelivery: null,
      })
    }
    const item = products.get(key)
    item.assets.push(r.id)
    for (const link of r.links || []) {
      if (!item.lastDelivery || link.number > item.lastDelivery.number) item.lastDelivery = link
    }
  }
  for (const job of jobs)
    for (const t of job.rows) {
      const item = products.get(JSON.stringify([job.oid, t.id]))
      if (!item) continue
      item.tasks.push(t)
      if (t.state === 'approved') item.approved++
    }
  return [...products.values()]
}
