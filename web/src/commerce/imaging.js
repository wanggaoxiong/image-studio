import { baseline, matchesDelivery } from '../../shared/commerce-delivery.mjs'
import JSZip from 'jszip'
import { readImage, alphaBounds, renderDelivery, imageExtension } from '../imageDelivery.js'
import {
  shots,
  itemKinds,
  photoFor,
  photoLabels,
  channels,
  isEdit,
  usesModel,
  aiEdge,
  deliverySpecs,
  approved,
  ruleVersion,
} from '../../shared/commerce.mjs'
import {
  cutoutTolerance,
  whiteSweep,
  unmatteWhite,
  removeBackdrop,
  separateShadow,
  contactSpan,
} from '../../shared/commerce-mask.mjs'

function surface(edge, height = edge) {
  const canvas = document.createElement('canvas')
  canvas.width = edge
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  return ctx
}
export async function importPhoto(file, category) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 20 * 1024 ** 2)
    throw Error('请选择不超过 20 MB 的 PNG、JPG 或 WebP 图片')
  const bitmap = await createImageBitmap(file)
  try {
    const { width, height } = bitmap
    if (width * height > 40000000 || Math.min(width, height) < 32) throw Error('照片短边至少 32 px，像素不超过 4000 万')
    const ratio = Math.min(1, 2560 / Math.max(width, height))
    const ctx = surface(Math.round(width * ratio), Math.round(height * ratio))
    ctx.drawImage(bitmap, 0, 0, ctx.canvas.width, ctx.canvas.height)
    const bounds = alphaBounds(ctx, ctx.canvas.width, ctx.canvas.height)
    if (bounds.empty) throw Error('素材完全透明，无法生产')
    let { view } = photoLabels(file.name)
    if (!view && category === 'shoes') {
      // Aspect is a hint only. Never infer a sole, logo or unseen structure.
      const thumbnail = surface(160, Math.min(321, Math.max(1, Math.round((160 * height) / width))))
      if (thumbnail.canvas.height <= 320) {
        thumbnail.drawImage(bitmap, 0, 0, 160, thumbnail.canvas.height)
        const frame = thumbnail.getImageData(0, 0, 160, thumbnail.canvas.height)
        try {
          removeBackdrop(frame.data, frame.width, frame.height, 28)
          thumbnail.putImageData(frame, 0, 0)
          const box = alphaBounds(thumbnail, frame.width, frame.height)
          if (box.width > box.height * 1.8) view = 'side'
        } catch {
          /* Complex backgrounds require manual labelling. */
        }
      }
    }
    const src = ctx.canvas.toDataURL(bounds.transparent ? 'image/png' : 'image/jpeg', 0.97)
    return {
      id: crypto.randomUUID(),
      name: file.name.slice(0, 200),
      src,
      view: view || 'other',
      width: ctx.canvas.width,
      height: ctx.canvas.height,
    }
  } finally {
    bitmap.close()
  }
}

