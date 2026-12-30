import { captureVersions, fileRef, pastVersions, versionKey } from './commerce-versions.mjs'
import { plans, applicable, requirement, designs } from './commerce-plans.mjs'
import { validateDeliveries } from './commerce-delivery.mjs'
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
      (row.strictVisual !== undefined && typeof row.strictVisual !== 'boolean') ||
      typeof row.note !== 'string' ||
      row.note.length > 120
    )
      invalid()
    const format = row.format ?? 'jpeg'
    if (!(k === 'shopify' ? ['jpeg', 'png', 'webp'] : ['jpeg']).includes(format)) invalid()
    targets[k] = {
      edge: row.edge,
      limit: row.limit,
      format,
      note: row.note.trim(),
      ...(row.strictVisual ? { strictVisual: true } : {}),
    }
  }
  return { revision: input.revision, targets }
}
export const categories = { goods: '家居日用', shoes: '鞋靴', apparel: '服装' }
export const goals = ['商品详情 · 帮助判断实物', '广告点击 · 突出第一眼记忆点', '品牌形象 · 建立系列风格']
export const verdicts = { fix: '建议返工', check: '需复核', clear: '未见明显异常' }
export const reviewCriteria = { view: '图位与视角', structure: '主体结构', detail: '实物细节' }
export const itemKinds = (c, p) => (p.shotKinds || c.kinds).filter((k) => applicable(p, k))
export const views = {
  front: '正面',
  side: '侧面',
  angle: '斜侧',
  back: '背面',
  detail: '细节',
  sole: '鞋底',
  action: '穿搭动作',
  other: '其他',
}
export const looks = {
  default: '自然展示',
  sport: '户外运动 · 慢跑定格',
  street: '街头通勤 · 自然迈步',
  studio: '纯色影棚 · 静态侧身',
}
export const models = { any: '不限', female: '成年女性', male: '成年男性' }
export const isScene = (k) => k === 'scene' || k === 'still'
export const isEdit = (p, k) => k === 'wear' || p[`${k}Blend`] === 'edit'
export const aiEdge = (p) => p.aiEdge ?? 1024
export const shots = {
  main: { name: '白底主图', note: '保留商品 · 居中排版' },
  alpha: { name: '透明底图', note: 'PNG · 品牌素材' },
  detail: { name: '细节特写', note: '细节实拍或中心裁切' },
  feature: { name: '卖点图', note: '仅排版已确认文案' },
  still: { name: '静物摄影', note: 'AI 静物背景 · 原商品合成', ai: 'generate' },
  scene: { name: '生活场景', note: 'AI 环境 · 原商品合成', ai: 'generate' },
  wear: { name: '穿搭 / 上脚', note: 'AI 示意 · 须核实款式', ai: 'edit' },
  side: { name: '侧面视图', view: 'side', note: '使用已标注的侧面图' },
  angle: { name: '斜侧视图', view: 'angle', note: '使用已标注的斜侧图' },
  back: { name: '背面视图', view: 'back', note: '使用已标注的背面图' },
  sole: { name: '鞋底视图', view: 'sole', note: '只使用鞋底实拍' },
}
export const aiMode = (p, k) => (isEdit(p, k) ? 'edit' : shots[k].ai)
export const usesModel = (k, processing) => !!shots[k].ai || processing === 'edit'
export function processLabel(p, k, r) {
  // The current selection may differ from the pixels that are still on screen.
  if (r?.src) {
    if (r.processing === 'edit' || r.processing === 'wear') return 'AI 直出'
    if (r.processing === 'composite') return 'AI 背景＋原图合成'
    if (!r.processing && shots[k].ai) return '历史 AI 任务 · 方式未记录'
    if (k === 'detail') return r.notes?.some((n) => n.includes('中心区域')) ? '本地中心裁切' : '本地实拍裁切'
    return '本地处理'
  }
  if (isEdit(p, k)) return 'AI 直出'
  return shots[k].ai ? 'AI 背景＋原图合成' : '本地处理'
}
export const configurableShots = Object.keys(shots).filter((k) => k !== 'wear')
const blendSettings = (edit) =>
  Object.fromEntries(configurableShots.map((k) => [k + 'Blend', edit ? 'edit' : isScene(k) ? 'composite' : 'local']))
