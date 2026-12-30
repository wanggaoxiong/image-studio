import { fileRef } from './commerce-versions.mjs'
// Delivery snapshots store the actual encoded file fingerprints, never another copy of image data.
const statuses = ['exported', 'sent', 'accepted', 'returned']
export const deliveryLabels = { exported: '已生成', sent: '已发送', accepted: '已验收', returned: '已退回' }
const steps = { exported: ['sent'], sent: ['accepted', 'returned'], accepted: [], returned: [] }
// Heuristics on the re-encoded pixels, not another approval decision.
export function mainVisualChecks(data, width, height) {
  let left = width,
    right = 0,
    top = height,
    bottom = 0,
    ink = 0,
    nonwhite = 0,
    darkest = 255
  for (let i = 0; i < width * height; i++) {
    const x = i % width,
      y = Math.floor(i / width)
    const min = Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
    if (min !== 255 && (x < 4 || y < 4 || x >= width - 4 || y >= height - 4)) {
      nonwhite++
      darkest = Math.min(darkest, min)
    }
    if (min < 245) {
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      ink++
    }
  }
  const warnings = []
  if (nonwhite) warnings.push(`主图外沿 4 px 有 ${nonwhite} 个非纯白像素，最低通道值 ${darkest}/255`)
  if (ink < width * height * 0.001 || Math.max(right - left + 1, bottom - top + 1) < width * 0.85)
    warnings.push('主体占比估计不足 85% 或与底色过近，请检查商品与背景')
  return warnings
}

export const nextSteps = (s) => steps[s] || []
export function advanceDelivery(snapshot, status, at = new Date().toISOString()) {
  if (!nextSteps(snapshot.status).includes(status)) throw Error('交付状态不能跳级或回退')
  return { ...snapshot, status, events: [...snapshot.events, { status, at }] }
}
export function baseline(snapshots = []) {
  const last = new Map()
  for (const delivery of snapshots) {
    if (!delivery.delta) {
      // A full package for one SKU does not supersede the rest of the order.
      if (!delivery.skus) last.clear()
      else for (const [path, file] of last) if (delivery.skus.includes(file.sku)) last.delete(path)
    }
    for (const f of delivery.files) {
      if (delivery.status === 'returned') last.delete(f.path)
      else last.set(f.path, f)
    }
  }
  return last
}
export function matchesDelivery(a, b) {
  return (
    !!a &&
    a.hash === b.hash &&
    a.role === b.role &&
    a.check === b.check &&
    a.attempt === b.attempt &&
    (a.versionId || a.attempt) === (b.versionId || b.attempt) &&
    (!a.itemId || a.itemId === b.itemId)
  )
}
export function validateDeliveries(list) {
  const text = (s, n) => typeof s === 'string' && s.length <= n
  if (!Array.isArray(list) || list.length > 100) return false
  return list.every(
    (d, i) =>
      d?.number === i + 1 &&
      (d.archive === undefined || fileRef(d.archive, 64)) &&
      typeof d.delta === 'boolean' &&
      (d.skus === undefined ||
        (Array.isArray(d.skus) &&
          d.skus.length > 0 &&
          d.skus.length <= 50 &&
          new Set(d.skus).size === d.skus.length &&
          d.skus.every((s) => text(s, 60)))) &&
      Number.isSafeInteger(d.revision) &&
      d.revision > 0 &&
      statuses.includes(d.status) &&
      Array.isArray(d.events) &&
      d.events.length > 0 &&
      d.events.length <= 3 &&
      d.events.at(-1)?.status === d.status &&
      d.events.every(
        (e, j) =>
          text(e?.at, 40) && (j ? nextSteps(d.events[j - 1].status).includes(e.status) : e.status === 'exported'),
      ) &&
      Array.isArray(d.files) &&
      d.files.length > 0 &&
      d.files.length <= 2000 &&
      d.files.every(
        (f) =>
          text(f?.path, 260) &&
          (!d.skus || d.skus.includes(f.sku)) &&
          text(f.hash, 64) &&
          /^[a-f0-9]{64}$/.test(f.hash) &&
          text(f.attempt, 80) &&
          (f.versionId === undefined || text(f.versionId, 80)) &&
          (f.itemId === undefined || (typeof f.itemId === 'string' && /^[\w-]{1,80}$/.test(f.itemId))) &&
          text(f.role, 40) &&
          text(f.check, 200) &&
          (f.visualWarnings === undefined ||
            (Array.isArray(f.visualWarnings) &&
              f.visualWarnings.length <= 2 &&
              f.visualWarnings.every((w) => text(w, 200)))) &&
          Number.isSafeInteger(f.bytes) &&
          f.bytes > 0,
      ) &&
      Array.isArray(d.omitted) &&
      d.omitted.length <= 2000 &&
      d.omitted.every(
        (f) =>
          text(f?.sku, 60) &&
          (!d.skus || d.skus.includes(f.sku)) &&
          (f.platform === undefined || text(f.platform, 60)) &&
          text(f.kind, 40) &&
          text(f.reason, 200),
      ),
  )
}
