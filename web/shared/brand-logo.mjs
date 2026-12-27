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

// Preserve intentionally different legacy palettes; newly created marks follow the UI accent.
export function followsBrandAccent(logo) {
  if (typeof logo?.followAccent === 'boolean') return logo.followAccent
  const preset = LOGO_PALETTES.find(p => p.id === logo?.paletteId)
  return !logo?.paletteId || (Boolean(logo.accentColor) && preset?.primary === String(logo.accentColor).toUpperCase())
}

export function resolveLogoPalette(logo) {
  const base = LOGO_PALETTES.find(p => p.id === logo?.paletteId) || LOGO_PALETTES[0]
  const primary = String(logo?.accentColor || '').toUpperCase()
  if (!followsBrandAccent(logo) || !/^#[0-9A-F]{6}$/.test(primary)) return base
  const preset = LOGO_PALETTES.find(p => p.primary === primary)
  if (preset) return preset
  const mix = ratio => '#' + primary.slice(1).match(/../g).map(channel =>
    Math.round(parseInt(channel, 16) * (1 - ratio) + 255 * ratio).toString(16).padStart(2, '0')).join('')
  return { ...LOGO_PALETTES[0], primary, brandAccent: primary, accent: mix(0.48), lightBg: mix(0.92) }
}

export const BRAND_ACCENT_PRESETS = Object.freeze([
  { id: 'mist-blue', label: '雾霭蓝（轻盈默认）', hex: '#4B7BF5', darkHex: '#5E8BFF' },
  { id: 'sage', label: '鼠尾草绿', hex: '#2F8F6B', darkHex: '#3EA880' },
  { id: 'amber', label: '温润琥珀', hex: '#D46B3E', darkHex: '#E27D52' },
  { id: 'iris', label: '静谧鸢尾', hex: '#6E5CE6', darkHex: '#8474F2' },
  { id: 'graphite', label: '高级石墨', hex: '#334155', darkHex: '#64748B' },
])

export const BRAND_BADGE_STYLES = Object.freeze([
  { id: 'solid-dark', label: '深邃实心底（推荐 · 所见即所得）' },
  { id: 'solid-accent', label: '品牌饱和底（满色块高醒目）' },
  { id: 'pure-symbol', label: '纯图形无底（92% 满撑符号）' },
  { id: 'adaptive-soft', label: '日夜浅深双底（柔和低反差）' },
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
  holeFill: customHoleFill = '',
  borderStroke = '',
  cornerRadius = 112,
  showMonogram = false,
  compactFavicon = false,
  opticalMode = 'standard', // 'standard' | 'emblem' | 'pure-symbol'
} = {}) {
  const safeRadius = Math.max(0, Math.min(256, Number(cornerRadius) || 112))
  const safeTitle = escapeXml(brandName || 'Image Studio')
  const badgeText = escapeXml((monogram || deriveMonogram(brandName)).slice(0, 3))
  const isPureSymbol = opticalMode === 'pure-symbol' || bg === 'transparent' || bg === 'none'
  const holeFill = customHoleFill || (isPureSymbol ? '#FFFFFF' : bg)
  const holeOpacity = isPureSymbol ? '0.92' : '0.82'

  let motif = ''
  switch (geometry) {
    case 'prism':
      motif = `
        <polygon points="256,92 408,380 104,380" fill="url(#g-main)" opacity="0.95"/>
        <polygon points="256,92 408,380 256,314" fill="${escapeXml(accent)}" opacity="0.52"/>
        <polygon points="256,162 336,346 176,346" fill="${escapeXml(holeFill)}" opacity="${holeOpacity}"/>
        <circle cx="256" cy="286" r="30" fill="${escapeXml(primary)}"/>`
      break
    case 'layers':
      motif = `
        <rect x="108" y="176" width="224" height="224" rx="46" fill="${escapeXml(accent)}" opacity="${isPureSymbol ? '0.38' : '0.48'}"/>
        <rect x="144" y="140" width="224" height="224" rx="46" fill="url(#g-main)" opacity="0.94"/>
        <rect x="180" y="104" width="224" height="224" rx="46" fill="none" stroke="${escapeXml(fg)}" stroke-width="22" opacity="0.96"/>
        <circle cx="292" cy="216" r="36" fill="${escapeXml(fg)}" opacity="0.96"/>`
      break
    case 'grid':
      motif = `
        <rect x="108" y="108" width="296" height="296" rx="50" fill="none" stroke="${escapeXml(accent)}" stroke-width="18" opacity="0.55"/>
        <line x1="206" y1="108" x2="206" y2="404" stroke="${escapeXml(accent)}" stroke-width="14" opacity="0.46"/>
        <line x1="108" y1="306" x2="404" y2="306" stroke="${escapeXml(accent)}" stroke-width="14" opacity="0.46"/>
        <rect x="206" y="108" width="198" height="198" rx="38" fill="url(#g-main)"/>
        <circle cx="305" cy="207" r="38" fill="${escapeXml(holeFill)}"/>`
      break
    case 'orbit':
      motif = `
        <ellipse cx="256" cy="256" rx="166" ry="88" transform="rotate(-32 256 256)" fill="none" stroke="url(#g-main)" stroke-width="24"/>
        <ellipse cx="256" cy="256" rx="166" ry="88" transform="rotate(32 256 256)" fill="none" stroke="${escapeXml(accent)}" stroke-width="18" opacity="0.72"/>
        <circle cx="256" cy="256" r="56" fill="url(#g-main)"/>
        <circle cx="364" cy="192" r="20" fill="${escapeXml(fg)}"/>`
      break
    case 'bauhaus':
      motif = `
        <path d="M116 116 H256 A140 140 0 0 1 256 396 H116 Z" fill="url(#g-main)"/>
        <circle cx="330" cy="190" r="70" fill="${escapeXml(accent)}" opacity="0.94"/>
        <rect x="272" y="280" width="120" height="116" rx="26" fill="${escapeXml(fg)}" opacity="0.94"/>`
      break
    case 'aperture':
    default:
      motif = `
        <circle cx="256" cy="256" r="150" fill="none" stroke="url(#g-main)" stroke-width="30"/>
        <circle cx="256" cy="256" r="96" fill="${escapeXml(accent)}" opacity="0.22"/>
        <rect x="192" y="192" width="128" height="128" rx="35" transform="rotate(18 256 256)" fill="url(#g-main)"/>
        <circle cx="256" cy="256" r="35" fill="${escapeXml(holeFill)}"/>
        <circle cx="334" cy="176" r="18" fill="${escapeXml(fg)}" opacity="0.95"/>`
      break
  }

  const monogramLayer = showMonogram && !compactFavicon && !isPureSymbol && badgeText
    ? `<text x="256" y="464" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif" font-size="44" font-weight="700" letter-spacing="4" fill="${escapeXml(fg)}" opacity="0.9">${badgeText}</text>`
    : ''

  const useZeroMargin = compactFavicon || opticalMode === 'emblem' || isPureSymbol
  const pad = useZeroMargin ? 0 : 8
  const cardSpan = 512 - pad * 2
  const motifScale = isPureSymbol
    ? 1.52
    : compactFavicon
      ? 1.34
      : opticalMode === 'emblem'
        ? (showMonogram ? 1.14 : 1.32)
        : (showMonogram ? 1.08 : 1.24)
  const motifShiftY = showMonogram && !compactFavicon && !isPureSymbol ? -14 : 0
  const cardRadius = useZeroMargin ? 116 : safeRadius
  const cardRect = isPureSymbol
    ? ''
    : `<rect x="${pad}" y="${pad}" width="${cardSpan}" height="${cardSpan}" rx="${compactFavicon ? 118 : cardRadius}" fill="${escapeXml(bg)}"/>`
  const rimRect = !isPureSymbol && borderStroke
    ? `<rect x="${pad + 6}" y="${pad + 6}" width="${cardSpan - 12}" height="${cardSpan - 12}" rx="${Math.max(12, cardRadius - 6)}" fill="none" stroke="${escapeXml(borderStroke)}" stroke-width="12"/>`
    : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="${safeTitle}">
  <title>${safeTitle}</title>
  <defs>
    <linearGradient id="g-main" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(primary)}"/>
      <stop offset="100%" stop-color="${escapeXml(accent)}"/>
    </linearGradient>
  </defs>
  ${cardRect}
  ${rimRect}
  <g transform="translate(256 ${256 + motifShiftY}) scale(${motifScale}) translate(-256 -256)">
    ${motif}
  </g>
  ${monogramLayer}
</svg>`.replace(/[ \t]+$/gm, '')
}

export function resolveBadgeColorTokens({
  palette = LOGO_PALETTES[0],
  badgeStyle = 'solid-dark',
  theme = 'light',
  accentColor = '',
} = {}) {
  const pal = palette || LOGO_PALETTES[0]
  const effectivePrimary = /^#[0-9a-fA-F]{6}$/.test(String(accentColor || '')) ? accentColor : pal.primary
  if (badgeStyle === 'solid-accent') {
    return {
      bg: effectivePrimary,
      primary: '#FFFFFF',
      accent: 'rgba(255, 255, 255, 0.78)',
      fg: '#FFFFFF',
      holeFill: effectivePrimary,
      borderStroke: 'rgba(255, 255, 255, 0.16)',
      opticalMode: 'emblem',
    }
  }
  if (badgeStyle === 'pure-symbol') {
    const isLight = theme === 'light'
    return {
      bg: 'transparent',
      primary: effectivePrimary,
      accent: isLight ? effectivePrimary : pal.accent,
      fg: isLight ? (pal.lightFg || '#1E293B') : pal.fg,
      holeFill: isLight ? '#FFFFFF' : '#141416',
      borderStroke: '',
      opticalMode: 'pure-symbol',
    }
  }
  if (badgeStyle === 'adaptive-soft' && theme === 'light') {
    return {
      bg: pal.lightBg || '#EEF3FF',
      primary: effectivePrimary,
      accent: pal.accent,
      fg: pal.lightFg || '#1E293B',
      holeFill: pal.lightBg || '#EEF3FF',
      borderStroke: 'rgba(15, 23, 42, 0.16)',
      opticalMode: 'emblem',
    }
  }
  // Default 'solid-dark': WYSIWYG high-contrast studio badge on both light & dark chrome!
  return {
    bg: pal.bg || '#1D2230',
    primary: pal.primary,
    accent: pal.accent,
    fg: pal.fg || '#FAFAFA',
    holeFill: pal.bg || '#1D2230',
    borderStroke: theme === 'light' ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.12)',
    opticalMode: 'emblem',
  }
}

/**
 * Dedicated 64x64 optical micro-icon renderer for 16x16 / 32x32 browser tab favicons.
 * Zero outer margin (100% full-bleed across the 16x16 tab box) + 2.2x thickened Retina-snapped strokes
 * so tab icons match native Chrome / Edge / WhatsApp / Figma tab weight with zero sub-pixel blur.
 */
export function renderBrandFaviconSvg({
  brandName = 'Image Studio',
  geometry = 'aperture',
  paletteId = '',
  followAccent,
  accentColor = '',
  badgeStyle = 'solid-dark',
  theme = 'light',
} = {}) {
  const safeTitle = escapeXml(brandName || 'Image Studio')
  const pal = resolveLogoPalette({ paletteId, accentColor, followAccent })
  const tokens = resolveBadgeColorTokens({
    palette: pal,
    badgeStyle,
    theme,
  })
  const isPure = tokens.opticalMode === 'pure-symbol'
  const gradStop1 = tokens.primary
  const gradStop2 = badgeStyle === 'solid-accent' ? '#E2E8F0' : pal.accent
  const hole = tokens.holeFill

  let microMotif = ''
  switch (geometry) {
    case 'layers':
      microMotif = `
        <rect x="7" y="19" width="35" height="35" rx="8" fill="${escapeXml(gradStop2)}" opacity="${isPure ? '0.45' : '0.58'}"/>
        <rect x="14.5" y="11.5" width="35" height="35" rx="8" fill="url(#fav-g)"/>
        <rect x="22" y="5.5" width="35" height="35" rx="8" fill="none" stroke="${escapeXml(tokens.fg)}" stroke-width="5.2"/>
        <circle cx="39.5" cy="23" r="6.2" fill="${escapeXml(tokens.fg)}"/>`
      break
    case 'prism':
      microMotif = `
        <polygon points="32,7 57,54 7,54" fill="url(#fav-g)"/>
        <polygon points="32,7 57,54 32,42" fill="${escapeXml(tokens.fg)}" opacity="0.36"/>
        <polygon points="32,20 44,48 20,48" fill="${escapeXml(hole)}" opacity="0.86"/>
        <circle cx="32" cy="39" r="5.8" fill="${escapeXml(badgeStyle === 'solid-accent' ? '#FFFFFF' : pal.primary)}"/>`
      break
    case 'grid':
      microMotif = `
        <rect x="8.5" y="8.5" width="47" height="47" rx="10" fill="none" stroke="${escapeXml(gradStop2)}" stroke-width="4.8" opacity="0.76"/>
        <rect x="24" y="8.5" width="31.5" height="31.5" rx="8.5" fill="url(#fav-g)"/>
        <circle cx="39.8" cy="24.2" r="6.8" fill="${escapeXml(hole)}"/>`
      break
    case 'orbit':
      microMotif = `
        <ellipse cx="32" cy="32" rx="25" ry="13.2" transform="rotate(-32 32 32)" fill="none" stroke="url(#fav-g)" stroke-width="5.4"/>
        <ellipse cx="32" cy="32" rx="25" ry="13.2" transform="rotate(32 32 32)" fill="none" stroke="${escapeXml(gradStop2)}" stroke-width="4.2" opacity="0.82"/>
        <circle cx="32" cy="32" r="9.6" fill="url(#fav-g)"/>
        <circle cx="48" cy="20" r="4" fill="${escapeXml(tokens.fg)}"/>`
      break
    case 'bauhaus':
      microMotif = `
        <path d="M9 9 H32 A23 23 0 0 1 32 55 H9 Z" fill="url(#fav-g)"/>
        <circle cx="44" cy="20.5" r="11.5" fill="${escapeXml(gradStop2)}"/>
        <rect x="35" y="36" width="20" height="19" rx="5" fill="${escapeXml(tokens.fg)}"/>`
      break
    case 'aperture':
    default:
      microMotif = `
        <circle cx="32" cy="32" r="22.5" fill="none" stroke="url(#fav-g)" stroke-width="6.2"/>
        <rect x="19.5" y="19.5" width="25" height="25" rx="7" transform="rotate(16 32 32)" fill="url(#fav-g)"/>
        <circle cx="32" cy="32" r="6.6" fill="${escapeXml(hole)}"/>
        <circle cx="45.5" cy="17.5" r="3.6" fill="${escapeXml(tokens.fg)}"/>`
      break
  }

  const pureScale = isPure ? ' transform="translate(32 32) scale(1.16) translate(-32 -32)"' : ''
  const bgRect = isPure
    ? ''
    : `<rect x="0" y="0" width="64" height="64" rx="14.5" fill="${escapeXml(tokens.bg)}"/>`

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="${safeTitle}">
  <defs>
    <linearGradient id="fav-g" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(gradStop1)}"/>
      <stop offset="100%" stop-color="${escapeXml(gradStop2)}"/>
    </linearGradient>
  </defs>
  ${bgRect}
  <g${pureScale}>${microMotif}
  </g>
</svg>`
}

