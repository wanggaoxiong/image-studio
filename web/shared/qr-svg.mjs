// Zero-dependency ISO/IEC 18004 QR Code SVG Generator (Versions 1–6, Byte Mode, ECC Level L).
// Enables instant mobile scan-to-open & PWA installation without any third-party packages or cloud calls.

const VERSION_SPECS = [
  null,
  { size: 21, totalCodewords: 26, ecCodewords: 7, align: [] },
  { size: 25, totalCodewords: 44, ecCodewords: 10, align: [6, 18] },
  { size: 29, totalCodewords: 70, ecCodewords: 15, align: [6, 22] },
  { size: 33, totalCodewords: 100, ecCodewords: 20, align: [6, 26] },
  { size: 37, totalCodewords: 134, ecCodewords: 26, align: [6, 30] },
  { size: 41, totalCodewords: 172, ecCodewords: 36, numBlocks: 2, align: [6, 34] },
]

const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
;(() => {
  let x = 1
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255]
})()

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function reedSolomonGenerator(degree) {
  let poly = [1]
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0)
    const root = GF_EXP[i]
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], root)
    }
    poly = next
  }
  return poly
}

function reedSolomonRemainder(data, ecCount) {
  const gen = reedSolomonGenerator(ecCount)
  const rem = new Uint8Array(ecCount)
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ rem[0]
    rem.copyWithin(0, 1)
    rem[ecCount - 1] = 0
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j += 1) {
        rem[j] ^= gfMul(gen[j + 1], factor)
      }
    }
  }
  return rem
}

function bchFormatBits(ecLevelBits, maskPattern) {
  const data = (ecLevelBits << 3) | maskPattern
  let rem = data << 10
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10)
  }
  return (((data << 10) | rem) ^ 0x5412) & 0x7fff
}

export function renderQrCodeSvg(text, { pixelSize = 168, fg = '#111827', bg = '#FFFFFF' } = {}) {
  const bytes = new TextEncoder().encode(String(text || '').trim() || 'http://127.0.0.1:8798')
  let version = 1
  while (version <= 6) {
    const spec = VERSION_SPECS[version]
    const dataCap = spec.totalCodewords - spec.ecCodewords
    if (bytes.length + 2 <= dataCap) break
    version += 1
  }
  if (version > 6) {
    throw new Error('URL 过长，超出轻量二维码容量上限。')
  }

  const spec = VERSION_SPECS[version]
  const dataCap = spec.totalCodewords - spec.ecCodewords
  const bits = []
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1)
  }

  pushBits(0b0100, 4) // Byte mode
  pushBits(bytes.length, 8)
  for (const b of bytes) pushBits(b, 8)
  const maxBits = dataCap * 8
  pushBits(0, Math.min(4, maxBits - bits.length))
  while (bits.length % 8 !== 0) bits.push(0)

  const dataWords = new Uint8Array(dataCap)
  for (let i = 0; i < bits.length / 8; i += 1) {
    let w = 0
    for (let b = 0; b < 8; b += 1) w = (w << 1) | bits[i * 8 + b]
    dataWords[i] = w
  }
  const padBytes = [0xec, 0x11]
  for (let i = bits.length / 8, p = 0; i < dataCap; i += 1, p ^= 1) {
    dataWords[i] = padBytes[p]
  }

  let finalCodewords
  if (spec.numBlocks === 2) {
    const halfData = dataCap / 2
    const halfEc = spec.ecCodewords / 2
    const b1 = dataWords.slice(0, halfData)
    const b2 = dataWords.slice(halfData)
    const e1 = reedSolomonRemainder(b1, halfEc)
    const e2 = reedSolomonRemainder(b2, halfEc)
    finalCodewords = []
    for (let i = 0; i < halfData; i += 1) finalCodewords.push(b1[i], b2[i])
    for (let i = 0; i < halfEc; i += 1) finalCodewords.push(e1[i], e2[i])
  } else {
    const ec = reedSolomonRemainder(dataWords, spec.ecCodewords)
    finalCodewords = [...dataWords, ...ec]
  }

  const n = spec.size
  const modules = Array.from({ length: n }, () => new Uint8Array(n))
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n))

  const setFunc = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return
    modules[y][x] = dark ? 1 : 0
    isFunc[y][x] = 1
  }

  const drawFinder = (ox, oy) => {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const inOuter = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6
        const inRing = dx === 0 || dx === 6 || dy === 0 || dy === 6
        const inCore = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4
        setFunc(ox + dx, oy + dy, inOuter && (inRing || inCore))
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(n - 7, 0)
  drawFinder(0, n - 7)

  for (let i = 8; i < n - 8; i += 1) {
    setFunc(i, 6, i % 2 === 0)
    setFunc(6, i, i % 2 === 0)
  }

  if (spec.align.length) {
    for (const ay of spec.align) {
      for (const ax of spec.align) {
        if ((ax === 6 && ay === 6) || (ax === 6 && ay === n - 7) || (ax === n - 7 && ay === 6)) continue
        for (let dy = -2; dy <= 2; dy += 1) {
          for (let dx = -2; dx <= 2; dx += 1) {
            setFunc(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
          }
        }
      }
    }
  }

  // Reserve format info & dark module
  for (let i = 0; i <= 8; i += 1) {
    if (!isFunc[8][i]) isFunc[8][i] = 1
    if (!isFunc[i][8]) isFunc[i][8] = 1
  }
  for (let i = 0; i < 8; i += 1) {
    isFunc[8][n - 1 - i] = 1
    isFunc[n - 1 - i][8] = 1
  }
  setFunc(8, n - 8, true)

  const allBits = []
  for (const cw of finalCodewords) {
    for (let b = 7; b >= 0; b -= 1) allBits.push((cw >>> b) & 1)
  }

  let bitIdx = 0
  let upward = true
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < n; vert += 1) {
      const y = upward ? n - 1 - vert : vert
      for (let j = 0; j < 2; j += 1) {
        const x = right - j
        if (!isFunc[y][x]) {
          const rawBit = bitIdx < allBits.length ? allBits[bitIdx++] : 0
          const masked = rawBit ^ ((x + y) % 2 === 0 ? 1 : 0) // Mask pattern 0
          modules[y][x] = masked
        }
      }
    }
    upward = !upward
  }

  // Write Format Bits (ECC Level L = 0b01, Mask 0 = 0b000)
  const fmt = bchFormatBits(0b01, 0)
  for (let i = 0; i <= 5; i += 1) modules[8][i] = (fmt >>> i) & 1
  modules[8][7] = (fmt >>> 6) & 1
  modules[8][8] = (fmt >>> 7) & 1
  modules[7][8] = (fmt >>> 8) & 1
  for (let i = 9; i < 15; i += 1) modules[14 - i][8] = (fmt >>> i) & 1

  for (let i = 0; i < 8; i += 1) modules[8][n - 1 - i] = (fmt >>> i) & 1
  for (let i = 8; i < 15; i += 1) modules[n - 15 + i][8] = (fmt >>> i) & 1
  modules[n - 8][8] = 1

  const margin = 3
  const viewDim = n + margin * 2
  const rects = []
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (modules[y][x]) rects.push(`M${x + margin},${y + margin}h1v1h-1z`)
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewDim} ${viewDim}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges" role="img" aria-label="移动端扫码安装二维码">
  <rect width="${viewDim}" height="${viewDim}" rx="2" fill="${bg}"/>
  <path d="${rects.join('')}" fill="${fg}"/>
</svg>`
}
