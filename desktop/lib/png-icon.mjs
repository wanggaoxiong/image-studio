// Zero-dependency pure Node.js PNG encoder (RGBA -> IHDR + IDAT + IEND) for dynamic PWA & iOS App Icons.
// Synthesizes crisp antialiased Studio Emblem PNGs matching any custom brand accent color when no bitmap override is stored.

import zlib from 'node:zlib'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(typeStr, dataBuf) {
  const typeBuf = Buffer.from(typeStr, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(dataBuf.length, 0)
  const crcInput = Buffer.concat([typeBuf, dataBuf])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([lenBuf, crcInput, crcBuf])
}

export function encodeRgbaToPngBuffer(width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8  // bit depth
  ihdr[9] = 6  // color type RGBA
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  const stride = width * 4
  const rawScanlines = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1)
    rawScanlines[rowStart] = 0 // filter type 0 (None)
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(rawScanlines, rowStart + 1)
  }

  const compressed = zlib.deflateSync(rawScanlines, { level: 6 })
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function parseHexRgb(hex, fallback = [75, 123, 245]) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim())
  if (!m) return fallback
  return [
    parseInt(m[1].slice(0, 2), 16),
    parseInt(m[1].slice(2, 4), 16),
    parseInt(m[1].slice(4, 6), 16),
  ]
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r
  const qy = Math.abs(py) - by + r
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}

const iconCache = new Map()

export function renderStudioIconPngBuffer(size = 192, accentHex = '#4B7BF5') {
  const dim = Math.max(32, Math.min(512, Math.round(Number(size) || 192)))
  const cacheKey = `${dim}:${String(accentHex || '#4B7BF5').toLowerCase()}`
  if (iconCache.has(cacheKey)) return iconCache.get(cacheKey)

  const [ar, ag, ab] = parseHexRgb(accentHex, [75, 123, 245])
  // Lighter gradient partner
  const br = Math.min(255, Math.round(ar * 0.65 + 255 * 0.35))
  const bg = Math.min(255, Math.round(ag * 0.65 + 255 * 0.35))
  const bb = Math.min(255, Math.round(ab * 0.65 + 255 * 0.35))

  const rgba = new Uint8Array(dim * dim * 4)
  const half = dim / 2
  const cardHalf = dim * 0.468
  const cardRadius = dim * 0.225
  const ringR = dim * 0.275
  const ringHalfStroke = dim * 0.034
  const innerHalf = dim * 0.14
  const innerRadius = dim * 0.045
  const centerHoleR = dim * 0.072
  const glintX = half + dim * 0.165
  const glintY = half - dim * 0.17
  const glintR = dim * 0.038
  const cos15 = Math.cos(-15 * (Math.PI / 180))
  const sin15 = Math.sin(-15 * (Math.PI / 180))

  const smoothAlpha = (sdf) => Math.max(0, Math.min(1, 0.5 - sdf))

  for (let y = 0; y < dim; y += 1) {
    const py = y + 0.5 - half
    for (let x = 0; x < dim; x += 1) {
      const px = x + 0.5 - half
      const off = (y * dim + x) * 4

      const dCard = sdRoundedBox(px, py, cardHalf, cardHalf, cardRadius)
      const cardA = smoothAlpha(dCard)
      if (cardA <= 0) continue

      // Graphite card base (#1A1E28 -> #141720)
      const gradT = (x + y) / (2 * dim)
      let r = Math.round(30 * (1 - gradT) + 20 * gradT)
      let g = Math.round(34 * (1 - gradT) + 23 * gradT)
      let b = Math.round(45 * (1 - gradT) + 32 * gradT)

      const mr = Math.round(ar * (1 - gradT) + br * gradT)
      const mg = Math.round(ag * (1 - gradT) + bg * gradT)
      const mb = Math.round(ab * (1 - gradT) + bb * gradT)

      // Outer aperture ring
      const distCenter = Math.hypot(px, py)
      const dRing = Math.abs(distCenter - ringR) - ringHalfStroke
      const ringA = smoothAlpha(dRing)
      if (ringA > 0) {
        r = Math.round(r * (1 - ringA) + mr * ringA)
        g = Math.round(g * (1 - ringA) + mg * ringA)
        b = Math.round(b * (1 - ringA) + mb * ringA)
      }

      // Rotated 15deg inner rounded lens square
      const rx = px * cos15 - py * sin15
      const ry = px * sin15 + py * cos15
      const dInner = sdRoundedBox(rx, ry, innerHalf, innerHalf, innerRadius)
      const innerA = smoothAlpha(dInner)
      if (innerA > 0) {
        r = Math.round(r * (1 - innerA) + mr * innerA)
        g = Math.round(g * (1 - innerA) + mg * innerA)
        b = Math.round(b * (1 - innerA) + mb * innerA)
      }

      // Center aperture pupil
      const holeA = smoothAlpha(distCenter - centerHoleR)
      if (holeA > 0) {
        r = Math.round(r * (1 - holeA) + 24 * holeA)
        g = Math.round(g * (1 - holeA) + 28 * holeA)
        b = Math.round(b * (1 - holeA) + 38 * holeA)
      }

      // Specular lens glint
      const dGlint = Math.hypot(x + 0.5 - glintX, y + 0.5 - glintY) - glintR
      const glintA = smoothAlpha(dGlint)
      if (glintA > 0) {
        r = Math.round(r * (1 - glintA) + 255 * glintA)
        g = Math.round(g * (1 - glintA) + 255 * glintA)
        b = Math.round(b * (1 - glintA) + 255 * glintA)
      }

      rgba[off] = r
      rgba[off + 1] = g
      rgba[off + 2] = b
      rgba[off + 3] = Math.round(cardA * 255)
    }
  }

  const png = encodeRgbaToPngBuffer(dim, dim, rgba)
  if (iconCache.size > 24) iconCache.clear()
  iconCache.set(cacheKey, png)
  return png
}