// Reject ambiguous cutouts before spending credits on a backdrop.
export async function prepareSubject(p, k, photo = photoFor(p, k)) {
  const image = await readImage(photo.src)
  if (k === 'detail' || isEdit(p, k)) return image
  const { width, height, context } = image
  const frame = context.getImageData(0, 0, width, height)
  const white = whiteSweep(frame.data, width, height)
  const tolerance = cutoutTolerance(p, white)
  const method = removeBackdrop(frame.data, width, height, tolerance)
  if (method === 'edge') context.putImageData(frame, 0, 0)
  let bounds = alphaBounds(context, width, height)
  const cleaned =
    method === 'edge' &&
    (white || p.category === 'shoes') &&
    p.removeShadow !== false &&
    separateShadow(frame.data, width, bounds)
  if (white && method === 'edge') unmatteWhite(frame.data, width, height)
  if (cleaned || white) {
    context.putImageData(frame, 0, 0)
    bounds = alphaBounds(context, width, height)
  }
  if (bounds.empty || bounds.width * bounds.height < width * height * 0.003)
    throw Error('主体太小，请调整抠图容差或换透明 PNG')
  return { ...image, bounds, method, cleaned, tolerance, contact: contactSpan(frame.data, width, bounds) }
}
function drawProduct(ctx, image, ratio, y) {
  const { bounds: b, canvas } = image,
    edge = ctx.canvas.width
  const scale = (edge * ratio) / Math.max(b.width, b.height),
    w = b.width * scale,
    h = b.height * scale
  ctx.drawImage(canvas, b.x, b.y, b.width, b.height, (edge - w) / 2, y * edge - h / 2, w, h)
}
// Place short subjects below a possible horizon. Tall subjects need headroom.
function placeOnFloor(ctx, subject, k, ground) {
  const edge = ctx.canvas.width,
    { width, height } = subject.bounds
  const scale = (k === 'still' ? 0.72 : 0.58) / Math.max(width, height)
  const w = width * scale,
    h = height * scale
  const floor = Math.max(h + 0.055, ground != null ? ground / 100 : k === 'still' ? 0.822 : 0.743)
  const [a, b] = subject.contact
  const cx = (0.5 + w * ((a + b) / 2 - 0.5)) * edge,
    cy = floor * edge
  const footprint = Math.max(0.2, b - a) * w
  const layer = (radius, depth, opacity) => {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(radius * edge, depth * edge)
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    gradient.addColorStop(0, `rgba(10,13,17,${opacity})`)
    gradient.addColorStop(0.56, `rgba(10,13,17,${opacity * 0.65})`)
    gradient.addColorStop(1, 'rgba(10,13,17,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
  }
  // Ambient penumbra, then tighter occlusion only below the actual contact span.
  layer(Math.min(w * 0.58, footprint * 0.85), w * 0.05, 0.14)
  layer(footprint * 0.67, w * 0.018, 0.23)
  layer(footprint * 0.55, w * 0.005, 0.36)
  drawProduct(ctx, subject, k === 'still' ? 0.72 : 0.58, floor - h / 2)
  return Math.round(floor * 100)
}

export async function makeMaster(p, k, subject, generated) {
  const edge = 2048,
    ctx = surface(edge)
  const notes = []
  let modelEdge
  if (subject.tolerance != null && subject.tolerance !== p.tolerance)
    notes.push(`已保护浅色主体 · 实际抠图容差 ${subject.tolerance}`)
  if (subject.cleaned) notes.push('已分离原投影，请核对底部边缘；可在商品档案关闭')
  if (subject.method === 'edge') notes.push('已抠除边缘相连的近似纯色背景，核对边缘与孔洞')
  if (Math.max(subject.width, subject.height) < 1200) notes.push('原图分辨率偏低，请检查放大清晰度')
  if (!isEdit(p, k) && (k === 'alpha' || k === 'main' || shots[k].view)) {
    if (k !== 'alpha') {
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, edge, edge)
    }
    drawProduct(ctx, subject, 0.9, 0.5)
  } else if (k === 'detail' && !isEdit(p, k)) {
    const { width, height, canvas } = subject
    const side = Math.min(width, height) * (photoFor(p, k).view === 'detail' ? 1 : 0.58)
    ctx.drawImage(canvas, (width - side) / 2, (height - side) / 2, side, side, 0, 0, edge, edge)
    if (photoFor(p, k).view !== 'detail') notes.push('未指定细节实拍，已取主图中心区域')
  } else if (k === 'feature' && !isEdit(p, k)) {
    ctx.fillStyle = '#f0f0ed'
    ctx.fillRect(0, 0, edge, edge)
    drawProduct(ctx, subject, 0.64, 0.405)
    ctx.fillStyle = '#202624'
    ctx.textAlign = 'center'
    ctx.font = 'bold 88px sans-serif'
    const chars = Array.from(p.feature.trim()),
      half = chars.length <= 19 ? chars.length : Math.ceil(chars.length / 2)
    ctx.fillText(chars.slice(0, half).join(''), edge / 2, 1740, 1800)
    ctx.fillText(chars.slice(half).join(''), edge / 2, 1865, 1800)
    notes.push('核对文字、数据来源及宣传用语')
  } else {
    const scene = await readImage(generated)
    if (k === 'alpha') {
      if (!validMatte(scene))
        throw Object.assign(
          Error('模型已返回图片，但缺少有效透明背景。请核对原任务费用，切换支持透明 PNG 的模型后再试。'),
          { code: 'INVALID_ALPHA' },
        )
      notes.push('已检查真实透明通道，请用深底检查商品边缘和孔隙')
    } else if (alphaBounds(scene.context, scene.width, scene.height).empty) throw Error('模型返回了全透明图片')
    if (scene.width !== scene.height) throw Error('模型未返回方图，请核对原任务，避免裁切商品')
    modelEdge = scene.width
    if (modelEdge < aiEdge(p)) notes.push(`实际模型返回 ${modelEdge} px，低于请求尺寸，放大不代表原生高分辨率`)
    if (k === 'feature') notes.push('请逐字核对已确认的卖点：' + p.feature.trim())
    if (k === 'detail') notes.push('AI 细节特写，不是实拍证据，请核对纹理、缝线与标志')
    if (k === 'wear') {
      notes.push('AI 穿搭示意，核对款式、结构、授权及披露，不代表实际合身度')
    }
    const side = Math.min(scene.width, scene.height)
    ctx.drawImage(scene.canvas, (scene.width - side) / 2, (scene.height - side) / 2, side, side, 0, 0, edge, edge)
    if (!isEdit(p, k)) {
      const ground = placeOnFloor(ctx, subject, k, p.ground)
      notes.push(`原商品合成 · 接触面 ${ground}% · 请检查光影、比例及背景是否有多余商品`)
    } else if (k !== 'wear') notes.push('AI 直出可能重绘商品，尤其要核对纹理、文字和商标。')
  }
  if (alphaBounds(ctx, edge, edge).empty) throw Error('图片为空，请更换素材或指定细节实拍')
  if (k !== 'alpha') {
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, edge, edge)
  }
  return {
    src: ctx.canvas.toDataURL(k === 'alpha' ? 'image/png' : 'image/jpeg', 0.96),
    notes,
    sourceId: photoFor(p, k).id,
    processing: k === 'wear' ? 'wear' : isEdit(p, k) ? 'edit' : shots[k].ai ? 'composite' : 'local',
    modelEdge,
  }
}

