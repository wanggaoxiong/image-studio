import { serviceRequest } from '../components/workflow/ServiceCenter.jsx'
import { readImage } from '../imageDelivery.js'
import { plans } from '../../shared/commerce-plans.mjs'
import { photoFor, shots, views, categories, channels, deliverySpecs, goals } from '../../shared/commerce.mjs'

async function preview(src, dark) {
  const { canvas, width, height } = await readImage(src)
  const ratio = Math.min(1, 1024 / Math.max(width, height))
  const thumb = document.createElement('canvas')
  thumb.width = Math.max(1, Math.round(width * ratio))
  thumb.height = Math.max(1, Math.round(height * ratio))
  const ctx = thumb.getContext('2d')
  ctx.fillStyle = dark ? '#30343a' : 'white'
  ctx.fillRect(0, 0, thumb.width, thumb.height)
  ctx.drawImage(canvas, 0, 0, thumb.width, thumb.height)
  return thumb.toDataURL('image/jpeg', 0.9)
}

export const references = (p, k, mode) => {
  const original = photoFor(p, k)
  return mode === 'review'
    ? [original, p.results[k]]
    : [original, ...p.photos.filter((f) => f !== original)].slice(0, 3)
}
export async function analyze(c, p, k, mode = 'review', goal = p.direction?.goal || goals[0], intent = '') {
  const refs = references(p, k, mode),
    original = refs[0],
    style = c.style,
    specs = deliverySpecs(p, k, c.platforms, c.rules)
  const description = JSON.stringify({
    目标: goal,
    受众需求: p.direction?.intent,
    本次补充: intent,
    图位: shots[k].name,
    分镜目的: p.direction?.purposes?.[k],
    参考视角: views[original.view],
    登记品类: categories[p.category],
    名称: p.name,
    颜色: p.color,
    已核实卖点: p.feature,
    风格: ['scene', 'still', 'wear', 'feature'].includes(k) ? style : '',
    类目核对: plans[p.category + '-v1'].check,
    渠道用途: specs.map(({ platform, role, review }) => [channels[platform]?.name || '素材库', role, review]),
    已有要求: p[k + 'Brief'] || '',
    检查重点:
      k === 'alpha'
        ? '透明图已衬深灰底，仅检查可见边缘'
        : k === 'main'
          ? '主体完整，纯白底，居中，无多余道具，保留真实标识'
          : shots[k].name,
  })
  const images = []
  for (const ref of refs) images.push(await preview(ref.src, k === 'alpha'))
  return serviceRequest('/api/commerce/director', { mode, description, images })
}
export async function storyboard(c, p, goal, intent) {
  const refs = p.photos.slice(0, 3)
  const description = JSON.stringify({
    目标: goal,
    受众与需求: intent,
    登记品类: categories[p.category],
    名称: p.name,
    颜色: p.color,
    已核实卖点: p.feature,
    参考图视角: refs.map((f) => views[f.view]),
    统一风格: c.style,
    渠道: c.platforms.map((key) => [channels[key].name, c.rules.targets[key].note]),
    当前图位: p.shotKinds || c.kinds,
    可选图位: Object.fromEntries(
      Object.entries(shots)
        .filter(([, s]) => !s.view || refs.some((f) => f.view === s.view))
        .map(([k, s]) => [k, s.name]),
    ),
  })
  const images = []
  for (const ref of refs) images.push(await preview(ref.src, false))
  return serviceRequest('/api/commerce/director', { mode: 'storyboard', description, images })
}
