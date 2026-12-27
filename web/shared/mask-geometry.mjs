// Pure deterministic vector mask geometry, command stack undo/redo,
// separable O(W*H) morphological expand/erode + feather blur, and pixel-lock compositor.
// Normalized coordinates [0..1] allow resolution-independent editing without 4K main-thread stalls.

export function createMaskStack(initial = {}) {
  return {
    commands: Array.isArray(initial.commands) ? initial.commands : [],
    redoStack: Array.isArray(initial.redoStack) ? initial.redoStack : [],
    featherPx: Number.isFinite(Number(initial.featherPx)) ? Math.max(0, Math.min(96, Number(initial.featherPx))) : 12,
    expandPx: Number.isFinite(Number(initial.expandPx)) ? Math.max(-48, Math.min(96, Number(initial.expandPx))) : 4,
    fusionMode: initial.fusionMode === 'pixel-lock' ? 'pixel-lock' : 'model-full',
  }
}

export function pushMaskCommand(stack, command, maxHistory = 60) {
  const base = createMaskStack(stack)
  const commands = [...base.commands, command].slice(-maxHistory)
  return {
    ...base,
    commands,
    redoStack: [],
  }
}

export function undoMaskCommand(stack) {
  const base = createMaskStack(stack)
  if (!base.commands.length) return base
  const popped = base.commands[base.commands.length - 1]
  return {
    ...base,
    commands: base.commands.slice(0, -1),
    redoStack: [...base.redoStack, popped],
  }
}

export function redoMaskCommand(stack) {
  const base = createMaskStack(stack)
  if (!base.redoStack.length) return base
  const restored = base.redoStack[base.redoStack.length - 1]
  return {
    ...base,
    commands: [...base.commands, restored],
    redoStack: base.redoStack.slice(0, -1),
  }
}

export function invertMaskStack(stack) {
  const base = createMaskStack(stack)
  // Consecutive inverts cancel out cleanly on the command stack.
  if (base.commands.at(-1)?.type === 'invert') {
    return {
      ...base,
      commands: base.commands.slice(0, -1),
      redoStack: [],
    }
  }
  return pushMaskCommand(base, { type: 'invert' })
}

export function clearMaskStack(stack) {
  const base = createMaskStack(stack)
  if (!base.commands.length) return base
  return pushMaskCommand(base, { type: 'clear' })
}

/**
 * Converts `@1/@2` spatial pins into mask commands.
 * When `imprintTextLength > 0` and no explicit brush/rect/lasso strokes were drawn,
 * automatically expands pins into a clean horizontal typographic label band so multi-letter words
 * (e.g. "biubiubox" / "SLOW LIVING") have natural horizontal breathing room and fully cover old text!
 */
export function buildPinSelectionCommands(pins = [], { hasManualStrokes = false, imprintTextLength = 0 } = {}) {
  if (!Array.isArray(pins) || !pins.length) return []
  const textLen = Math.max(0, Number(imprintTextLength) || 0)
  if (!hasManualStrokes && textLen > 0) {
    let minX = 1
    let maxX = 0
    let minY = 1
    let maxY = 0
    for (const p of pins) {
      const px = clamp(Number(p.x) || 0.5, 0, 1)
      const py = clamp(Number(p.y) || 0.5, 0, 1)
      if (px < minX) minX = px
      if (px > maxX) maxX = px
      if (py < minY) minY = py
      if (py > maxY) maxY = py
    }
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const halfW = Math.max((maxX - minX) / 2 + 0.08, clamp(textLen * 0.024, 0.13, 0.34))
    const halfH = Math.max((maxY - minY) / 2 + 0.055, 0.068)
    const x0 = clamp(cx - halfW, 0.02, 0.94)
    const y0 = clamp(cy - halfH, 0.02, 0.94)
    const x1 = clamp(cx + halfW, x0 + 0.06, 0.98)
    const y1 = clamp(cy + halfH, y0 + 0.05, 0.98)
    return [{
      type: 'rect',
      mode: 'add',
      x: Number(x0.toFixed(4)),
      y: Number(y0.toFixed(4)),
      w: Number((x1 - x0).toFixed(4)),
      h: Number((y1 - y0).toFixed(4)),
    }]
  }

  return pins.map((pin) => ({
    type: 'stroke',
    mode: 'add',
    radiusNorm: pin.radiusNorm || 0.06,
    points: [{ x: pin.x, y: pin.y }],
  }))
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function distToSegmentSq(px, py, ax, ay, bx, by) {
  const abx = bx - ax
  const aby = by - ay
  const lenSq = abx * abx + aby * aby
  if (lenSq <= 1e-6) {
    const dx = px - ax
    const dy = py - ay
    return dx * dx + dy * dy
  }
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1)
  const cx = ax + t * abx
  const cy = ay + t * aby
  const dx = px - cx
  const dy = py - cy
  return dx * dx + dy * dy
}

