// These are Studio delivery presets, not a claim that a marketplace accepts an item.
export const ruleVersion = 'commerce-1'
export const channels = {
  amazon: {
    name: 'Amazon US',
    edge: 2000,
    limit: 8,
    source: 'https://sellercentral.amazon.com/help/hub/reference/external/G1881',
  },
  shopify: {
    name: 'Shopify',
    edge: 2048,
    limit: 18,
    source: 'https://help.shopify.com/en/manual/products/product-media/product-media-types',
  },
  tiktok: { name: 'TikTok Shop US', edge: 1600, limit: 5, source: 'https://seller-us.tiktok.com/university/' },
}
export function defaultRules() {
  return {
    revision: 1,
    targets: Object.fromEntries(
      Object.entries(channels).map(([k, v]) => [k, { edge: v.edge, limit: v.limit, format: 'jpeg', note: '' }]),
    ),
  }
}
export function cleanRules(input) {
  const invalid = () => {
    throw Object.assign(Error('交付规则无效，请核对版本、像素、体积与备注'), { status: 400 })
  }
  if (!Number.isSafeInteger(input?.revision) || input.revision < 1) invalid()
  const targets = {}
  for (const [k, channel] of Object.entries(channels)) {
    const row = input.targets?.[k]
    if (
      !Number.isInteger(row?.edge) ||
      row.edge < 1024 ||
      row.edge > 2048 ||
      !Number.isInteger(row.limit) ||
      row.limit < 1 ||
      row.limit > channel.limit ||
      typeof row.note !== 'string' ||
      row.note.length > 120
    )
      invalid()
    const format = row.format ?? 'jpeg'
    if (!(k === 'shopify' ? ['jpeg', 'png', 'webp'] : ['jpeg']).includes(format)) invalid()
    targets[k] = { edge: row.edge, limit: row.limit, format, note: row.note.trim() }
  }
  return { revision: input.revision, targets }
}
export const categories = { goods: '家居日用', shoes: '鞋靴', apparel: '服装' }
export const views = {
  front: '正面',
  side: '侧面',
  angle: '斜侧',
  back: '背面',
  detail: '细节',
  sole: '鞋底',
  other: '其他',
}
export const shots = {
  main: { name: '白底主图', note: '保留商品 · 居中排版' },
  alpha: { name: '透明底图', note: 'PNG · 品牌素材' },
  detail: { name: '实拍细节', note: '细节实拍或中心裁切' },
  feature: { name: '卖点图', note: '仅排版已确认文案' },
  still: { name: '静物摄影', note: 'AI 影棚 · 原商品合成', ai: 'generate' },
  scene: { name: '生活场景', note: 'AI 环境 · 原商品合成', ai: 'generate' },
  wear: { name: '穿搭 / 上脚', note: 'AI 示意 · 须核实款式', ai: 'edit' },
}
export function emptyCommerce() {
  return {
    version: 1,
    items: [],
    platforms: ['amazon', 'shopify', 'tiktok'],
    kinds: ['main', 'alpha', 'detail'],
    style: '自然柔光，浅色中性背景，极简构图',
  }
}
export function newItem(sku, photos, category = 'goods') {
  return {
    id: crypto.randomUUID(),
    sku,
    photos,
    category,
    name: '',
    color: '',
    feature: '',
    tolerance: 28,
    results: {},
  }
}
const validText = (s, n) => typeof s === 'string' && s.length <= n
const validId = (s) => typeof s === 'string' && /^[\w-]{1,80}$/.test(s)
const image = (s) => typeof s === 'string' && /^(data:image\/(png|jpeg|webp);base64,|blob:\/\/)/.test(s)
const options = (list, map) =>
  Array.isArray(list) &&
  list.length > 0 &&
  list.length === new Set(list).size &&
  list.every((k) => typeof k === 'string' && Object.hasOwn(map, k))