export function resolveBrandFaviconSvgString(brandLogo = null, theme = 'dark') {
  if (brandLogo?.customSvgRaw && brandLogo.customSvgRaw.includes('<svg')) {
    return brandLogo.customSvgRaw
  }
  return renderBrandFaviconSvg({
    brandName: brandLogo?.brandName || 'Image Studio',
    geometry: brandLogo?.geometry || 'aperture',
    paletteId: brandLogo?.paletteId,
    followAccent: brandLogo?.followAccent,
    accentColor: brandLogo?.accentColor,
    badgeStyle: brandLogo?.badgeStyle || 'solid-dark',
    theme,
  })
}

/**
 * Runtime optical asset resolver: upgrades both newly saved and previously saved `brandLogo` configs
 * immediately without requiring manual re-save, ensuring 1:1 WYSIWYG parity across Topbar, Auth, Home, and Tab Favicon.
 */
export function resolveEffectiveBrandAssets(brandLogo = null, theme = 'light') {
  const brandName = String(brandLogo?.brandName || 'Image Studio').trim() || 'Image Studio'
  const badgeStyle = brandLogo?.badgeStyle || 'solid-dark'

  if (brandLogo?.customUploadedUrl) {
    const lightLogoUrl = brandLogo.customLightUploadedUrl || brandLogo.customUploadedUrl
    const darkLogoUrl = brandLogo.customUploadedUrl
    const activeLogoUrl = theme === 'light' ? lightLogoUrl : darkLogoUrl
    return {
      brandName,
      badgeStyle,
      logoUrl: activeLogoUrl,
      lightLogoUrl,
      darkLogoUrl,
      faviconUrl: activeLogoUrl,
      faviconLightUrl: lightLogoUrl,
      faviconDarkUrl: darkLogoUrl,
    }
  }

  const pal = resolveLogoPalette(brandLogo)
  const geometry = brandLogo?.geometry || 'aperture'
  const showMonogram = Boolean(brandLogo?.showMonogram)

  const buildEmblemUrl = (targetTheme) => {
    const tokens = resolveBadgeColorTokens({
      palette: pal,
      badgeStyle,
      theme: targetTheme,
    })
    const svg = renderBrandLogoSvg({
      brandName,
      geometry,
      bg: tokens.bg,
      primary: tokens.primary,
      accent: tokens.accent,
      fg: tokens.fg,
      holeFill: tokens.holeFill,
      borderStroke: tokens.borderStroke,
      showMonogram,
      opticalMode: tokens.opticalMode,
    })
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
  }

  const buildFavUrl = (targetTheme) => {
    const svg = resolveBrandFaviconSvgString(brandLogo, targetTheme)
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
  }

  const lightLogoUrl = buildEmblemUrl('light')
  const darkLogoUrl = buildEmblemUrl('dark')
  const faviconLightUrl = buildFavUrl('light')
  const faviconDarkUrl = buildFavUrl('dark')

  return {
    brandName,
    badgeStyle,
    logoUrl: theme === 'light' ? lightLogoUrl : darkLogoUrl,
    lightLogoUrl,
    darkLogoUrl,
    faviconUrl: theme === 'light' ? faviconLightUrl : faviconDarkUrl,
    faviconLightUrl,
    faviconDarkUrl,
  }
}

