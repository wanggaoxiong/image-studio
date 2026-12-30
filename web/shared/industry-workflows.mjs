import { channels, emptyCommerce, newItem, shots, tasks, validateCommerce } from './commerce.mjs'
import { plans } from './commerce-plans.mjs'
import { orderName, switchOrder } from './commerce-orders.mjs'

// These describe business workflows, not the editor's generate / retouch tools.
// Only registered production modules can open a workbench. Preview entries have no write path.
export const workflows = [
  { id: 'studio', name: '自由创作', icon: 'pen', description: '单张创作、对比和精修', stage: 'editor' },
  {
    id: 'commerce',
    name: '电商套图',
    icon: 'bag',
    stage: 'active',
    description: '批次管理与分款交付',
    steps: ['商品建档', '套图生产', '对比审核', '分款交付'],
    output: '按 SKU 和渠道打包，附交付清单',
    presets: Object.entries(plans).map(([id, plan]) => ({
      ...plan,
      id,
      scheme: id,
      outputs: plan.kinds.map((k) => shots[k].name),
    })),
  },
  {
    id: 'menu',
    name: '餐饮菜单',
    icon: 'dish',
    stage: 'active',
    description: '按门店与菜品组织拍摄',
    steps: ['录入菜品', '编排菜单', '门店确认'],
    output: '实拍菜单卡 · 按版本导出 JPG',
    presets: [
      {
        id: 'dine-in',
        name: '门店菜单',
        brief: '菜品实拍、份量和价格表',
        outputs: ['菜品实拍', '门店名与价格', '竖版菜单卡'],
        check: '核对食材、实际份量和门店价格。',
      },
      {
        id: 'takeaway',
        name: '外卖上新',
        brief: '餐盒实拍、配菜和套餐清单',
        outputs: ['单品或套餐实拍', '外卖方图'],
        check: '核对餐盒规格、配菜和套餐数量。',
      },
    ],
  },
  {
    id: 'property',
    name: '房源展示',
    icon: 'house',
    stage: 'active',
    description: '按房源与房间整理实拍',
    steps: ['整理实拍', '分房间处理', '经纪人核验'],
    output: '实拍房源卡 · 保留原图对照，导出 JPG',
    presets: [
      {
        id: 'listing',
        name: '房源实拍',
        brief: '各房间实拍和户型图',
        outputs: ['房源实拍', '房间说明', '横版展示卡'],
        check: '核对户型、采光和固定设施。',
      },
      {
        id: 'staging',
        name: '软装示意',
        brief: '空房实拍、尺寸和风格参考',
        outputs: ['实拍对照', '软装效果示意'],
        check: '保留原始结构，明确标注效果示意。仅使用已有示意图排版，不生成软装。',
      },
    ],
  },
]

// Present the server's existing policy rather than duplicating a pricing table in the UI.
export function workflowAccess(product, readOnly, access = {}) {
  const batch = !readOnly && !!product?.batch
  const reviewer = !access.shared || access.manager === true
  return {
    batch,
    reviewer,
    readOnly,
    edition: product?.planTier
      ? `云端${{ seed: '体验', pro: '专业', team: '团队', enterprise: '企业' }[product.planTier] || product.planTier}版`
      : product?.deployment === 'Private'
        ? '企业私有部署'
        : product?.edition,
    label: readOnly ? '只读审阅' : `${batch ? '批量生产' : '单品模式'}${!reviewer ? ' · 管理员审核' : ''}`,
  }
}

export function currentJob(c) {
  if (!c) return null
  const rows = tasks(c)
  const pending = rows.filter((t) => t.state === 'review' && !t.issue)
  return {
    name: orderName(c),
    total: rows.length,
    approved: rows.filter((t) => t.state === 'approved').length,
    pending: pending.length,
    next: c.archived ? null : pending[0],
    archived: !!c.archived,
    thumbnail: (c.items.find((p) => p.id === pending[0]?.id) || c.items[0])?.photos[0]?.src,
  }
}

const presetFields = ['id', 'workflow', 'name', 'scheme', 'style', 'kinds', 'platforms']
const validKeys = (keys, map) =>
  Array.isArray(keys) &&
  keys.length > 0 &&
  keys.length <= Object.keys(map).length &&
  new Set(keys).size === keys.length &&
  keys.every((k) => typeof k === 'string' && Object.hasOwn(map, k))

// Project presets contain only the order defaults. Never clone a SKU, photo, result or credential.
export function validateWorkflowPresets(list) {
  if (!Array.isArray(list) || list.length > 24) throw Error('每个项目最多保存 24 个方案')
  const ids = new Set()
  for (const p of list) {
    if (
      p?.workflow !== 'commerce' ||
      typeof p.id !== 'string' ||
      !/^preset-[\w-]{1,64}$/.test(p.id) ||
      ids.has(p.id) ||
      Object.keys(p).some((k) => !presetFields.includes(k)) ||
      typeof p.name !== 'string' ||
      !p.name.trim() ||
      p.name.length > 48 ||
      (p.scheme !== undefined && (typeof p.scheme !== 'string' || !Object.hasOwn(plans, p.scheme))) ||
      typeof p.style !== 'string' ||
      p.style.length > 240 ||
      !validKeys(p.kinds, shots) ||
      !validKeys(p.platforms, channels)
    )
      throw Error('项目工作流方案无效')
    ids.add(p.id)
  }
}

export function saveCommercePreset(list, order, name) {
  if (!order || !name.trim()) throw Error('请填写方案名称')
  if (list.some((p) => p.name === name.trim())) throw Error('同名项目方案已存在')
  const next = [
    ...list,
    {
      id: `preset-${crypto.randomUUID()}`,
      workflow: 'commerce',
      name: name.trim(),
      scheme: order.scheme,
      kinds: [...order.kinds],
      platforms: [...order.platforms],
      style: order.style,
    },
  ]
  validateWorkflowPresets(next)
  return next
}

export function workflowOptions(flow, list = []) {
  return [
    ...flow.presets,
    ...list
      .filter((p) => p.workflow === flow.id)
      .map((p) => ({
        ...plans[p.scheme],
        ...p,
        outputs: p.kinds.map((k) => shots[k].name),
        brief: plans[p.scheme]?.brief || '完整商品与对应图位的实拍',
        check: plans[p.scheme]?.check || '核对实物、图位及渠道要求。',
      })),
  ]
}

export function startCommerceOrder(current, presets, presetId, name, photo) {
  const preset = workflowOptions(
    workflows.find((w) => w.id === 'commerce'),
    presets,
  ).find((p) => p.id === presetId)
  if (!preset) throw Error('方案不可用，请重新选择')
  if (!name.trim() || name.trim().length > 48) throw Error('请输入 1–48 字的任务单名称')
  const order = current ? switchOrder(current, null, name) : { ...emptyCommerce(), orderName: name.trim() }
  const next = {
    ...order,
    scheme: preset.scheme,
    kinds: [...preset.kinds],
    style: preset.style,
    platforms: [...(preset.platforms || order.platforms)],
  }
  if (photo) next.items = [newItem('创作参考-01', [photo], preset.category)]
  validateCommerce(next)
  return next
}
