// Client-side WeChat-friendly vertical comparison poster synthesizer ($0 API cost).

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('海报图片加载失败'))
    img.src = src
  })
}

function drawContained(ctx, img, x, y, boxW, boxH) {
  const scale = Math.min(boxW / img.naturalWidth, boxH / img.naturalHeight)
  const dw = Math.round(img.naturalWidth * scale)
  const dh = Math.round(img.naturalHeight * scale)
  const dx = Math.round(x + (boxW - dw) / 2)
  const dy = Math.round(y + (boxH - dh) / 2)
  ctx.drawImage(img, dx, dy, dw, dh)
}

export async function renderComparisonPosterDataUrl({
  title = 'Image Studio 作品对比',
  brandName = 'Image Studio',
  accentColor = '#2563EB',
  workflowLabel = 'AI 视觉创作',
  beforeUrl = '',
  afterUrl = '',
  modelLabel = '',
}) {
  if (!afterUrl) throw new Error('缺少结果图片，无法生成分享海报。')
  const afterImg = await loadImage(afterUrl)
  const beforeImg = beforeUrl ? await loadImage(beforeUrl).catch(() => null) : null

  const width = 1080
  const pad = 56
  const innerW = width - pad * 2
  const slotH = beforeImg ? 640 : 920
  const headerH = 156
  const footerH = 110
  const gap = beforeImg ? 44 : 0
  const height = headerH + (beforeImg ? slotH * 2 + gap : slotH) + footerH

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')

  // Dark Studio poster background
  ctx.fillStyle = '#18181B'
  ctx.fillRect(0, 0, width, height)

  // Header
  ctx.fillStyle = '#F4F4F5'
  ctx.font = '700 38px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  ctx.fillText(String(title).slice(0, 22), pad, 76)
  ctx.fillStyle = '#A1A1AA'
  ctx.font = '500 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  ctx.fillText(`${workflowLabel}${modelLabel ? ` · ${modelLabel}` : ''} · ${afterImg.naturalWidth}×${afterImg.naturalHeight}`, pad, 118)

  let cursorY = headerH
  if (beforeImg) {
    ctx.fillStyle = '#242429'
    ctx.beginPath()
    ctx.roundRect(pad, cursorY, innerW, slotH, 24)
    ctx.fill()
    drawContained(ctx, beforeImg, pad + 24, cursorY + 48, innerW - 48, slotH - 68)
    ctx.fillStyle = 'rgba(24,24,27,0.78)'
    ctx.beginPath()
    ctx.roundRect(pad + 20, cursorY + 16, 132, 38, 12)
    ctx.fill()
    ctx.fillStyle = '#E4E4E7'
    ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText('原始底图', pad + 44, cursorY + 42)
    cursorY += slotH + gap
  }

  ctx.fillStyle = '#242429'
  ctx.beginPath()
  ctx.roundRect(pad, cursorY, innerW, slotH, 24)
  ctx.fill()
  drawContained(ctx, afterImg, pad + 24, cursorY + 48, innerW - 48, slotH - 68)
  ctx.fillStyle = accentColor || '#2563EB'
  ctx.beginPath()
  ctx.roundRect(pad + 20, cursorY + 16, 132, 38, 12)
  ctx.fill()
  ctx.fillStyle = '#FFFFFF'
  ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  ctx.fillText('生成结果', pad + 44, cursorY + 42)

  // Footer
  ctx.fillStyle = '#71717A'
  ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  ctx.fillText(`${brandName || 'Image Studio'} · 长按保存高清对比图`, pad, height - 42)

  return canvas.toDataURL('image/png')
}
