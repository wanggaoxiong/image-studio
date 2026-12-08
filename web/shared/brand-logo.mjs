// Deterministic $0-cost parametric SVG Brand Logo Studio + multi-size ICO binary encoder.

export const LOGO_GEOMETRIES = Object.freeze([
  { id: 'aperture', label: '光学光圈', subtitle: '精密影像叶片与中心取景窗' },
  { id: 'prism', label: '折光棱镜', subtitle: '多光谱切面与立体折射层次' },
  { id: 'layers', label: '画布叠影', subtitle: '原图底板与衍生图层非破坏性叠加' },
  { id: 'grid', label: '瑞士网格', subtitle: '黄金分割参考线与视觉焦点' },
  { id: 'orbit', label: '双轨星环', subtitle: '多模型并行协同与焦点聚合' },
  { id: 'bauhaus', label: '包豪斯几何', subtitle: '极简圆方对比与雕塑感负空间' },
])

export const LOGO_PALETTES = Object.freeze([
  { id: 'mist-blue', label: '雾霭静蓝', bg: '#1D2230', lightBg: '#EEF3FF', primary: '#4B7BF5', accent: '#8BB2FF', fg: '#F8FAFC', lightFg: '#1E293B', brandAccent: '#4B7BF5' },
  { id: 'sage-emerald', label: '鼠尾草绿', bg: '#182420', lightBg: '#ECF7F2', primary: '#2F8F6B', accent: '#7AD3B0', fg: '#F0FDF4', lightFg: '#163026', brandAccent: '#2F8F6B' },
  { id: 'copper-dark', label: '温润琥珀', bg: '#221D1A', lightBg: '#FDF3EC', primary: '#D46B3E', accent: '#F3B391', fg: '#FAFAFA', lightFg: '#2C1D16', brandAccent: '#D46B3E' },
  { id: 'lavender-ink', label: '静谧鸢尾', bg: '#1E1B2E', lightBg: '#F3F0FF', primary: '#6E5CE6', accent: '#B4A7FA', fg: '#FAF5FF', lightFg: '#221C42', brandAccent: '#6E5CE6' },
])

export const BRAND_ACCENT_PRESETS = Object.freeze([
  { id: 'mist-blue', label: '雾霭蓝（轻盈默认）', hex: '#4B7BF5', darkHex: '#5E8BFF' },
  { id: 'sage', label: '鼠尾草绿', hex: '#2F8F6B', darkHex: '#3EA880' },
  { id: 'amber', label: '温润琥珀', hex: '#D46B3E', darkHex: '#E27D52' },
  { id: 'iris', label: '静谧鸢尾', hex: '#6E5CE6', darkHex: '#8474F2' },
  { id: 'graphite', label: '高级石墨', hex: '#334155', darkHex: '#64748B' },
])