export const productionModes = {
  professional: { ...blendSettings(true), localOnly: false },
  fidelity: { ...blendSettings(false), localOnly: false },
  economy: { ...blendSettings(false), localOnly: true },
}
export function selectedMode(p, kinds = configurableShots) {
  if (p.localOnly) return 'economy'
  const active = kinds.filter((k) => k !== 'wear')
  if (active.every((k) => isEdit(p, k))) return 'professional'
  if (active.every((k) => !isEdit(p, k))) return 'fidelity'
  return 'custom'
}
// An explicit, per-SKU upgrade. Leave approved images, queued work and existing AI jobs alone.
export function directUpgrade(p, kinds) {
  if (p.localOnly || Object.values(p.results).some((r) => ['running', 'uncertain'].includes(r.state))) return []
  return kinds.filter(
    (k) => applicable(p, k) && !isEdit(p, k) && !['approved', 'rejected'].includes(p.results[k]?.state),
  )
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
    // Missing blend fields on saved SKUs retain their original local/composite recipes.
    ...productionModes.professional,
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
export function validateCommerce(c, nested = false) {
  const fail = () => {
    throw Error('电商项目格式无效，请核对商品、图片及交付方案。')
  }
  if (
    c?.version !== 1 ||
    (c.scheme !== undefined && (typeof c.scheme !== 'string' || !Object.hasOwn(plans, c.scheme))) ||
    (c.deliveries !== undefined && !validateDeliveries(c.deliveries)) ||
    !options(c.platforms, channels) ||
    !options(c.kinds, shots) ||
    !validText(c.style, 240) ||
    !Array.isArray(c.items) ||
    c.items.length > 50
  )
    fail()
  if (
    (c.orderId !== undefined && !validId(c.orderId)) ||
    (c.orderName !== undefined && !validText(c.orderName, 48)) ||
    (c.archived !== undefined && typeof c.archived !== 'boolean')
  )
    fail()
  if (c.orders !== undefined) {
    if (
      nested ||
      !Array.isArray(c.orders) ||
      c.orders.length > 99 ||
      [c, ...c.orders].filter((o) => !o?.archived).length > 10
    )
      fail()
    const orderIds = new Set([c.orderId || 'original'])
    for (const o of c.orders) {
      validateCommerce(o, true)
      const id = o.orderId || 'original'
      if (orderIds.has(id)) fail()
      orderIds.add(id)
    }
  }
  if (
    c.run !== undefined &&
    (!validId(c.run?.id) ||
      !validText(c.run.startedAt, 40) ||
      !Array.isArray(c.run.rows) ||
      c.run.rows.length > 600 ||
      c.run.rows.some(
        (r) => !validId(r?.id) || !Object.hasOwn(shots, r.k) || !validText(r.recipe, 4096) || !validText(r.before, 80),
      ))
  )
    fail()
  if (c.rules !== undefined) cleanRules(c.rules)
  const ids = new Set()
  for (const p of c.items) {
    if (
      !validId(p?.id) ||
      ids.has(p.id) ||
      !validText(p.sku, 60) ||
      (p.catalog !== undefined &&
        (!validId(p.catalog?.workspaceId) || !Number.isSafeInteger(p.catalog.id) || p.catalog.id < 1 ||
          !Number.isSafeInteger(p.catalog.revision) || p.catalog.revision < 1)) ||
      !validText(p.name, 80) ||
      !validText(p.color, 40) ||
      !validText(p.feature, 48) ||
      (p.shotKinds !== undefined && !options(p.shotKinds, shots)) ||
      (p.direction !== undefined &&
        (!goals.includes(p.direction?.goal) ||
          !validText(p.direction.intent, 300) ||
          !validText(p.direction.summary, 240) ||
          !validText(p.direction.evidence, 500) ||
          (p.direction.video !== undefined && !validText(p.direction.video, 140)) ||
          !p.direction.purposes ||
          typeof p.direction.purposes !== 'object' ||
          Array.isArray(p.direction.purposes) ||
          Object.entries(p.direction.purposes).some(([k, v]) => !Object.hasOwn(shots, k) || !validText(v, 80)) ||
          !['manual', 'vision'].includes(p.direction.source))) ||
      typeof p.category !== 'string' ||
      !Object.hasOwn(categories, p.category) ||
      configurableShots.some(
        (k) => ![undefined, isScene(k) ? 'composite' : 'local', 'edit'].includes(p[`${k}Blend`]),
      ) ||
      (p.localOnly !== undefined && typeof p.localOnly !== 'boolean') ||
      (p.protectLight !== undefined && typeof p.protectLight !== 'boolean') ||
      Object.keys(shots).some((k) => p[`${k}Brief`] !== undefined && !validText(p[`${k}Brief`], 200)) ||
      ![undefined, 1024, 2048].includes(p.aiEdge) ||
      (p.removeShadow !== undefined && typeof p.removeShadow !== 'boolean') ||
      (p.ground !== undefined && (!Number.isInteger(p.ground) || p.ground < 60 || p.ground > 94)) ||
      (p.look !== undefined && !Object.keys(looks).includes(p.look)) ||
      Object.entries(designs).some(
        ([k, choices]) => p[k + 'Design'] !== undefined && !Object.keys(choices).includes(p[k + 'Design']),
      ) ||
      (p.modelType !== undefined && !Object.keys(models).includes(p.modelType)) ||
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
        (photo.editorResultId !== undefined && (!validText(photo.editorResultId, 200) || !photo.editorResultId)) ||
        (photo.original !== undefined && !fileRef(photo.original, 20)) ||
        photoIds.has(photo.id) ||
        typeof photo.view !== 'string' ||
        !Object.hasOwn(views, photo.view) ||
        !image(photo.src) ||
        !validText(photo.name, 200)
      )
        fail()
      photoIds.add(photo.id)
    }
    if (
      p.primaryRefs !== undefined &&
      (!p.primaryRefs ||
        typeof p.primaryRefs !== 'object' ||
        Array.isArray(p.primaryRefs) ||
        Object.entries(p.primaryRefs).some(
          ([k, id]) => !Object.hasOwn(shots, k) || !p.photos.some((f) => f.id === id && canLead(k, f)),
        ))
    )
      fail()
    for (const [k, current] of Object.entries(p.results)) validateResult(k, current, p, fail)
  }
  if (nested && (c.recycle !== undefined || c.deliveryHistory !== undefined)) fail()
  if (c.recycle !== undefined || c.deliveryHistory !== undefined) validateRecycle(c, fail)
}
function validateRecycle(c, fail) {
  const { recycle = [], deliveryHistory = [] } = c
  if (
    !Array.isArray(recycle) ||
    recycle.length > 5000 ||
    !Array.isArray(deliveryHistory) ||
    deliveryHistory.length > 1000
  )
    fail()
  const active = new Set([c, ...(c.orders || [])].map((o) => o.orderId || 'original'))
  const books = new Set(),
    ids = new Set(),
    orders = new Set(active)
  for (const b of deliveryHistory) {
    if (
      !validId(b?.orderId) ||
      active.has(b.orderId) ||
      books.has(b.orderId) ||
      !validText(b.orderName, 48) ||
      !validateDeliveries(b.deliveries)
    )
      fail()
    books.add(b.orderId)
  }
  const position = (e, max) => Number.isInteger(e.index) && e.index >= 0 && e.index < max
  const pending = (r) => ['running', 'uncertain'].includes(r.state)
  for (const e of recycle) {
    if (
      !validId(e?.id) ||
      ids.has(e.id) ||
      !validId(e.oid) ||
      !validText(e.order, 48) ||
      !Number.isSafeInteger(e.at) ||
      e.at < 0 ||
      e.at > 8640000000000000
    )
      fail()
    ids.add(e.id)
    if (e.placeholder !== undefined && (e.type !== 'order' || !validId(e.placeholder))) fail()
    if (e.type === 'order' || e.type === 'item' || e.type === 'archive') {
      if (e.k !== undefined || e.base !== undefined) fail()
      const order = e.type === 'order' ? e.data : { ...emptyCommerce(), items: [e.data] }
      validateCommerce(order, true)
      if (e.type === 'order') {
        if (
          orders.has(e.oid) ||
          (order.orderId || 'original') !== e.oid ||
          !position(e, 100) ||
          order.deliveries !== undefined ||
          order.run !== undefined
        )
          fail()
        orders.add(e.oid)
      } else if (e.pid !== e.data.id || !position(e, 50)) fail()
      if (order.items.some((p) => Object.values(p.results).some(pending))) fail()
    } else {
      if (!validId(e.pid) || !validText(e.sku, 60) || typeof e.k !== 'string' || !Object.hasOwn(shots, e.k)) fail()
      if (e.type === 'slot') {
        if (!position(e, Object.keys(shots).length) || typeof e.inherited !== 'boolean' || e.base !== undefined) fail()
      } else if (
        e.type !== 'result' ||
        !e.data ||
        e.data.previous ||
        e.data.older ||
        (e.base !== undefined && !validId(e.base))
      )
        fail()
      if (e.data !== undefined) {
        validateResult(e.k, e.data, null, fail)
        if (pending(e.data)) fail()
      }
    }
  }
  if (recycle.some((e) => !orders.has(e.oid))) fail()
}
function validateResult(k, current, p, fail) {
  if (!Object.hasOwn(shots, k) || !current) fail()
  if (
    current.older !== undefined &&
    (!current.previous || !Array.isArray(current.older) || current.older.length > 198 || current.older.some((v) => !v))
  )
    fail()
  const versions = [current, ...pastVersions(current)]
  if (new Set(versions.map(versionKey)).size !== versions.length) fail()
  for (const r of versions) {
    if (
      !validId(r.attempt) ||
      !validText(r.recipe, 4096) ||
      !['running', 'review', 'approved', 'failed', 'uncertain', 'rejected'].includes(r.state)
    )
      fail()
    const completed = ['approved', 'review', 'rejected'].includes(r.state)
    if (r !== current && (!completed || r.previous != null || r.older != null)) fail()
    if (
      (r.versionId !== undefined && !validId(r.versionId)) ||
      (r.parentVersionId !== undefined && !validId(r.parentVersionId)) ||
      (r.prompt !== undefined && !validText(r.prompt, 20000))
    )
      fail()
    if (r.refIds !== undefined && (!Array.isArray(r.refIds) || r.refIds.length > 8 || !r.refIds.every(validId))) fail()
    if (completed ? !image(r.src) : r.src != null) fail()
    if (r.state === 'uncertain' && (!p || !aiMode(p, k))) fail()
    if (r.notes != null && (!Array.isArray(r.notes) || r.notes.some((n) => !validText(n, 200)))) fail()
    if (r.processing != null && !['composite', 'edit', 'wear', 'local'].includes(r.processing)) fail()
    if (r.modelEdge != null && (!Number.isInteger(r.modelEdge) || r.modelEdge <= 0 || r.modelEdge > 32768)) fail()
    if (r.verified != null && typeof r.verified !== 'boolean') fail()
    if (r.reused != null && typeof r.reused !== 'boolean') fail()
    if (
      r.rework !== undefined &&
      (!Array.isArray(r.rework) ||
        r.rework.length > 50 ||
        r.rework.some((entry) => !validText(entry?.reason, 250) || !validId(entry.attempt) || !validText(entry.at, 40)))
    )
      fail()
    if (r.batchId !== undefined && !validId(r.batchId)) fail()
    const a = r.advice
    if (
      a !== undefined &&
      (!completed ||
        typeof a?.verdict !== 'string' ||
        !Object.hasOwn(verdicts, a.verdict) ||
        !validText(a.summary, 240) ||
        !validText(a.evidence, 500) ||
        !validText(a.brief, 200) ||
        (a.criteria !== undefined &&
          (!a.criteria ||
            Object.keys(a.criteria).length !== 3 ||
            Object.keys(reviewCriteria).some(
              (key) => typeof a.criteria[key] !== 'string' || !Object.hasOwn(verdicts, a.criteria[key]),
            ))) ||
        !validText(a.key, 16384) ||
        !validText(a.at, 40))
    )
      fail()
    if (r.cloud !== undefined && typeof r.cloud !== 'boolean') fail()
    if (r.model != null && !validText(r.model, 512)) fail()
    if (r.approvedAt != null && !validText(r.approvedAt, 48)) fail()
    if (r.reviewKey != null && !validText(r.reviewKey, 16384)) fail()
    if (r.error != null && !validText(r.error, 500)) fail()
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
// A detail, sole or action shot is evidence, not a catalogue silhouette.
export function canLead(k, photo) {
  if (shots[k].view) return photo.view === shots[k].view
  if (k === 'detail') return true
  if (k === 'wear' && photo.view === 'action') return true
  return !['sole', 'detail', 'action'].includes(photo.view)
}
export function primaryRefsFor(photos, refs = {}) {
  return Object.fromEntries(Object.entries(refs).filter(([k, id]) => photos.some((f) => f.id === id && canLead(k, f))))
}
export function orderedPhotos(p, k) {
  const full = p.category === 'shoes' ? ['side', 'angle', 'front'] : ['front', 'angle', 'side']
  const target = shots[k].view || (k === 'detail' ? 'detail' : null)
  const priority = [target, ...full, 'other', 'back', 'action', 'detail', 'sole']
  const rank = (f) => (f.id === p.primaryRefs?.[k] && canLead(k, f) ? -1 : priority.indexOf(f.view))
  // Stable ties only: never rearrange the uploaded photos or other slots.
  return [...p.photos].sort((a, b) => rank(a) - rank(b))
}
export function photoFor(p, k) {
  return orderedPhotos(p, k)[0]
}
export function recipe(p, k, style) {
  return recipeWithPhoto(p, k, style, photoFor(p, k))
}
function recipeWithPhoto(p, k, style, photo) {
  const fields = [
    ruleVersion,
    k,
    p.category,
    p.color,
    photo.id,
    photo.view,
    k === 'wear' ? p.photos.map((f) => [f.id, f.view]) : k === 'detail' ? null : p.tolerance,
    k === 'feature' ? p.feature : null,
    aiMode(p, k) ? [isScene(k) || k === 'wear' || k === 'feature' ? style : '', p.name] : null,
  ]
  // Keep beta.1 recipes byte-identical for default settings, including jobs in flight.
  if (k !== 'wear' && isEdit(p, k)) {
    fields[6] = p.photos.map((f) => [f.id, f.view])
    fields.push('edit')
  } else if (k !== 'wear' && k !== 'detail') {
    if (p.protectLight === false) fields.push('manual-cutout')
    if (p.removeShadow === false) fields.push('keep-shadow')
    if (isScene(k) && p.ground != null) fields.push(['ground', p.ground])
  }
  if (k === 'wear' && ((p.look || 'default') !== 'default' || (p.modelType || 'any') !== 'any'))
    fields.push([p.look || 'default', p.modelType || 'any'])
  if (isEdit(p, k) && p[`${k}Brief`]?.trim()) fields.push(['brief', p[`${k}Brief`].trim()])
  if (aiMode(p, k) && aiEdge(p) !== 1024) fields.push(['edge', aiEdge(p)])
  if (p.primaryRefs?.[k]) fields.push(['pinned', photo.id])
  if (isScene(k) && p[k + 'Design']) fields.push(['design', p[k + 'Design']])
  return JSON.stringify(fields)
}
// Keep previously billed multi-image edits and decisions valid only if every
// original recipe field still matches. New attempts always use the new routing.
export function matchingSource(p, k, style) {
  const saved = p.results[k]?.recipe
  const primary = photoFor(p, k)
  if (saved === recipeWithPhoto(p, k, style, primary)) return primary
  if (!isEdit(p, k) || p.primaryRefs?.[k] || p.photos.length < 2) return null
  const view = shots[k].view || (k === 'detail' ? 'detail' : null)
  const legacy = p.photos.find((f) => f.view === view) || p.photos[0]
  return legacy !== primary && saved === recipeWithPhoto(p, k, style, legacy) ? legacy : null
}
// Reusing a previously billed background is allowed only for local placement changes.
export function canRecompose(p, k, style) {
  const r = p.results[k]
  if (!isScene(k) || isEdit(p, k) || !r?.src || !validId(r.receipt?.jobId) || r.processing === 'edit') return false
  try {
    const fields = JSON.parse(r.recipe)
    return (
      Array.isArray(fields) &&
      typeof fields[6] === 'number' &&
      fields.slice(9).every((v) => v !== 'edit') &&
      recipe(
        {
          ...p,
          tolerance: fields[6],
          protectLight: !fields.includes('manual-cutout'),
          removeShadow: !fields.includes('keep-shadow'),
          ground: fields.find((v) => Array.isArray(v) && v[0] === 'ground')?.[1],
        },
        k,
        style,
      ) === r.recipe
    )
  } catch {
    return false
  }
}
export function shotNote(p, k) {
  return isEdit(p, k) ? 'AI 直出 · 核对商品细节' : shots[k].note
}
export function shotIssue(p, k) {
  if (shots[k].view && !p.photos.some((photo) => photo.view === shots[k].view)) return `缺少${views[shots[k].view]}实拍`
  if (k === 'sole' && p.category !== 'shoes') return '仅适用于鞋靴'
  if (k === 'feature' && !p.feature.trim()) return '请填写商品卖点'
  if (k === 'wear' && p.category === 'goods') return '穿搭仅适用于鞋靴与服装'
  if (!p.photos.some((f) => canLead(k, f))) return '缺少完整商品视角，请补充全貌照或核对视角标注'
  return ''
}
export function stateFor(c, p, k) {
  const r = p.results[k]
  if (!r) return 'todo'
  if (['uncertain', 'running'].includes(r.state)) return r.state
  if (r.state === 'rejected') return 'rejected'
  if (!matchingSource(p, k, c.style)) return r.state === 'failed' ? 'todo' : 'stale'
  if (r.state === 'approved' && (requirement(c, p, k) || shotIssue(p, k) || (isEdit(p, k) && r.verified !== true)))
    return 'review'
  if (r.state === 'approved' && (!reviewMatches(c, p, k, r.reviewKey) || skuProblem(c.items, p))) return 'review'
  return r.state
}
export function tasks(c, items = c.items) {
  return items.flatMap((p) =>
    itemKinds(c, p).map((k) => ({
      id: p.id,
      k,
      sku: p.sku,
      batchId: p.results[k]?.batchId,
      state: stateFor(c, p, k),
      ai: aiMode(p, k),
      paused: !!(p.localOnly && aiMode(p, k)),
      edge: aiEdge(p),
      reuse: canRecompose(p, k, c.style),
      issue: skuProblem(c.items, p) || requirement(c, p, k) || shotIssue(p, k),
    })),
  )
}
// A double underscore is deliberate: do not guess that similarly named colour variants are views.
export function groupViews(photos, existing, category) {
  const groups = new Map()
  for (const photo of photos) {
    const match = /^(.+)__(front|angle|side|back|detail|sole|action|other)\.[^.]+$/i.exec(photo.name)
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
      format: aiMode(p, k) ? 'jpeg' : format || 'jpeg',
      role,
      review: note ? `${review} · ${note}` : review,
      ...(k === 'main' && rules.targets[key].strictVisual ? { strictVisual: true } : {}),
    }
  })
}
export function reviewKey(c, p, k) {
  const current = p.results[k]
  return JSON.stringify([
    p.sku,
    p.name,
    current && matchingSource(p, k, c.style) ? current.recipe : recipe(p, k, c.style),
  ])
}
function reviewMatches(c, p, k, key) {
  const expected = reviewKey(c, p, k)
  if (key === expected) return true
  // Older projects embedded channel checks in their approval key.
  try {
    const parts = JSON.parse(key)
    return (
      Array.isArray(parts) &&
      parts.length === 4 &&
      Array.isArray(parts[3]) &&
      JSON.stringify(parts.slice(0, 3)) === expected
    )
  } catch {
    return false
  }
}
export function pendingSpecs(c, list) {
  const rows = []
  for (const t of list) {
    const p = c.items.find((row) => row.id === t.id),
      checks = p.results[t.k]?.checks
    for (const spec of deliverySpecs(p, t.k, c.platforms, c.rules))
      if (!Array.isArray(checks) || !checks.some((v) => v?.signature === JSON.stringify(spec)))
        rows.push({ ...t, spec })
  }
  return rows
}
export function approved(c, p, k) {
  return stateFor(c, p, k) === 'approved'
}
export function updateResult(c, id, k, value) {
  return { ...c, items: c.items.map((p) => (p.id !== id ? p : { ...p, results: { ...p.results, [k]: value } })) }
}
export function beginAttempt(c, id, k, attempt, batchId) {
  const p = c.items.find((item) => item.id === id),
    old = p.results[k]
  if (['running', 'uncertain'].includes(old?.state)) throw Error('请先核对原任务，不能重复提交')
  const history = captureVersions(old)
  return updateResult(c, id, k, {
    attempt,
    ...(batchId ? { batchId } : {}),
    ...(old?.rework ? { rework: old.rework } : {}),
    state: 'running',
    recipe: recipe(p, k, c.style),
    ...history,
    ...(history.previous ? { parentVersionId: versionKey(history.previous) } : {}),
  })
}
export function recoverCommerce(c) {
  for (const order of c.orders || []) recoverCommerce(order)
  for (const p of c.items)
    for (const [k, r] of Object.entries(p.results))
      if (r.state === 'running') {
        r.state = aiMode(p, k) ? 'uncertain' : 'failed'
        r.error = aiMode(p, k) ? '上次任务中断，请找回原任务，不要重复扣费' : '本地处理中断，可重新生产'
      }
}

// Only use explicit filename cues for categories. Never guess an unlabelled front view.
export function photoLabels(name) {
  const stem = name.toLowerCase().replace(/\.[^.]+$/, '')
  const category = /鞋|sneaker|shoe|boot/.test(stem)
    ? 'shoes'
    : /服装|连衣裙|外套|衬衫|裤|shirt|jacket|dress/.test(stem)
      ? 'apparel'
      : undefined
  const view = Object.entries(views).find(
    ([key, label]) => stem.includes(label) || stem.split(/[_ .-]/).includes(key),
  )?.[0]
  return { category, view }
}

export function nextReview(list, current) {
  const start = list.indexOf(current)
  return [...list.slice(start + 1), ...list.slice(0, start)].find((t) => t.state === 'review' && !t.issue)
}
export function returnVersion(result, reason, now = new Date().toISOString()) {
  if (!result?.src || !reason.trim() || reason.length > 250) throw Error('请填写返工原因')
  return {
    ...result,
    state: 'rejected',
    verified: false,
    reviewKey: undefined,
    rework: [...(result.rework || []), { attempt: result.attempt, at: now, reason: reason.trim() }].slice(-50),
  }
}