export function validateCommerce(c) {
  const fail = () => {
    throw Error('电商项目格式无效，请核对商品、图片及交付方案。')
  }
  if (
    c?.version !== 1 ||
    !options(c.platforms, channels) ||
    !options(c.kinds, shots) ||
    !validText(c.style, 240) ||
    !Array.isArray(c.items) ||
    c.items.length > 50
  )
    fail()
  if (c.rules !== undefined) cleanRules(c.rules)
  const ids = new Set()
  for (const p of c.items) {
    if (
      !validId(p?.id) ||
      ids.has(p.id) ||
      !validText(p.sku, 60) ||
      !validText(p.name, 80) ||
      !validText(p.color, 40) ||
      !validText(p.feature, 48) ||
      typeof p.category !== 'string' ||
      !Object.hasOwn(categories, p.category) ||
      !Number.isInteger(p.tolerance) ||
      p.tolerance < 0 ||
      p.tolerance > 100 ||
      !Array.isArray(p.photos) ||
      !p.photos.length ||
      p.photos.length > 8 ||
      !p.results ||
      typeof p.results !== 'object' ||
      Array.isArray(p.results)
    )
      fail()
    ids.add(p.id)
    const photoIds = new Set()
    for (const photo of p.photos) {
      if (
        !validId(photo?.id) ||
        photoIds.has(photo.id) ||
        typeof photo.view !== 'string' ||
        !Object.hasOwn(views, photo.view) ||
        !image(photo.src) ||
        !validText(photo.name, 200)
      )
        fail()
      photoIds.add(photo.id)
    }
    for (const [k, current] of Object.entries(p.results)) {
      if (!Object.hasOwn(shots, k) || !current) fail()
      const versions = current.previous == null ? [current] : [current, current.previous]
      for (const r of versions) {
        if (
          !validId(r.attempt) ||
          !validText(r.recipe, 4096) ||
          !['running', 'review', 'approved', 'failed', 'uncertain', 'rejected'].includes(r.state)
        )
          fail()
        const completed = ['approved', 'review', 'rejected'].includes(r.state)
        if (r !== current && (!completed || r.previous != null)) fail()
        if (completed ? !image(r.src) : r.src != null) fail()
        if (r.state === 'uncertain' && !shots[k].ai) fail()
        if (r.notes != null && (!Array.isArray(r.notes) || r.notes.some((n) => !validText(n, 200)))) fail()
        if (r.model != null && !validText(r.model, 512)) fail()
        if (r.approvedAt != null && !validText(r.approvedAt, 48)) fail()
        if (r.reviewKey != null && !validText(r.reviewKey, 16384)) fail()
        if (r.error != null && !validText(r.error, 500)) fail()
      }
    }
  }
}
export function skuProblem(items, p) {
  const sku = p.sku.trim()
  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,59}$/u.test(sku) || /\.$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(sku))
    return 'SKU 请使用文字、数字、点、横线或下划线'
  if (
    items.some(
      (other) => other.id !== p.id && other.sku.trim().normalize().toLowerCase() === sku.normalize().toLowerCase(),
    )
  )
    return 'SKU 重复，请修改后继续'
  return ''
}
export function photoFor(p, k) {
  return (k === 'detail' && p.photos.find((photo) => photo.view === 'detail')) || p.photos[0]
}
export function recipe(p, k, style) {
  return JSON.stringify([
    ruleVersion,
    k,
    p.category,
    p.color,
    photoFor(p, k).id,
    photoFor(p, k).view,
    k === 'wear' ? p.photos.map((f) => [f.id, f.view]) : k === 'detail' ? null : p.tolerance,
    k === 'feature' ? p.feature : null,
    shots[k].ai ? [style, p.name] : null,
  ])
}
export function stateFor(c, p, k) {
  const r = p.results[k]
  if (!r) return 'todo'
  if (['uncertain', 'running'].includes(r.state)) return r.state
  if (r.recipe !== recipe(p, k, c.style)) return 'stale'
  if (r.state === 'approved' && (r.reviewKey !== reviewKey(c, p, k) || skuProblem(c.items, p))) return 'review'
  return r.state
}
export function tasks(c, items = c.items) {
  return items.flatMap((p) =>
    c.kinds.map((k) => ({
      id: p.id,
      k,
      sku: p.sku,
      state: stateFor(c, p, k),
      ai: shots[k].ai,
      issue:
        skuProblem(c.items, p) ||
        (k === 'feature' && !p.feature.trim()
          ? '请填写商品卖点'
          : k === 'wear' && p.category === 'goods'
            ? '穿搭仅适用于鞋靴与服装'
            : ''),
    })),
  )
}
// A double underscore is deliberate: do not guess that similarly named colour variants are views.
export function groupViews(photos, existing, category) {
  const groups = new Map()
  for (const photo of photos) {
    const match = /^(.+)__(front|angle|side|back|detail|sole|other)\.[^.]+$/i.exec(photo.name)
    if (!match) throw Error('分组导入请按 SKU__front.jpg、SKU__side.jpg 等命名')
    const [, sku, view] = match
    if (!groups.has(sku)) groups.set(sku, [])
    const group = groups.get(sku)
    if (group.length >= 8 || group.some((f) => f.view === view.toLowerCase())) throw Error(`${sku} 超出 8 张或视角重复`)
    group.push({ ...photo, view: view.toLowerCase() })
  }
  const rows = []
  for (const [sku, group] of groups) {
    group.sort((a, b) => Number(b.view === 'front') - Number(a.view === 'front'))
    const row = newItem(sku, group, category)
    const issue = skuProblem([...existing, ...rows], row)
    if (issue) throw Error(`${sku} · ${issue}`)
    rows.push(row)
  }
  return rows
}
export function deliverySpecs(p, k, platforms, rules = defaultRules()) {
  if (k === 'alpha')
    return [{ platform: 'assets', role: '透明素材', edge: 2048, format: 'png', limit: 24, review: '非平台主图' }]
  return platforms.map((key) => {
    const { edge, limit, note, format } = rules.targets[key]
    const review =
      k === 'main' && key === 'amazon'
        ? {
            goods: '核实完整商品、配件数量及白底',
            shoes: '核实单鞋、朝向及展示角度',
            apparel: '核实类目是否要求真人上身，平铺图不自动作为主图',
          }[p.category]
        : k === 'wear'
          ? '人工核实穿搭、外观和 AI 披露，不作为主图'
          : k === 'feature'
            ? '核对文字真实性及站点图文限制'
            : '核对商品与站点类目要求'
    const role = k === 'main' ? (key === 'amazon' && p.category === 'apparel' ? '副图' : '主图候选') : '副图'
    return {
      platform: key,
      edge,
      limit,
      format: shots[k].ai ? 'jpeg' : format || 'jpeg',
      role,
      review: note ? `${review} · ${note}` : review,
    }
  })
}
export function reviewKey(c, p, k) {
  return JSON.stringify([p.sku, p.name, recipe(p, k, c.style), deliverySpecs(p, k, c.platforms, c.rules)])
}
export function approved(c, p, k) {
  return stateFor(c, p, k) === 'approved'
}
export function updateResult(c, id, k, value) {
  return { ...c, items: c.items.map((p) => (p.id !== id ? p : { ...p, results: { ...p.results, [k]: value } })) }
}
export function beginAttempt(c, id, k, attempt) {
  const p = c.items.find((item) => item.id === id),
    old = p.results[k]
  if (['running', 'uncertain'].includes(old?.state)) throw Error('请先核对原任务，不能重复提交')
  const previous = old?.src ? { ...old, previous: undefined } : old?.previous
  return updateResult(c, id, k, { attempt, state: 'running', recipe: recipe(p, k, c.style), previous })
}
export function recoverCommerce(c) {
  for (const p of c.items)
    for (const [k, r] of Object.entries(p.results))
      if (r.state === 'running') {
        r.state = shots[k].ai ? 'uncertain' : 'failed'
        r.error = shots[k].ai ? '上次任务中断，请找回原任务，不要重复扣费' : '本地处理中断，可重新生产'
      }
}