export function renderDefaultStudioMarkSvg(accent = '#4B7BF5', variant = 'dark', { compactFavicon = false } = {}) {
  const safeAccent = /^#[0-9a-fA-F]{6}$/.test(String(accent || '')) ? accent : '#4B7BF5'
  const isLight = variant === 'light'
  const cardBg = isLight ? '#EEF3FC' : '#1E222D'
  const cardStroke = isLight ? 'rgba(75, 123, 245, 0.24)' : 'rgba(255, 255, 255, 0.16)'
  const centerHole = isLight ? '#FFFFFF' : '#1E222D'
  const glint = isLight ? safeAccent : '#FFFFFF'
  const pad = compactFavicon ? 0 : 1
  const size = 64 - pad * 2
  const rx = compactFavicon ? 15 : 15
  const innerScale = compactFavicon ? 1.22 : 1.14
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="Studio Emblem">
  <defs>
    <linearGradient id="ism-${variant}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${safeAccent}"/>
      <stop offset="100%" stop-color="#7AA7FF"/>
    </linearGradient>
  </defs>
  <rect x="${pad}" y="${pad}" width="${size}" height="${size}" rx="${rx}" fill="${cardBg}"/>
  ${compactFavicon ? '' : `<rect x="1.75" y="1.75" width="60.5" height="60.5" rx="14.25" fill="none" stroke="${cardStroke}" stroke-width="1.5"/>`}
  <g transform="translate(32 32) scale(${innerScale}) translate(-32 -32)">
    <circle cx="32" cy="32" r="19.5" fill="none" stroke="url(#ism-${variant})" stroke-width="5"/>
    <rect x="21.5" y="21.5" width="21" height="21" rx="6.2" transform="rotate(15 32 32)" fill="url(#ism-${variant})"/>
    <circle cx="32" cy="32" r="5.2" fill="${centerHole}"/>
    <circle cx="44" cy="19.5" r="2.8" fill="${glint}"/>
  </g>
</svg>`
}

export function getDefaultBrandLogoUrl(accent = '#4B7BF5', variant = 'dark', options = {}) {
  return `data:image/svg+xml;utf8,${encodeURIComponent(renderDefaultStudioMarkSvg(accent, variant, options))}`
}

/**
 * Sanitizes an uploaded SVG string by stripping script/foreignObject/iframe/event-handler vectors.
 */
export function sanitizeCustomBrandSvg(rawSvg) {
  const text = String(rawSvg || '').trim()
  if (!text.includes('<svg') || !text.includes('</svg>')) {
    throw new Error('上传的 SVG 文件不包含有效的 <svg> 根节点。')
  }
  if (text.length > 512 * 1024) {
    throw new Error('SVG 文件体积不能超过 512KB。')
  }
  const cleaned = text
    .replace(/<\?(?:xml|php)[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<(script|foreignObject|iframe|object|embed|audio|video)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|foreignObject|iframe|object|embed|audio|video)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:href|xlink:href)\s*=\s*(?:"\s*(?:javascript:|data:text\/html)[^"]*"|'\s*(?:javascript:|data:text\/html)[^']*')/gi, '')
  if (!cleaned.includes('<svg')) {
    throw new Error('SVG 安全清洗后内容为空，请上传标准纯图形 SVG。')
  }
  return cleaned
}

export function deriveBrandAccentCssVars(accentHex = '#4B7BF5', theme = 'light') {
  const valid = /^#([0-9a-fA-F]{6})$/.exec(String(accentHex || '').trim())
  const baseHex = valid ? `#${valid[1]}` : '#4B7BF5'
  const r = parseInt(baseHex.slice(1, 3), 16)
  const g = parseInt(baseHex.slice(3, 5), 16)
  const b = parseInt(baseHex.slice(5, 7), 16)
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  if (theme === 'dark' && lum < 0.25) {
    return {
      '--brand-accent': '#5E8BFF',
      '--brand-accent-deep': '#93C5FD',
      '--brand-accent-soft': 'rgba(94, 139, 255, 0.16)',
    }
  }
  const deepen = (c) => Math.max(0, Math.min(255, Math.round(c * (theme === 'dark' ? 1.15 : 0.86))))
  const deepHex = `#${[deepen(r), deepen(g), deepen(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`
  return {
    '--brand-accent': baseHex,
    '--brand-accent-deep': deepHex,
    '--brand-accent-soft': `rgba(${r}, ${g}, ${b}, ${theme === 'dark' ? '0.16' : '0.09'})`,
  }
}

function escapeXml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export function deriveMonogram(brandName = 'Image Studio') {
  const words = String(brandName || 'Image Studio').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return 'IS'
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase().slice(0, 2)
  }
  return words[0].slice(0, 2).toUpperCase()
}