function applyStroke(mask, width, height, cmd) {
  const points = Array.isArray(cmd.points) ? cmd.points : []
  if (!points.length) return
  const targetVal = cmd.mode === 'erase' ? 0 : 255
  const maxDim = Math.max(width, height)
  const radiusPx = Math.max(1, (Number(cmd.radiusNorm) || 0.02) * maxDim)
  const rSq = radiusPx * radiusPx

  const count = points.length
  for (let i = 0; i < count; i += 1) {
    const a = points[i]
    const b = points[Math.min(count - 1, i + 1)]
    const ax = clamp(a.x, 0, 1) * width
    const ay = clamp(a.y, 0, 1) * height
    const bx = clamp(b.x, 0, 1) * width
    const by = clamp(b.y, 0, 1) * height
    const minX = Math.max(0, Math.floor(Math.min(ax, bx) - radiusPx))
    const maxX = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + radiusPx))
    const minY = Math.max(0, Math.floor(Math.min(ay, by) - radiusPx))
    const maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by) + radiusPx))
    for (let y = minY; y <= maxY; y += 1) {
      const rowOffset = y * width
      const py = y + 0.5
      for (let x = minX; x <= maxX; x += 1) {
        if (distToSegmentSq(x + 0.5, py, ax, ay, bx, by) <= rSq) {
          mask[rowOffset + x] = targetVal
        }
      }
    }
    if (count === 1) break
  }
}

function applyRect(mask, width, height, cmd) {
  const targetVal = cmd.mode === 'erase' ? 0 : 255
  const x0 = clamp(Math.floor(clamp(cmd.x, 0, 1) * width), 0, width)
  const y0 = clamp(Math.floor(clamp(cmd.y, 0, 1) * height), 0, height)
  const x1 = clamp(Math.ceil(clamp((cmd.x || 0) + (cmd.w || 0), 0, 1) * width), 0, width)
  const y1 = clamp(Math.ceil(clamp((cmd.y || 0) + (cmd.h || 0), 0, 1) * height), 0, height)
  for (let y = y0; y < y1; y += 1) {
    mask.fill(targetVal, y * width + x0, y * width + x1)
  }
}

function applyLasso(mask, width, height, cmd) {
  const points = Array.isArray(cmd.points) ? cmd.points : []
  if (points.length < 3) return
  const targetVal = cmd.mode === 'erase' ? 0 : 255
  const scaled = points.map((p) => ({ x: clamp(p.x, 0, 1) * width, y: clamp(p.y, 0, 1) * height }))
  let minY = height
  let maxY = 0
  for (const p of scaled) {
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  const yStart = clamp(Math.floor(minY), 0, height - 1)
  const yEnd = clamp(Math.ceil(maxY), 0, height - 1)
  const intersections = []

  for (let y = yStart; y <= yEnd; y += 1) {
    intersections.length = 0
    const scanY = y + 0.5
    for (let i = 0, j = scaled.length - 1; i < scaled.length; j = i++) {
      const pi = scaled[i]
      const pj = scaled[j]
      if ((pi.y <= scanY && pj.y > scanY) || (pj.y <= scanY && pi.y > scanY)) {
        const x = pi.x + ((scanY - pi.y) / (pj.y - pi.y)) * (pj.x - pi.x)
        intersections.push(x)
      }
    }
    intersections.sort((a, b) => a - b)
    const rowOffset = y * width
    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const x0 = clamp(Math.floor(intersections[k]), 0, width)
      const x1 = clamp(Math.ceil(intersections[k + 1]), 0, width)
      if (x1 > x0) mask.fill(targetVal, rowOffset + x0, rowOffset + x1)
    }
  }
}

