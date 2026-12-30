import { serviceRequest } from '../components/workflow/ServiceCenter.jsx'
import { readImage } from '../imageDelivery.js'
import { plans, designs, coreShoePlan } from '../../shared/commerce-plans.mjs'
import {
  orderedPhotos,
  shots,
  views,
  categories,
  channels,
  deliverySpecs,
  goals,
  looks,
  models,
} from '../../shared/commerce.mjs'
import { referenceLabels, viewGoal, effectiveBrief, effectivePurpose } from '../../shared/commerce-prompts.mjs'

export async function preview(src, dark, budget) {
  const { canvas, width, height } = await readImage(src)
  const thumb = document.createElement('canvas')
  for (const edge of [1024, 832, 640, 480]) {
    const ratio = Math.min(1, edge / Math.max(width, height))
    thumb.width = Math.max(1, Math.round(width * ratio))
    thumb.height = Math.max(1, Math.round(height * ratio))
    const ctx = thumb.getContext('2d')
    ctx.fillStyle = dark ? '#30343a' : 'white'
    ctx.fillRect(0, 0, thumb.width, thumb.height)
    ctx.drawImage(canvas, 0, 0, thumb.width, thumb.height)
    const jpeg = thumb.toDataURL('image/jpeg', 0.9)
    if (jpeg.length <= budget) return jpeg
  }
  throw Error('参考图预览超过请求上限，请缩小素材后再试。未调用模型。')
}

// Preserve every view without exceeding the server's per-image and 6 MiB request limits.
async function previews(refs, dark = false) {
  const images = [],
    budget = Math.min(1800000, Math.floor(6000000 / refs.length))
  for (const ref of refs) images.push(await preview(ref.src, dark, budget))
  return images
}
export async function analyze(c, p, k, mode = 'review', goal = p.direction?.goal || goals[0], intent = '') {
  const refs = orderedPhotos(p, k),
    original = refs[0],
    style = c.style,
    specs = deliverySpecs(p, k, c.platforms, c.rules)
  const description = JSON.stringify({
    目标: goal,
    受众需求: p.direction?.intent,
    本次补充: intent,
    图位: shots[k].name,
    分镜目的: effectivePurpose(p, k),
    参考视角: views[original.view],
    视角分工: referenceLabels(refs, k),
    穿搭设定: k === 'wear' ? [looks[p.look || 'default'], models[p.modelType || 'any']] : undefined,
    图位硬性要求: viewGoal(p, k, original),
    待审成图: mode === 'review' ? `图${refs.length + 1}（最后一张）` : undefined,
    登记品类: categories[p.category],
    名称: p.name,
    颜色: p.color,
    已核实卖点: p.feature,
    风格: ['scene', 'still', 'wear', 'feature'].includes(k) ? style : '',
    类目核对: plans[p.category + '-v1'].check,
    渠道用途: specs.map(({ platform, role, review }) => [channels[platform]?.name || '素材库', role, review]),
    已有要求: effectiveBrief(p, k, refs),
    检查重点:
      k === 'alpha'
        ? '透明图已衬深灰底，仅检查可见边缘'
        : k === 'main'
          ? '主体完整，纯白底，居中，无多余道具，保留真实标识'
          : shots[k].name,
  })
  const images = await previews(mode === 'review' ? [...refs, p.results[k]] : refs, k === 'alpha')
  return serviceRequest('/api/commerce/director', { mode, description, images })
}
export async function storyboard(c, p, goal, intent, brand) {
  const refs = p.photos
  const description = JSON.stringify({
    目标: goal,
    受众与需求: intent,
    项目品牌规范: brand || undefined,
    登记品类: categories[p.category],
    名称: p.name,
    颜色: p.color,
    已核实卖点: p.feature,
    参考图视角: refs.map((f, i) => `图${i + 1}：${views[f.view]}`),
    统一风格: c.style,
    渠道: c.platforms.map((key) => [channels[key].name, c.rules.targets[key].note]),
    行业方案: coreShoePlan(c, p) ? plans['shoes-core-v1'].name : p.shotKinds ? '本款独立分镜' : plans[c.scheme]?.name,
    当前图位: p.shotKinds || c.kinds,
    可选设计: Object.fromEntries(
      Object.entries(designs).map(([k, options]) => [
        k,
        Object.fromEntries(Object.entries(options).map(([id, d]) => [id, d.name])),
      ]),
    ),
    指定设计: { still: p.stillDesign, scene: p.sceneDesign, wear: looks[p.look || 'default'] },
    可选图位: Object.fromEntries(
      Object.entries(shots)
        .filter(([, s]) => !s.view || refs.some((f) => f.view === s.view))
        .map(([k, s]) => [k, s.name]),
    ),
  })
  const images = await previews(refs)
  return serviceRequest('/api/commerce/director', { mode: 'storyboard', description, images })
}
