// Only cap the threshold on a clean white sweep. Broad tolerances otherwise let
// the flood cross off-white laces and mesh that touch the background.
export function whiteSweep(data, w, h) {
  const white = (i) => Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) >= 252 && data[i * 4 + 3] === 255
  let count = 0
  for (let x = 0; x < w; x++) count += Number(white(x)) + Number(white((h - 1) * w + x))
  for (let y = 0; y < h; y++) count += Number(white(y * w)) + Number(white((y + 1) * w - 1))
  return count >= 0.98 * 2 * (w + h) && [0, w - 1, w * (h - 1), w * h - 1].every(white)
}

export const cutoutTolerance = (p, white) =>
  white && p.protectLight !== false ? Math.min(8, p.tolerance) : p.tolerance

// Reconstruct fractional coverage at the cut edge on white only. A pale edge
// against a pale interior is not assumed to be a transparent hole.
export function unmatteWhite(data, w, h) {
  const stride = 4 * w,
    offsets = [-4, 4, -stride, stride]
  for (let y = 1; y < h - 1; y++)
    for (let i = y * stride + 4; i < (y + 1) * stride - 4; i += 4) {
      if (data[i + 3] !== 255) continue
      let contrast = 0,
        neighbors = 0
      for (const d of offsets) {
        if (data[i + d + 3] === 0) continue
        neighbors++
        if (!data[i - d + 3])
          contrast = Math.max(contrast, 255 - Math.min(data[i + d], data[i + d + 1], data[i + d + 2]))
      }
      const ink = 255 - Math.min(data[i], data[i + 1], data[i + 2])
      if (!neighbors && ink < 30) {
        data[i + 3] = 0
        continue
      }
      if (!contrast || ink >= contrast || ink > 110) continue
      const coverage = Math.max(ink / contrast, ink / 110, 0.15)
      for (let c = 0; c < 3; c++) data[i + c] = 255 - (255 - data[i + c]) / coverage
      data[i + 3] = 255 * coverage
    }
}

// Remove only the connected backdrop. Never erase isolated bright regions inside a product.
export function removeBackdrop(rgba, w, h, tolerance) {
  const pixels = w * h,
    corners = [0, w - 1, pixels - w, pixels - 1]
  const transparent = corners.filter((i) => rgba[i * 4 + 3] === 0).length
  if (transparent === 4) return 'alpha'
  const fail = () => {
    throw Error('无法可靠分离主体，请调整容差，或将透明 PNG 设为主图')
  }
  if (transparent || !tolerance) fail()
  const color = [0, 1, 2].map((c) => Math.round(corners.reduce((sum, i) => sum + rgba[i * 4 + c], 0) / 4))
  const matches = (i) => color.every((v, c) => Math.abs(rgba[i * 4 + c] - v) <= tolerance)
  if (!corners.every(matches)) fail()
  const queue = new Int32Array(pixels),
    seen = new Uint8Array(pixels)
  let head = 0,
    end = 0
  const add = (i) => {
    if (seen[i]) return
    seen[i] = 1
    if (matches(i)) queue[end++] = i
  }
  for (let x = 0; x < w; x++) {
    add(x)
    add(pixels - w + x)
  }
  for (let y = 0; y < h; y++) {
    add(y * w)
    add(y * w + w - 1)
  }
  while (head < end) {
    const i = queue[head++]
    if (i % w) add(i - 1)
    if (i % w !== w - 1) add(i + 1)
    if (i >= w) add(i - w)
    if (i < pixels - w) add(i + w)
  }
  if (end < pixels * 0.06 || end > pixels * 0.997) fail()
  for (let i = 0; i < end; i++) rgba[queue[i] * 4 + 3] = 0
  return 'edge'
}