// Separable 1D morphological dilate (expand > 0) or erode (expand < 0).
function morphSeparable(src, width, height, expandPx) {
  const r = Math.round(Math.abs(expandPx))
  if (r <= 0) return src
  const isDilate = expandPx > 0
  const horiz = new Uint8ClampedArray(width * height)
  const out = new Uint8ClampedArray(width * height)

  for (let y = 0; y < height; y += 1) {
    const row = y * width
    for (let x = 0; x < width; x += 1) {
      const lo = Math.max(0, x - r)
      const hi = Math.min(width - 1, x + r)
      let acc = isDilate ? 0 : 255
      for (let k = lo; k <= hi; k += 1) {
        const v = src[row + k]
        if (isDilate ? v > acc : v < acc) acc = v
        if (acc === (isDilate ? 255 : 0)) break
      }
      horiz[row + x] = acc
    }
  }

  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      const lo = Math.max(0, y - r)
      const hi = Math.min(height - 1, y + r)
      let acc = isDilate ? 0 : 255
      for (let k = lo; k <= hi; k += 1) {
        const v = horiz[k * width + x]
        if (isDilate ? v > acc : v < acc) acc = v
        if (acc === (isDilate ? 255 : 0)) break
      }
      out[y * width + x] = acc
    }
  }
  return out
}

// Fast O(W*H) 2-pass separable running-sum box blur for smooth feather transitions.
function boxBlurSeparable(src, width, height, radiusPx) {
  const r = Math.round(radiusPx)
  if (r <= 0) return src
  const windowSize = 2 * r + 1
  let current = src
  for (let pass = 0; pass < 2; pass += 1) {
    const horiz = new Uint8ClampedArray(width * height)
    for (let y = 0; y < height; y += 1) {
      const row = y * width
      let sum = current[row] * (r + 1)
      for (let k = 1; k <= r; k += 1) sum += current[row + Math.min(width - 1, k)]
      for (let x = 0; x < width; x += 1) {
        horiz[row + x] = Math.round(sum / windowSize)
        const removeIdx = Math.max(0, x - r)
        const addIdx = Math.min(width - 1, x + r + 1)
        sum += current[row + addIdx] - current[row + removeIdx]
      }
    }
    const vert = new Uint8ClampedArray(width * height)
    for (let x = 0; x < width; x += 1) {
      let sum = horiz[x] * (r + 1)
      for (let k = 1; k <= r; k += 1) sum += horiz[Math.min(height - 1, k) * width + x]
      for (let y = 0; y < height; y += 1) {
        vert[y * width + x] = Math.round(sum / windowSize)
        const removeIdx = Math.max(0, y - r)
        const addIdx = Math.min(height - 1, y + r + 1)
        sum += horiz[addIdx * width + x] - horiz[removeIdx * width + x]
      }
    }
    current = vert
  }
  return current
}

export function rasterizeMaskCommands(width, height, commands = [], options = {}) {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  let mask = new Uint8ClampedArray(w * h)

  for (const cmd of commands) {
    if (!cmd || typeof cmd !== 'object') continue
    if (cmd.type === 'clear') {
      mask.fill(0)
    } else if (cmd.type === 'invert') {
      for (let i = 0; i < mask.length; i += 1) mask[i] = 255 - mask[i]
    } else if (cmd.type === 'stroke') {
      applyStroke(mask, w, h, cmd)
    } else if (cmd.type === 'rect') {
      applyRect(mask, w, h, cmd)
    } else if (cmd.type === 'lasso') {
      applyLasso(mask, w, h, cmd)
    }
  }

  let hasSelected = false
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] > 0) { hasSelected = true; break }
  }
  if (!hasSelected) return { alpha: mask, hasSelection: false, selectedRatio: 0 }

  const expandPx = Number(options.expandPx || 0)
  const featherPx = Math.max(0, Number(options.featherPx || 0))
  if (expandPx !== 0) mask = morphSeparable(mask, w, h, expandPx)
  if (featherPx > 0) mask = boxBlurSeparable(mask, w, h, featherPx)

  let selectedSum = 0
  for (let i = 0; i < mask.length; i += 1) selectedSum += mask[i]
  return {
    alpha: mask,
    hasSelection: selectedSum > 0,
    selectedRatio: selectedSum / (255 * w * h),
  }
}

