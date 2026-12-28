// Local, approximate, translation/scale-only alignment. No semantic recognition.
// A low-confidence match is NOT evidence of a changed or authentic product.
const delta = (a, i, b, j) =>
  (Math.abs(a[i] - b[j]) + Math.abs(a[i + 1] - b[j + 1]) + Math.abs(a[i + 2] - b[j + 2])) / 3
export const referenceGrid = 64,
  resultGrid = 128
export function alignProduct(ref, target) {
  const n = referenceGrid,
    m = resultGrid,
    inside = [],
    boundary = []
  const at = (x, y) => (y * n + x) * 4
  for (let y = 1; y < n - 1; y++)
    for (let x = 1; x < n - 1; x++) {
      const i = at(x, y)
      if (ref[i + 3] < 170) continue
      const dx = ref[i + 7] < 85 ? 1 : ref[i - 1] < 85 ? -1 : 0
      const dy = ref[i + n * 4 + 3] < 85 ? 1 : ref[i - n * 4 + 3] < 85 ? -1 : 0
      if (dx || dy) boundary.push({ x, y, dx, dy })
      else if (x % 3 === 1 && y % 3 === 1) inside.push({ x, y, i })
    }
  if (inside.length < 22 || boundary.length < 26) return null
  let best = null
  function measure(left, top, size) {
    const scale = size / n
    const idx = (x, y) => 4 * ((top + Math.floor((y + 0.5) * scale)) * m + left + Math.floor((x + 0.5) * scale))
    let color = 0,
      contrast = 0
    for (const pt of inside) color += Math.min(100, delta(ref, pt.i, target, idx(pt.x, pt.y)))
    for (const { x, y, dx, dy } of boundary) {
      const i = idx(x - dx, y - dy),
        j = idx(x + dx, y + dy)
      contrast += Math.min(1, delta(target, i, target, j) / 36)
    }
    color /= inside.length
    contrast /= boundary.length
    const cost = color - 36 * contrast
    if (!best || best.cost > cost) best = { left, top, size, cost, contrast, color }
  }
  // The reference is centred on a square with 5% padding, so only the
  // occupied rectangle must fit. Negative offsets are legal for that padding.
  const points = [...inside, ...boundary]
  const minX = Math.min(...points.map((p) => p.x)) - 1,
    minY = Math.min(...points.map((p) => p.y)) - 1
  const maxX = Math.max(...points.map((p) => p.x)) + 2,
    maxY = Math.max(...points.map((p) => p.y)) + 2
  function sweep(low, high, step, around) {
    for (let size = low; size <= high; size += step) {
      const s = size / n
      const left = Math.max(Math.ceil(-minX * s), around ? around.left - 6 : -m)
      const top = Math.max(Math.ceil(-minY * s), around ? around.top - 6 : -m)
      const right = Math.min(Math.floor(m - maxX * s), around ? around.left + 6 : m)
      const bottom = Math.min(Math.floor(m - maxY * s), around ? around.top + 6 : m)
      for (let y = top; y <= bottom; y += step) for (let x = left; x <= right; x += step) measure(x, y, size)
    }
  }
  sweep(52, 84, 2, null)
  sweep(88, 136, 4, null)
  if (!best) return null
  sweep(best.size - 5, best.size + 5, 1, best)
  if (best.contrast < 0.26 || best.color > 52) return null
  return { ...best, left: best.left / m, top: best.top / m, size: best.size / m }
}

// Ignore background pixels in the reference when comparing a reviewer-selected patch.
export function comparePatch(ref, target) {
  let changed = 0,
    count = 0,
    total = 0
  for (let i = 0; i < ref.length; i += 4)
    if (ref[i + 3] > 210) {
      const d = delta(ref, i, target, i)
      total += d
      count++
      if (d > 34) changed++
    }
  if (count < ref.length / 40) return null
  return { color: Math.round(total / count), changed: Math.round((100 * changed) / count) }
}
