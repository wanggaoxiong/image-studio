import { crc32, createInflate } from 'node:zlib'
import { safeUpstreamFetch } from './ssrf-guard.mjs'

// All Studio generation adapters request PNG. Never persist an expiring URL, HTML
// error page, or an arbitrary byte string labelled "image/png" as a paid result.
const MAX_BYTES = 48 * 1024 * 1024
const MAX_PIXELS = 4096 * 4096
const PNG = Buffer.from('89504e470d0a1a0a', 'hex')
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]

function invalid() { throw new Error('无效的 PNG 图片') }

async function inspectPng(bytes) {
  if (bytes.length < 57 || bytes.length > MAX_BYTES || !bytes.subarray(0, 8).equals(PNG)) invalid()
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  const [depth, color, compression, filter, interlace] = bytes.subarray(24, 29)
  if (!width || !height || width > 16384 || height > 16384 || width * height > MAX_PIXELS ||
      !DEPTHS[color]?.includes(depth) || compression || filter || interlace > 1) invalid()

  const parts = []
  let palette = false, ended = false, afterData = false
  for (let i = 8; i + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(i)
    const end = i + 8 + length
    if (end + 4 > bytes.length || crc32(bytes.subarray(i + 4, end)) !== bytes.readUInt32BE(end)) invalid()
    const tag = bytes.toString('latin1', i + 4, i + 8)
    if (i === 8 && tag !== 'IHDR') invalid()
    if (tag === 'IHDR') {
      if (i !== 8 || length !== 13) invalid()
    } else if (tag === 'PLTE') {
      if (palette || parts.length || color === 0 || color === 4 || !length || length % 3 || length > 768) invalid()
      palette = true
    } else if (tag === 'IDAT') {
      if (afterData || (color === 3 && !palette)) invalid()
      parts.push(bytes.subarray(i + 8, end))
    } else if (tag === 'IEND') {
      if (length || !parts.length || end + 4 !== bytes.length) invalid()
      ended = true
    } else {
      if (!/^[a-z][a-zA-Z]{3}$/.test(tag)) invalid() // unknown critical chunk
      if (parts.length) afterData = true
    }
    i = end + 4
  }
  if (!ended) invalid()

  // Validate the complete compressed stream and each scanline, including Adam7.
  // Stream rather than retaining an uncompressed 4K bitmap for every concurrent job.
  const rowSizes = []
  for (const [x, y, dx, dy] of interlace ? ADAM7 : [[0, 0, 1, 1]]) {
    if (width <= x || height <= y) continue
    const rowBytes = 1 + Math.ceil(Math.ceil((width - x) / dx) * depth * CHANNELS[color] / 8)
    for (let line = y; line < height; line += dy) rowSizes.push(rowBytes)
  }
  let row = 0, offset = 0
  const stream = createInflate()
  stream.end(parts.length === 1 ? parts[0] : Buffer.concat(parts))
  for await (const chunk of stream) {
    while (offset < chunk.length) {
      if (row >= rowSizes.length || chunk[offset] > 4) invalid()
      offset += rowSizes[row++]
    }
    offset -= chunk.length
  }
  if (offset || row !== rowSizes.length) invalid()
  return { width, height }
}

async function readCandidate(image, fetchFn, deadline) {
  const source = image?.dataUrl || image?.url
  if (typeof source !== 'string' || !source) invalid()
  if (source.startsWith('data:')) {
    const prefix = 'data:image/png;base64,'
    if (!source.startsWith(prefix) || source.length > prefix.length + 4 * Math.ceil(MAX_BYTES / 3)) invalid()
    const base64 = source.slice(prefix.length).replace(/\s/g, '')
    const bytes = Buffer.from(base64, 'base64')
    if (!bytes.length || bytes.toString('base64').replace(/=+$/, '') !== base64.replace(/={1,2}$/, '')) invalid()
    return bytes
  }
  if (deadline.aborted) invalid()
  const response = await safeUpstreamFetch(source, {
    method: 'GET', signal: AbortSignal.any([deadline, AbortSignal.timeout(15_000)]),
  }, { allowQuery: true, fetchFn })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel()
    invalid()
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > MAX_BYTES) invalid()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

export async function collectDeliverableImages(candidates, requestedCount, { fetchFn, signal } = {}) {
  const entries = Array.isArray(candidates) ? candidates : []
  const images = []
  const deadline = AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])])
  let checked = 0
  for (const candidate of entries) {
    signal?.throwIfAborted()
    if (images.length >= requestedCount || checked >= 20) break
    checked++
    try {
      const bytes = await readCandidate(candidate, fetchFn, deadline)
      const dimensions = await inspectPng(bytes)
      images.push({
        dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
        revisedPrompt: typeof candidate.revisedPrompt === 'string' ? candidate.revisedPrompt : '',
        ...dimensions,
      })
    } catch {
      // One failed download/decoder must not discard a valid sibling or cause a model retry.
      // In particular, don't copy exceptions containing signed download URLs to a job.
    }
  }
  return {
    images, returnedCount: entries.length,
    invalidCount: checked - images.length, ignoredCount: entries.length - checked,
  }
}