/**
 * Converts selection alpha (255 = editable region, 0 = locked region) to:
 * - apiMaskRgba: OpenAI/Image Edit mask convention (#000 with alpha = 255 - selectionAlpha, so editable hole is transparent)
 * - previewRgba: visual overlay ('tint' orange-red film or 'alpha' B&W matte)
 */
export function buildMaskRgbaBuffers(selectionAlpha, width, height, previewMode = 'tint') {
  const total = width * height
  const apiMaskRgba = new Uint8ClampedArray(total * 4)
  const previewRgba = new Uint8ClampedArray(total * 4)

  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width
    for (let x = 0; x < width; x += 1) {
      const i = rowOff + x
      const sel = selectionAlpha[i]
      const off = i * 4
      // API Mask: preserved = opaque black, editable = transparent hole
      apiMaskRgba[off] = 0
      apiMaskRgba[off + 1] = 0
      apiMaskRgba[off + 2] = 0
      apiMaskRgba[off + 3] = 255 - sel

      if (previewMode === 'alpha') {
        previewRgba[off] = sel
        previewRgba[off + 1] = sel
        previewRgba[off + 2] = sel
        previewRgba[off + 3] = 255
      } else if (previewMode === 'compare' || sel === 0) {
        previewRgba[off + 3] = 0
      } else {
        // Detect crisp outer contour so selection is razor-sharp on BOTH bright white and dark backgrounds!
        const left = x > 0 ? selectionAlpha[i - 1] : 0
        const right = x + 1 < width ? selectionAlpha[i + 1] : 0
        const up = y > 0 ? selectionAlpha[i - width] : 0
        const down = y + 1 < height ? selectionAlpha[i + width] : 0
        const isHardBoundary = sel >= 28 && (left < 28 || right < 28 || up < 28 || down < 28)
        const isInnerRing = !isHardBoundary && sel >= 96 && (left < 96 || right < 96 || up < 96 || down < 96)

        if (isHardBoundary) {
          // Pure bright white outer stroke
          previewRgba[off] = 255
          previewRgba[off + 1] = 255
          previewRgba[off + 2] = 255
          previewRgba[off + 3] = 245
        } else if (isInnerRing) {
          // High-visibility electric crimson inner contour
          previewRgba[off] = 255
          previewRgba[off + 1] = 42
          previewRgba[off + 2] = 85
          previewRgba[off + 3] = 235
        } else {
          // Saturated translucent ruby-magenta mask film (#FF3366)
          previewRgba[off] = 255
          previewRgba[off + 1] = 51
          previewRgba[off + 2] = 102
          previewRgba[off + 3] = Math.min(205, Math.round(sel * 0.68))
        }
      }
    }
  }

  return { apiMaskRgba, previewRgba }
}

/**
 * Pixel-lock compositor: strictly preserves original RGBA pixels where selectionAlpha === 0,
 * and smoothly blends across feathered boundaries into the refined RGBA output.
 */
export function blendPixelLockRgba(originalRgba, refinedRgba, selectionAlpha) {
  const out = new Uint8ClampedArray(originalRgba.length)
  const pixels = selectionAlpha.length
  for (let i = 0; i < pixels; i += 1) {
    const off = i * 4
    const w = selectionAlpha[i] / 255
    if (w <= 0) {
      out[off] = originalRgba[off]
      out[off + 1] = originalRgba[off + 1]
      out[off + 2] = originalRgba[off + 2]
      out[off + 3] = originalRgba[off + 3]
    } else if (w >= 1) {
      out[off] = refinedRgba[off]
      out[off + 1] = refinedRgba[off + 1]
      out[off + 2] = refinedRgba[off + 2]
      out[off + 3] = refinedRgba[off + 3]
    } else {
      const inv = 1 - w
      out[off] = Math.round(originalRgba[off] * inv + refinedRgba[off] * w)
      out[off + 1] = Math.round(originalRgba[off + 1] * inv + refinedRgba[off] * w)
      out[off + 2] = Math.round(originalRgba[off + 2] * inv + refinedRgba[off] * w)
      out[off + 3] = Math.round(originalRgba[off + 3] * inv + refinedRgba[off] * w)
    }
  }
  return out
}