/**
 * Computes tight square crop bounds `[cropX, cropY, cropSize]` around non-transparent pixels
 * in an uploaded RGBA bitmap so logos with wide transparent margins auto-fill 92%+ of the icon box.
 */
export function computeAlphaTrimBounds(rgba, width, height, { alphaThreshold = 12, paddingRatio = 0.04 } = {}) {
  if (!rgba || width <= 0 || height <= 0) {
    return { trimmed: false, x: 0, y: 0, size: Math.max(1, width || 1) }
  }
  // Check if at least one corner has transparency; do not crop solid opaque square app icons.
  const cornerCoords = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ]
  const hasTransparentCorner = cornerCoords.some(([cx, cy]) => rgba[(cy * width + cx) * 4 + 3] <= alphaThreshold)
  if (!hasTransparentCorner) {
    return { trimmed: false, x: 0, y: 0, width, height }
  }

  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = rgba[(y * width + x) * 4 + 3]
      if (a > alphaThreshold) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { trimmed: false, x: 0, y: 0, width, height }
  }

  const contentW = maxX - minX + 1
  const contentH = maxY - minY + 1
  const maxDim = Math.max(contentW, contentH)
  // Only trim when there is meaningful excess margin (> 10% empty border)
  if (contentW >= width * 0.9 && contentH >= height * 0.9) {
    return { trimmed: false, x: 0, y: 0, width, height }
  }

  const pad = Math.round(maxDim * Math.max(0, Math.min(0.2, paddingRatio)))
  const side = maxDim + pad * 2
  const centerX = (minX + maxX + 1) / 2
  const centerY = (minY + maxY + 1) / 2
  return {
    trimmed: true,
    x: Math.round(centerX - side / 2),
    y: Math.round(centerY - side / 2),
    width: side,
    height: side,
    contentBounds: { minX, minY, maxX, maxY },
  }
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