// A studio floor shadow projects past BOTH sides of the contact patch. Detect the
// thin, detached, neutral tails first. Never clear an entire band of the shoe.
export function separateShadow(data, width, bounds) {
  const { x: left, y: top, width: w, height: h } = bounds
  if (w < 80 || h < 40 || w < h * 1.15) return false
  const bottom = top + h - 1,
    band = Math.max(3, Math.round(h * 0.065))
  const opaque = (x, y) => data[4 * (y * width + x) + 3] > 0
  const neutral = (x, y) => {
    const i = 4 * (y * width + x),
      r = data[i],
      g = data[i + 1],
      b = data[i + 2]
    return Math.max(r, g, b) - Math.min(r, g, b) <= 24
  }
  const tail = (x) => {
    let y = bottom
    while (y > bottom - band && !opaque(x, y)) y--
    if (y < bottom - band * 0.65) return false
    const end = y
    while (y > bottom - band && opaque(x, y) && neutral(x, y)) y--
    if (y === end || y === bottom - band) return false
    // Daylight above the tail distinguishes it from a flat outsole.
    for (let j = 0; j < Math.ceil(h * 0.015); j++) if (opaque(x, y - j)) return false
    return true
  }
  for (const direction of [1, -1]) {
    const start = direction === 1 ? left : left + w - 1
    let run = 0
    for (let i = 0; i < w * 0.35; i++) {
      run = tail(start + i * direction) ? run + 1 : 0
      if (run >= w * 0.025) break
    }
    if (run < w * 0.025) return false
  }
  // Follow the two tails inward. Clear even fragmented JPEG fringes, but
  // stop when a solid contact patch begins. Never cut a horizontal stripe.
  let removed = 0
  const light = (x, y) => {
    const i = 4 * (y * width + x)
    return Math.min(data[i], data[i + 1], data[i + 2])
  }
  const cuts = new Map()
  for (const direction of [1, -1]) {
    const start = direction === 1 ? left : left + w - 1
    let supported = 0
    for (let n = 0; n < w / 2; n++) {
      const x = start + n * direction
      let end = bottom
      while (end > bottom - band && !opaque(x, end)) end--
      if (end <= bottom - band) continue
      // Find daylight between the underside and the studio floor shadow.
      let split = -1
      for (let y = end - 1; y >= bottom - band; y--) {
        if (!opaque(x, y) && !opaque(x, y - 1)) {
          split = y
          break
        }
      }
      if (split < 0) {
        // Close to the floor the gap can be a thin highlight between two
        // darker contours. Keep the first (outsole) contour, not its reflection.
        const limit = bottom - Math.round(band * 0.65)
        let best = 19
        for (let y = limit; y < end; y++) {
          const peak = light(x, y)
          const rim = Math.min(light(x, y - 1), light(x, y - 2))
          const prominence = peak - Math.max(rim, Math.min(light(x, y + 1), light(x, end - 1)))
          if (rim < 85 && prominence > best) {
            split = y - 1
            best = prominence
          }
        }
      }
      if (split < 0) {
        if (++supported >= Math.max(2, Math.round(w * 0.006))) break
        continue
      }
      let colored = 0,
        count = 0
      for (let y = split + 1; y <= end; y++)
        if (opaque(x, y)) {
          count++
          if (!neutral(x, y)) colored++
        }
      if (colored > count * 0.4) continue
      supported = 0
      cuts.set(x, split)
    }
  }
  // Smooth only the short transition from daylight to contact. JPEG ringing can
  // otherwise leave single-column islands or a hard step where two shadows join.
  const edge = new Int32Array(w)
  for (let i = 0; i < w; i++) {
    const x = left + i
    let y = cuts.get(x) ?? bottom
    while (y > bottom - band && !opaque(x, y)) y--
    edge[i] = y
  }
  const radius = Math.max(2, Math.min(16, Math.round(w * 0.018)))
  for (let i = 0; i < w; i++) {
    const x = left + i
    let last = edge[i]
    if (i >= radius && i < w - radius && last > bottom - band && neutral(x, last)) {
      const near = edge.slice(i - radius, i + radius + 1)
      if (near.some((_, j) => cuts.has(x - radius + j)) && near.every((y) => y > bottom - band)) {
        // Estimate the underside at this column from both sides of the seam.
        // Bound the fit so it cannot eat through a continuous outsole.
        const median = near.sort()[radius]
        const span = near[radius + 2] - near[radius - 2]
        if (span <= 5 && median > bottom - band + 2) {
          const average = near.slice(radius - 2, radius + 3).reduce((sum, y) => sum + y, 0) / 5
          let boundary = Math.min(last + 0.5, average, median + 0.4) - 0.35
          for (let d = 2; d <= radius; d++) {
            for (const side of [-1, 1]) {
              const j = i + d * side
              if (cuts.has(left + j) && edge[j] >= bottom - band * 0.45)
                boundary = Math.min(boundary, edge[j] + d * 0.23 + 0.1)
            }
          }
          last = Math.ceil(boundary)
          data[4 * (last * width + x) + 3] *= 1 + boundary - last
        }
      }
    }
    for (let y = bottom; y > last; y--) {
      if (opaque(x, y)) removed++
      data[4 * (y * width + x) + 3] = 0
    }
  }
  return removed > 0
}

// Estimate where the object actually touches the floor, not its full width.
export function contactSpan(data, width, bounds) {
  const { x, y, width: w, height: h } = bounds
  let start = w,
    end = -1
  for (let col = 0; col < w; col++)
    for (let row = y + h - 1; row >= y + h - Math.ceil(h * 0.012); row--) {
      if (data[4 * (row * width + x + col) + 3] > 128) {
        start = Math.min(start, col)
        end = col
        break
      }
    }
  return end < start ? [0.25, 0.75] : [start / w, (end + 1) / w]
}
