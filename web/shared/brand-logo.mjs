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
  { id: 'indigo-dark', label: '电光钴蓝', bg: '#111318', primary: '#3B82F6', accent: '#93C5FD', fg: '#F8FAFC', brandAccent: '#2563EB' },
  { id: 'copper-dark', label: '曜石暖铜', bg: '#18181B', primary: '#E07A43', accent: '#F7C59F', fg: '#FAFAFA', brandAccent: '#D96B38' },
  { id: 'emerald-studio', label: '翡翠暗青', bg: '#0F1A17', primary: '#10B981', accent: '#6EE7B7', fg: '#F0FDF4', brandAccent: '#0D9488' },
  { id: 'violet-ink', label: '极光靛紫', bg: '#141122', primary: '#8B5CF6', accent: '#C4B5FD', fg: '#FAF5FF', brandAccent: '#7C3AED' },
])

export const BRAND_ACCENT_PRESETS = Object.freeze([
  { id: 'blue', label: '科技蓝', hex: '#2563EB', darkHex: '#3B82F6' },
  { id: 'coral', label: '暗房橙', hex: '#DC5A2A', darkHex: '#E87348' },
  { id: 'teal', label: '松石青', hex: '#0D9488', darkHex: '#14B8A6' },
  { id: 'violet', label: '极光紫', hex: '#7C3AED', darkHex: '#8B5CF6' },
  { id: 'slate', label: '极简黑', hex: '#18181B', darkHex: '#6366F1' },
])

export function renderDefaultStudioMarkSvg(accent = '#2563EB') {
  const safeAccent = /^#[0-9a-fA-F]{6}$/.test(String(accent || '')) ? accent : '#2563EB'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="Studio Emblem">
  <defs>
    <linearGradient id="ism" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${safeAccent}"/>
      <stop offset="100%" stop-color="#60A5FA"/>
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="60" height="60" rx="15" fill="#14161B"/>
  <rect x="3" y="3" width="58" height="58" rx="14" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="1.5"/>
  <circle cx="32" cy="32" r="18" fill="none" stroke="url(#ism)" stroke-width="4.5"/>
  <rect x="23" y="23" width="18" height="18" rx="5.5" transform="rotate(15 32 32)" fill="url(#ism)"/>
  <circle cx="32" cy="32" r="4.8" fill="#14161B"/>
  <circle cx="42.5" cy="21" r="2.6" fill="#FFFFFF"/>
</svg>`
}

export function getDefaultBrandLogoUrl(accent = '#2563EB') {
  return `data:image/svg+xml;utf8,${encodeURIComponent(renderDefaultStudioMarkSvg(accent))}`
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

export function deriveBrandAccentCssVars(accentHex = '#2563EB', theme = 'light') {
  const valid = /^#([0-9a-fA-F]{6})$/.exec(String(accentHex || '').trim())
  const baseHex = valid ? `#${valid[1]}` : '#2563EB'
  // If user chose pure near-black (#18181B) in light mode, auto-lift to readable indigo in dark mode!
  const r = parseInt(baseHex.slice(1, 3), 16)
  const g = parseInt(baseHex.slice(3, 5), 16)
  const b = parseInt(baseHex.slice(5, 7), 16)
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  if (theme === 'dark' && lum < 0.22) {
    return {
      '--brand-accent': '#3B82F6',
      '--brand-accent-deep': '#93C5FD',
      '--brand-accent-soft': 'rgba(59, 130, 246, 0.18)',
    }
  }
  const deepen = (c) => Math.max(0, Math.min(255, Math.round(c * (theme === 'dark' ? 1.18 : 0.84))))
  const deepHex = `#${[deepen(r), deepen(g), deepen(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`
  return {
    '--brand-accent': baseHex,
    '--brand-accent-deep': deepHex,
    '--brand-accent-soft': `rgba(${r}, ${g}, ${b}, ${theme === 'dark' ? '0.18' : '0.10'})`,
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

  const monogramLayer = showMonogram && badgeText
    ? `<text x="256" y="454" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif" font-size="44" font-weight="700" letter-spacing="4" fill="${escapeXml(fg)}" opacity="0.88">${badgeText}</text>`
    : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="${safeTitle}">
  <title>${safeTitle}</title>
  <defs>
    <linearGradient id="g-main" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(primary)}"/>
      <stop offset="100%" stop-color="${escapeXml(accent)}"/>
    </linearGradient>
  </defs>
  <rect x="16" y="16" width="480" height="480" rx="${safeRadius}" fill="${escapeXml(bg)}"/>
  ${motif}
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
