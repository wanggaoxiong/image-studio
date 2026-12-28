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
    return Math.max(r, g, b) - Math.min(r, g, b) <= 16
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
  let removed = 0
  for (let x = left; x < left + w; x++) {
    let y = bottom
    while (y > bottom - band && !opaque(x, y)) y--
    const end = y
    while (y > bottom - band && opaque(x, y) && neutral(x, y)) y--
    // Retain continuous neutral material and stop at coloured tread.
    if (y === bottom - band || y === end) continue
    if (opaque(x, y)) {
      // At the contact point a gradient may merge with a coloured rim. Never erase
      // a solid dark tread just because it is neutral like the shadow.
      let low = 255,
        high = 0
      for (let row = end; row > y; row--) {
        const l = data[4 * (row * width + x)]
        low = Math.min(low, l)
        high = Math.max(high, l)
      }
      if (high - low < 12) continue
    }
    for (let row = end; row > y; row--) {
      data[4 * (row * width + x) + 3] = 0
      removed++
    }
  }
  // JPEG ringing can leave tiny isolated fragments below the former shadow.
  // Keep material connected to the shoe or a continuous tread.
  for (let x = left; x < left + w; x++) {
    let count = 0
    for (let row = bottom; row >= bottom - band; row--) if (opaque(x, row)) count++
    if (count > 3) continue
    for (let row = bottom; row > bottom - band; row--) {
      if (opaque(x, row) && !opaque(x, row - 3) && !opaque(x, row - 4) && !opaque(x, row - 5))
        data[4 * (row * width + x) + 3] = 0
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
    for (let row = y + h - 1; row >= y + h - Math.ceil(h * 0.035); row--) {
      if (data[4 * (row * width + x + col) + 3] > 128) {
        start = Math.min(start, col)
        end = col
        break
      }
    }
  return end < start ? [0.25, 0.75] : [start / w, (end + 1) / w]
}