export function renderBrandLogoSvg({
  brandName = 'Image Studio',
  monogram = '',
  geometry = 'aperture',
  bg = '#18181B',
  primary = '#E07A43',
  accent = '#F7C59F',
  fg = '#FAFAFA',
  cornerRadius = 112,
  showMonogram = false,
  compactFavicon = false,
} = {}) {
  const safeRadius = Math.max(0, Math.min(256, Number(cornerRadius) || 112))
  const safeTitle = escapeXml(brandName || 'Image Studio')
  const badgeText = escapeXml((monogram || deriveMonogram(brandName)).slice(0, 3))

  let motif = ''
  switch (geometry) {
    case 'prism':
      motif = `
        <polygon points="256,96 404,376 108,376" fill="url(#g-main)" opacity="0.92"/>
        <polygon points="256,96 404,376 256,312" fill="${escapeXml(accent)}" opacity="0.46"/>
        <polygon points="256,164 334,344 178,344" fill="${escapeXml(bg)}" opacity="0.78"/>
        <circle cx="256" cy="284" r="28" fill="${escapeXml(primary)}"/>`
      break
    case 'layers':
      motif = `
        <rect x="116" y="168" width="212" height="212" rx="42" fill="${escapeXml(accent)}" opacity="0.28"/>
        <rect x="150" y="134" width="212" height="212" rx="42" fill="url(#g-main)" opacity="0.88"/>
        <rect x="184" y="100" width="212" height="212" rx="42" fill="none" stroke="${escapeXml(fg)}" stroke-width="18" opacity="0.9"/>
        <circle cx="290" cy="206" r="34" fill="${escapeXml(fg)}" opacity="0.92"/>`
      break
    case 'grid':
      motif = `
        <rect x="112" y="112" width="288" height="288" rx="48" fill="none" stroke="${escapeXml(accent)}" stroke-width="16" opacity="0.42"/>
        <line x1="208" y1="112" x2="208" y2="400" stroke="${escapeXml(accent)}" stroke-width="12" opacity="0.38"/>
        <line x1="112" y1="304" x2="400" y2="304" stroke="${escapeXml(accent)}" stroke-width="12" opacity="0.38"/>
        <rect x="208" y="112" width="192" height="192" rx="36" fill="url(#g-main)"/>
        <circle cx="304" cy="208" r="36" fill="${escapeXml(bg)}"/>`
      break
    case 'orbit':
      motif = `
        <ellipse cx="256" cy="256" rx="164" ry="86" transform="rotate(-32 256 256)" fill="none" stroke="url(#g-main)" stroke-width="22"/>
        <ellipse cx="256" cy="256" rx="164" ry="86" transform="rotate(32 256 256)" fill="none" stroke="${escapeXml(accent)}" stroke-width="16" opacity="0.62"/>
        <circle cx="256" cy="256" r="54" fill="url(#g-main)"/>
        <circle cx="364" cy="192" r="18" fill="${escapeXml(fg)}"/>`
      break
    case 'bauhaus':
      motif = `
        <path d="M120 120 H256 A136 136 0 0 1 256 392 H120 Z" fill="url(#g-main)"/>
        <circle cx="328" cy="192" r="68" fill="${escapeXml(accent)}" opacity="0.92"/>
        <rect x="272" y="280" width="116" height="112" rx="24" fill="${escapeXml(fg)}" opacity="0.9"/>`
      break
    case 'aperture':
    default:
      motif = `
        <circle cx="256" cy="256" r="148" fill="none" stroke="url(#g-main)" stroke-width="28"/>
        <circle cx="256" cy="256" r="94" fill="${escapeXml(accent)}" opacity="0.18"/>
        <rect x="194" y="194" width="124" height="124" rx="34" transform="rotate(18 256 256)" fill="url(#g-main)"/>
        <circle cx="256" cy="256" r="34" fill="${escapeXml(bg)}"/>
        <circle cx="332" cy="176" r="16" fill="${escapeXml(fg)}" opacity="0.92"/>`
      break
  }

  const monogramLayer = showMonogram && !compactFavicon && badgeText
    ? `<text x="256" y="462" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif" font-size="44" font-weight="700" letter-spacing="4" fill="${escapeXml(fg)}" opacity="0.88">${badgeText}</text>`
    : ''

  const pad = compactFavicon ? 0 : 8
  const cardSpan = 512 - pad * 2
  const motifScale = compactFavicon ? 1.34 : (showMonogram ? 1.08 : 1.24)
  const motifShiftY = showMonogram && !compactFavicon ? -14 : 0

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="${safeTitle}">
  <title>${safeTitle}</title>
  <defs>
    <linearGradient id="g-main" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(primary)}"/>
      <stop offset="100%" stop-color="${escapeXml(accent)}"/>
    </linearGradient>
  </defs>
  <rect x="${pad}" y="${pad}" width="${cardSpan}" height="${cardSpan}" rx="${compactFavicon ? 118 : safeRadius}" fill="${escapeXml(bg)}"/>
  <g transform="translate(256 ${256 + motifShiftY}) scale(${motifScale}) translate(-256 -256)">
    ${motif}
  </g>
  ${monogramLayer}
</svg>`
}

export function generateBrandLogoCandidates(options = {}) {
  return LOGO_GEOMETRIES.map((geo) => ({
    id: geo.id,
    label: geo.label,
    subtitle: geo.subtitle,
    svg: renderBrandLogoSvg({ ...options, geometry: geo.id }),
  }))
}

/**
 * Packs one or more PNG byte buffers ({ size, bytes: Uint8Array }) into a valid Windows .ico binary.
 * Modern ICO specification supports raw PNG payloads directly inside ICONDIRENTRY.
 */
export function encodePngBuffersToIco(entries = []) {
  if (!Array.isArray(entries) || !entries.length) {
    throw new Error('至少需要一个 PNG 尺寸用于生成 ICO。')
  }
  const count = entries.length
  const headerBytes = 6 + count * 16
  const totalBytes = headerBytes + entries.reduce((sum, item) => sum + item.bytes.byteLength, 0)
  const out = new Uint8Array(totalBytes)
  const view = new DataView(out.buffer)

  // ICONDIR: Reserved=0, Type=1 (Icon), Count=entries.length
  view.setUint16(0, 0, true)
  view.setUint16(2, 1, true)
  view.setUint16(4, count, true)

  let offset = headerBytes
  entries.forEach((entry, index) => {
    const dirPos = 6 + index * 16
    const dim = entry.size >= 256 ? 0 : entry.size
    out[dirPos] = dim // width (0 means 256)
    out[dirPos + 1] = dim // height (0 means 256)
    out[dirPos + 2] = 0 // palette count
    out[dirPos + 3] = 0 // reserved
    view.setUint16(dirPos + 4, 1, true) // color planes
    view.setUint16(dirPos + 6, 32, true) // bits per pixel
    view.setUint32(dirPos + 8, entry.bytes.byteLength, true)
    view.setUint32(dirPos + 12, offset, true)
    out.set(entry.bytes, offset)
    offset += entry.bytes.byteLength
  })

  return out
}
