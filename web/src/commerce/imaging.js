import JSZip from 'jszip'
import { readImage, alphaBounds, renderDelivery, imageExtension } from '../imageDelivery.js'
import { shots, photoFor, channels, deliverySpecs, approved, ruleVersion } from '../../shared/commerce.mjs'
import { removeBackdrop } from '../../shared/commerce-mask.mjs'

function surface(edge, height = edge) {
  const canvas = document.createElement('canvas')
  canvas.width = edge
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  return ctx
}
export async function importPhoto(file, index) {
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
    const src = ctx.canvas.toDataURL(bounds.transparent ? 'image/png' : 'image/jpeg', 0.97)
    return {
      id: crypto.randomUUID(),
      name: file.name.slice(0, 200),
      src,
      view: index === 0 ? 'front' : 'other',
      width: ctx.canvas.width,
      height: ctx.canvas.height,
    }
  } finally {
    bitmap.close()
  }
}

// Reject ambiguous cutouts before spending credits on a backdrop.
export async function prepareSubject(p, k) {
  const image = await readImage(photoFor(p, k).src)
  if (k === 'detail' || k === 'wear') return image
  const { width, height, context } = image
  const frame = context.getImageData(0, 0, width, height)
  const method = removeBackdrop(frame.data, width, height, p.tolerance)
  if (method === 'edge') context.putImageData(frame, 0, 0)
  const bounds = alphaBounds(context, width, height)
  if (bounds.empty || bounds.width * bounds.height < width * height * 0.003)
    throw Error('主体太小，请调整抠图容差或换透明 PNG')
  return { ...image, bounds, method }
}
function drawProduct(ctx, image, ratio, y) {
  const { bounds: b, canvas } = image,
    edge = ctx.canvas.width
  const scale = (edge * ratio) / Math.max(b.width, b.height),
    w = b.width * scale,
    h = b.height * scale
  ctx.drawImage(canvas, b.x, b.y, b.width, b.height, (edge - w) / 2, y * edge - h / 2, w, h)
}
export async function makeMaster(p, k, subject, generated) {
  const edge = 2048,
    ctx = surface(edge)
  const notes = []
  if (subject.method === 'edge') notes.push('已抠除边缘相连的近似纯色背景，核对边缘与孔洞')
  if (Math.max(subject.width, subject.height) < 1200) notes.push('原图分辨率偏低，请检查放大清晰度')
  if (k === 'alpha' || k === 'main') {
    if (k === 'main') {
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, edge, edge)
    }
    drawProduct(ctx, subject, 0.9, 0.5)
  } else if (k === 'detail') {
    const { width, height, canvas } = subject
    const side = Math.min(width, height) * (photoFor(p, k).view === 'detail' ? 1 : 0.58)
    ctx.drawImage(canvas, (width - side) / 2, (height - side) / 2, side, side, 0, 0, edge, edge)
    if (photoFor(p, k).view !== 'detail') notes.push('未指定细节实拍，已取主图中心区域')
  } else if (k === 'feature') {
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
    if (alphaBounds(scene.context, scene.width, scene.height).empty) throw Error('模型返回了全透明图片')
    if (k === 'wear') {
      if (scene.width !== scene.height) throw Error('穿搭图比例异常，原任务请在任务中心核对')
      notes.push('AI 穿搭示意，核对款式、结构、授权及披露，不代表实际合身度')
    }
    const side = Math.min(scene.width, scene.height)
    ctx.drawImage(scene.canvas, (scene.width - side) / 2, (scene.height - side) / 2, side, side, 0, 0, edge, edge)
    if (k !== 'wear') {
      const ratio = k === 'still' ? 0.72 : 0.58
      const bottom = 0.56 + (ratio * subject.bounds.height) / Math.max(subject.bounds.height, subject.bounds.width) / 2
      ctx.save()
      ctx.translate(edge / 2, bottom * edge)
      ctx.scale(1, 0.12)
      const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, edge * 0.37)
      shadow.addColorStop(0, 'rgba(0,0,0,.26)')
      shadow.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = shadow
      ctx.fillRect(-edge, -edge, 2 * edge, 2 * edge)
      ctx.restore()
      drawProduct(ctx, subject, ratio, 0.56)
      notes.push('商品主体为原图合成，检查光影、比例及背景是否多出商品')
    }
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
  }
}

// Add a JPEG XMP packet *after* Canvas re-encoding. Never market an AI composite as a photograph.
async function markAI(blob, wear) {
  const type = wear ? 'trainedAlgorithmicMedia' : 'compositeWithTrainedAlgorithmicMedia'
  const xmp = `http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/${type}"${wear ? ' xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:subject><rdf:Bag><rdf:li>contains-synthetic-performer</rdf:li></rdf:Bag></dc:subject></rdf:Description>' : '/>'}</rdf:RDF></x:xmpmeta>`
  const bytes = new TextEncoder().encode(xmp),
    len = bytes.length + 2
  return new Blob([blob.slice(0, 2), new Uint8Array([255, 225, len >> 8, len & 255]), bytes, blob.slice(2)], {
    type: 'image/jpeg',
  })
}
export async function derive(src, k, spec) {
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
  const blob = shots[k].ai ? await markAI(raw, k === 'wear') : raw
  if (blob.size > limit * 1024 ** 2) throw Error(`超过内部交付上限 ${limit} MB`)
  // Re-open final bytes, not the pre-encoding canvas.
  {
    const { width, height, context } = await readImage(blob)
    if (width !== edge || height !== edge) throw Error('交付尺寸异常')
    const bounds = alphaBounds(context, width, height)
    if (bounds.empty || (k === 'alpha' && !bounds.transparent)) throw Error('透明通道或图片内容异常')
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
        throw Error('主体占比估计不足 85% 或与底色过近，请检查原图与抠图容差')
    }
    return { blob, extension }
  }
}
export async function packageApproved(c, report) {
  const zip = new JSZip(),
    files = [],
    omitted = []
  let bytes = 0
  for (const p of c.items)
    for (const k of c.kinds) {
      const sku = p.sku.trim(),
        r = p.results[k]
      if (!approved(c, p, k)) {
        omitted.push({ sku, kind: k, reason: '未定稿或已变更' })
        continue
      }
      for (const spec of deliverySpecs(p, k, c.platforms, c.rules)) {
        const platform = channels[spec.platform]?.name || '透明素材'
        report(`${sku} · ${shots[k].name} · ${platform}`)
        const { blob, extension } = await derive(r.src, k, spec)
        const path = `${spec.platform}/${sku}/${sku}_${k}.${extension}`
        bytes += blob.size
        if (bytes > 200 * 1024 ** 2) throw Error('交付包超过 200 MB，请分平台或分项目导出')
        zip.file(path, blob)
        files.push({
          path,
          sku,
          platform,
          category: p.category,
          kind: k,
          width: spec.edge,
          height: spec.edge,
          bytes: blob.size,
          role: spec.role,
          ai: !!shots[k].ai,
          model: r.model,
          attempt: r.attempt,
          approvedAt: r.approvedAt,
          check: spec.review,
        })
      }
    }
  if (!files.length) throw Error('尚无定稿')
  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        ruleVersion,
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
  return { blob: await zip.generateAsync({ type: 'blob' }), count: files.length, partial: omitted.length > 0 }
}