// A nominal alpha channel or a stray translucent pixel is not an isolated product.
function validMatte({ context, width, height }) {
  const { data } = context.getImageData(0, 0, width, height)
  let clear = 0,
    solid = 0,
    clearEdge = 0
  for (let i = 0; i < width * height; i++) {
    const a = data[4 * i + 3]
    if (a >= 128) solid++
    if (a > 8) continue
    clear++
    if (i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1) clearEdge++
  }
  return (
    clear >= width * height * 0.01 && solid >= width * height * 0.001 && clearEdge >= (2 * (width + height) - 4) * 0.8
  )
}

// Canvas encodes a new file: write XMP to the appropriate container after rendering.
function tagPng(blob, xml) {
  // Uncompressed XMP iTXt immediately after the fixed-size IHDR chunk.
  const block = new TextEncoder().encode(`iTXtXML:com.adobe.xmp\0\0\0\0\0${xml}`)
  const chunk = new Uint8Array(block.length + 8)
  const header = new DataView(chunk.buffer)
  header.setUint32(0, block.length - 4)
  chunk.set(block, 4)
  let crc = 0xffffffff
  for (const byte of block) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  header.setUint32(block.length + 4, ~crc)
  return new Blob([blob.slice(0, 33), chunk, blob.slice(33)], { type: 'image/png' })
}
async function markAI(blob, wear, edit) {
  const type = wear || edit ? 'trainedAlgorithmicMedia' : 'compositeWithTrainedAlgorithmicMedia'
  const xml = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/${type}"${wear ? ' xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:subject><rdf:Bag><rdf:li>contains-synthetic-performer</rdf:li></rdf:Bag></dc:subject></rdf:Description>' : '/>'}</rdf:RDF></x:xmpmeta>`
  if (blob.type === 'image/png') return tagPng(blob, xml)
  const bytes = new TextEncoder().encode(`http://ns.adobe.com/xap/1.0/\0${xml}`),
    len = bytes.length + 2
  return new Blob([blob.slice(0, 2), new Uint8Array([255, 225, len >> 8, len & 255]), bytes, blob.slice(2)], {
    type: 'image/jpeg',
  })
}
export async function derive(src, k, spec, processing) {
  const { edge, format, limit } = spec
  const { blob: raw } = await renderDelivery(
    src,
    {
      enabled: true,
      width: edge,
      height: edge,
      margin: 0,
      trim: false,
      occupancy: 100,
      background: k === 'alpha' ? 'transparent' : 'white',
    },
    { format, quality: 93 },
  )
  const extension = await imageExtension(raw)
  if (extension !== (format === 'jpeg' ? 'jpg' : format)) throw Error('文件实际编码异常')
  const blob = usesModel(k, processing) ? await markAI(raw, k === 'wear', processing === 'edit') : raw
  if (blob.size > limit * 1024 ** 2) throw Error(`超过内部交付上限 ${limit} MB`)
  // Re-open final bytes, not the pre-encoding canvas.
  {
    const { width, height, context } = await readImage(blob)
    if (width !== edge || height !== edge) throw Error('交付尺寸异常')
    const bounds = alphaBounds(context, width, height)
    if (
      bounds.empty ||
      (k === 'alpha' && (!bounds.transparent || (processing === 'edit' && !validMatte({ context, width, height }))))
    )
      throw Error('透明通道或图片内容异常')
    if (k === 'main') {
      const d = context.getImageData(0, 0, width, height).data
      let left = edge,
        right = 0,
        top = edge,
        bottom = 0,
        ink = 0
      for (let i = 0; i < width * height; i++) {
        const x = i % edge,
          y = Math.floor(i / edge),
          min = Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2])
        if (min !== 255 && (x < 4 || y < 4 || x >= edge - 4 || y >= edge - 4)) throw Error('主图边框不是纯白')
        if (min < 245) {
          left = Math.min(left, x)
          right = Math.max(right, x)
          top = Math.min(top, y)
          bottom = Math.max(bottom, y)
          ink++
        }
      }
      if (ink < edge * edge * 0.001 || Math.max(right - left + 1, bottom - top + 1) < edge * 0.85)
        throw Error('主体占比估计不足 85% 或与底色过近，请检查商品与背景')
    }
    return { blob, extension }
  }
}
// A single, visibly marked proof is deliberately separate from final delivery.
export async function reviewProof(result, k, format = 'jpeg') {
  const { canvas } = await readImage(result.src)
  const ctx = surface(1024)
  ctx.fillStyle = k === 'alpha' ? '#404751' : '#fff'
  ctx.fillRect(0, 0, 1024, 1024)
  ctx.drawImage(canvas, 0, 0, 1024, 1024)
  ctx.fillStyle = 'rgba(15,21,28,.66)'
  ctx.fillRect(0, 956, 1024, 68)
  ctx.fillStyle = '#fff'
  ctx.font = 'bold 25px sans-serif'
  ctx.fillText(`${shots[k].name}  /  ${usesModel(k, result.processing) ? 'AI · ' : ''}审核样张 · 非定稿`, 28, 999)
  const proof = await new Promise((resolve, reject) =>
    ctx.canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error('样张编码失败'))),
      format === 'png' ? 'image/png' : 'image/jpeg',
      0.9,
    ),
  )
  return usesModel(k, result.processing) ? markAI(proof, k === 'wear', result.processing === 'edit') : proof
}
// Only approved originals. No platform folders, preflight signatures or delivery record.
export async function packageMasters(c, report, ids) {
  const zip = new JSZip(),
    files = []
  let bytes = 0
  for (const p of c.items.filter((p) => ids.includes(p.id))) {
    for (const k of itemKinds(c, p)) {
      if (!approved(c, p, k)) continue
      const sku = p.sku.trim(),
        r = p.results[k],
        ai = usesModel(k, r.processing)
      report(`${sku} · ${shots[k].name} · 内部母图`)
      const { blob: raw, width, height } = await readImage(r.src)
      const ext = await imageExtension(raw)
      if (ai && !['jpg', 'png'].includes(ext)) throw Error(`${sku} · ${shots[k].name} 不支持写入 AI 来源标记`)
      const blob = ai
        ? await markAI(
            raw.slice(0, raw.size, ext === 'jpg' ? 'image/jpeg' : 'image/png'),
            k === 'wear',
            r.processing === 'edit',
          )
        : raw
      bytes += blob.size
      if (bytes > 200 * 1024 ** 2) throw Error('母图包超过 200 MB，请分 SKU 导出')
      const path = `internal-masters/${sku}/${sku}_${k}.${ext}`
      zip.file(path, blob)
      files.push({ path, sku, kind: k, width, height, ai, bytes: blob.size, attempt: r.attempt })
    }
  }
  if (!files.length) throw Error('所选商品尚无定稿')
  zip.file(
    'manifest.json',
    JSON.stringify({ purpose: 'internal', note: '仅供内部修图，未经渠道预检，不作为上架文件。', files }, null, 2),
  )
  return { blob: await zip.generateAsync({ type: 'blob' }), count: files.length }
}
export async function packageApproved(c, report, delta = false, ids = c.items.map((p) => p.id)) {
  const prior = baseline(c.deliveries),
    number = (c.deliveries?.length || 0) + 1
  if (!globalThis.crypto?.subtle) throw Error('文件校验需要 HTTPS 或本机环境')
  const products = c.items.filter((p) => ids.includes(p.id))
  const scope = products.length === c.items.length ? {} : { skus: [...new Set(products.map((p) => p.sku.trim()))] }
  const zip = new JSZip(),
    files = [],
    omitted = [],
    failures = [],
    checks = new Map()
  let bytes = 0
  // Validate against the original order (including duplicate SKU checks), not the subset.
  for (const p of products)
    for (const k of itemKinds(c, p)) {
      const sku = p.sku.trim(),
        r = p.results[k]
      if (!approved(c, p, k)) {
        omitted.push({
          sku,
          kind: k,
          reason: r?.state === 'rejected' ? '待返工' : r?.state === 'uncertain' ? '原任务待确认' : '未定稿或已变更',
        })
        continue
      }
      if (!checks.has(p.id)) checks.set(p.id, {})
      const passed = (checks.get(p.id)[k] = [])
      for (const spec of deliverySpecs(p, k, c.platforms, c.rules)) {
        const platform = channels[spec.platform]?.name || '透明素材'
        report(`${sku} · ${shots[k].name} · ${platform}`)
        let encoded
        try {
          encoded = await derive(r.src, k, spec, r.processing)
        } catch (e) {
          const failure = { sku, kind: k, platform, reason: (e.message || '文件预检失败').slice(0, 200) }
          failures.push(failure)
          omitted.push(failure)
          continue
        }
        const { blob, extension } = encoded
        passed.push({ signature: JSON.stringify(spec) })
        const path = `${spec.platform}/${sku}/${sku}_${k}.${extension}`
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), (b) =>
          b.toString(16).padStart(2, '0'),
        ).join('')
        if (
          delta &&
          matchesDelivery(prior.get(path), { hash, role: spec.role, check: spec.review, attempt: r.attempt })
        )
          continue
        bytes += blob.size
        if (bytes > 200 * 1024 ** 2) throw Error('交付包超过 200 MB，请分平台或分项目导出')
        zip.file(path, blob)
        files.push({
          path,
          hash,
          sku,
          platform,
          category: p.category,
          kind: k,
          width: spec.edge,
          height: spec.edge,
          bytes: blob.size,
          role: spec.role,
          ai: usesModel(k, r.processing),
          model: r.model,
          processing: r.processing,
          modelEdge: r.modelEdge,
          manualVerification: r.verified === true,
          attempt: r.attempt,
          approvedAt: r.approvedAt,
          check: spec.review,
        })
      }
    }
  if (!files.length && failures.length) return { count: 0, failures }
  if (!files.length) throw Error(delta ? '没有需要补交的文件' : '尚无定稿')
  const snapshot = {
    ...scope,
    number,
    delta,
    revision: c.rules?.revision || 1,
    status: 'exported',
    events: [{ status: 'exported', at: new Date().toISOString() }],
    files,
    omitted,
  }
  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        ...scope,
        ruleVersion,
        number,
        delta,
        revision: c.rules?.revision || 1,
        createdAt: new Date().toISOString(),
        files,
        omitted,
        note: '内部交付预设，非平台审核。SKU 文件名不是平台上传标识。',
      },
      null,
      2,
    ),
  )
  return {
    snapshot,
    blob: await zip.generateAsync({ type: 'blob' }),
    count: files.length,
    partial: omitted.length > 0,
    failures,
    checks,
  }
}
