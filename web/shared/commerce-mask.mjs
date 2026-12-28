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
