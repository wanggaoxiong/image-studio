// Hybrid Layered Studio: LLM/Deterministic Layout Director + Clean-Plate Prompt Compiler + Vector SVG Overlay Renderer.
// Solves AI image model typography corruption and non-editable text layers across all providers (Sunburst, 2.6, MAI, FLUX).

function escapeXml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/**
 * Deterministically extracts copywriting lines from a creative prompt ($0, <2ms)
 * and builds a balanced negative-space base prompt + editable vector text layer spec.
 */
export function compileLayeredSceneSpec({
  prompt = '',
  size = '1024x1024',
  industryScene = 'general',
  brandName = 'Image Studio',
  placement = 'left', // 'left' | 'top' | 'right'
} = {}) {
  const raw = String(prompt || '').trim()
  // Extract quoted copywriting if user wrote e.g. 标题“AI 视觉实战” or «...» or 「...」
  const quoted = [...raw.matchAll(/[“"「『《]([^”"」』》]{2,28})[”"」』》]/g)].map((m) => m[1].trim())
  const headline = quoted[0] || (industryScene === 'education' ? '系统进阶 · 实战课程' : industryScene === 'ecommerce' ? '年度质感新品首发' : '灵感视觉 · 品质呈现')
  const subheading = quoted[1] || '双击画布文字即可零成本无损改字、调色与拖拽排版'
  const bullets = quoted.slice(2, 5)
  const finalBullets = bullets.length
    ? bullets
    : ['高清留白底图 · 零乱码文字', '独立矢量图层 · 毫秒级改字', '支持导出 PNG 与分层 SVG']

  const spaceInstruction = placement === 'top'
    ? '画面上方约 30% 区域保持干净柔和的低对比度留白背景（Negative Space），主体稳重置于中下方'
    : placement === 'right'
      ? '画面左侧三分之二呈现核心主体，右侧约 35% 保持干净通透的浅景深纯色/柔光留白区'
      : '画面右侧三分之二完整呈现核心主体与环境光影，左侧约 36% 保持干净柔和的低杂讯留白区以供后期排版'

  // Strip quoted text instructions from the visual prompt so image model never attempts to draw text!
  const cleanedSubject = raw
    .replace(/(?:标题|文案|写着|印着|文字为)[:：]?\s*[“"「『《][^”"」』》]+[”"」』》]/g, '')
    .trim() || '现代极简商业摄影画面，自然柔和主光，主体材质真实细腻'

  const cleanBackgroundPrompt = [
    cleanedSubject,
    `构图要求：${spaceInstruction}。`,
    '硬性禁令：画面中严禁生成任何文字、汉字、英文字母、数字、标语、海报字、水印、Logo 或图标线框；所有牌匾、墙面或背景区域保持纯净自然材质纹理。',
  ].join('\n')

  const baseX = placement === 'right' ? 0.62 : placement === 'top' ? 0.08 : 0.07
  const baseY = placement === 'top' ? 0.09 : 0.16

  const layers = [
    {
      id: `lyr_badge_${Date.now().toString(36)}_1`,
      type: 'badge',
      text: brandName || 'STUDIO',
      x: baseX,
      y: baseY,
      fontSize: 20,
      fontWeight: 700,
      color: '#FFF8F2',
      bgColor: '#B35D2F',
      visible: true,
    },
    {
      id: `lyr_head_${Date.now().toString(36)}_2`,
      type: 'heading',
      text: headline,
      x: baseX,
      y: baseY + 0.08,
      fontSize: 54,
      fontWeight: 800,
      color: '#18181B',
      bgColor: '',
      visible: true,
    },
    {
      id: `lyr_sub_${Date.now().toString(36)}_3`,
      type: 'subheading',
      text: subheading,
      x: baseX,
      y: baseY + 0.18,
      fontSize: 24,
      fontWeight: 500,
      color: '#3F3F46',
      bgColor: '',
      visible: true,
    },
    ...finalBullets.map((item, idx) => ({
      id: `lyr_bul_${Date.now().toString(36)}_${idx + 4}`,
      type: 'bullet',
      text: `✦ ${item}`,
      x: baseX,
      y: baseY + 0.29 + idx * 0.075,
      fontSize: 22,
      fontWeight: 600,
      color: '#27272A',
      bgColor: 'rgba(255,252,247,0.82)',
      visible: true,
    })),
  ]

  return {
    cleanBackgroundPrompt,
    placement,
    size,
    layers,
  }
}

export function buildCleanPlateErasePrompt(customHint = '') {
  return [
    '请仅将涂抹或框选区域内的全部文字、符号、图标与印刷笔画彻底无痕擦除，并根据周围墙面、书脊、器皿或背景的自然材质、木纹、纸张肌理与光影渐变进行无缝修补还原（Clean Plate Inpaint）。',
    '硬性要求：擦除区域禁止重新生成任何新文字或涂鸦；选区以外的主体人物、五官、手部、物品轮廓与整体色调必须保持像素级稳定不变。',
    customHint ? `补充细节：${customHint.trim()}` : '',
  ].filter(Boolean).join('\n')
}

export const LAYER_FONT_PRESETS = Object.freeze([
  { id: 'sans', label: '现代黑体', family: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', sans-serif" },
  { id: 'serif', label: '人文宋体', family: "'Songti SC', 'STSong', 'Noto Serif SC', Georgia, serif" },
  { id: 'round', label: '亲和圆体', family: "'Yuanti SC', 'YouYuan', 'Hiragino Maru Gothic ProN', 'PingFang SC', sans-serif" },
  { id: 'display', label: '几何英文/数字', family: "'SF Pro Display', 'Avenir Next', 'Helvetica Neue', 'PingFang SC', sans-serif" },
])

export function resolveLayerFontFamily(fontId = 'sans') {
  return LAYER_FONT_PRESETS.find((f) => f.id === fontId)?.family || LAYER_FONT_PRESETS[0].family
}

export function renderLayersToSvg(layers = [], width = 1024, height = 1024, baseImageHref = '') {
  const w = Math.max(64, Math.round(Number(width) || 1024))
  const h = Math.max(64, Math.round(Number(height) || 1024))
  const scale = Math.min(w, h) / 1024

  const nodes = (Array.isArray(layers) ? layers : [])
    .filter((layer) => layer && layer.visible !== false && String(layer.text || '').trim())
    .map((layer) => {
      const px = Math.round(Math.max(0, Math.min(0.96, Number(layer.x) || 0.08)) * w)
      const py = Math.round(Math.max(0.02, Math.min(0.96, Number(layer.y) || 0.2)) * h)
      const fontSize = Math.max(12, Math.round((Number(layer.fontSize) || 36) * scale))
      const weight = Number(layer.fontWeight) || 700
      const color = escapeXml(layer.color || '#FFFFFF')
      const strokeAttr = layer.strokeColor
        ? ` stroke="${escapeXml(layer.strokeColor)}" stroke-width="${Math.max(2, Math.round(fontSize * 0.12))}" paint-order="stroke fill" stroke-linejoin="round"`
        : ''
      const shadowFilter = layer.shadow !== false ? ' filter="url(#lyr-shadow)"' : ''
      const fontFamily = escapeXml(resolveLayerFontFamily(layer.fontId))
      const lines = String(layer.text || '').split('\n')

      if (layer.type === 'badge' || layer.bgColor) {
        const longest = Math.max(...lines.map((l) => l.length), 2)
        const boxW = Math.round(longest * fontSize * 0.94 + fontSize * 1.45)
        const boxH = Math.round(lines.length * fontSize * 1.35 + fontSize * 0.65)
        const rx = layer.type === 'badge' ? Math.round(boxH / 2) : Math.round(12 * scale)
        return `<g transform="translate(${px}, ${py})"${shadowFilter}>
          <rect x="0" y="0" width="${boxW}" height="${boxH}" rx="${rx}" fill="${escapeXml(layer.bgColor || 'rgba(20,22,27,0.78)')}"/>
          <text x="${Math.round(fontSize * 0.72)}" y="${Math.round(fontSize * 1.18)}" fill="${color}" font-family="${fontFamily}" font-size="${fontSize}" font-weight="${weight}">${escapeXml(lines[0])}</text>
        </g>`
      }

      const tspans = lines
        .map((line, idx) => `<tspan x="${px}" dy="${idx === 0 ? fontSize : Math.round(fontSize * 1.28)}">${escapeXml(line)}</tspan>`)
        .join('')

      return `<text x="${px}" y="${py}" fill="${color}" font-family="${fontFamily}" font-size="${fontSize}" font-weight="${weight}"${strokeAttr}${shadowFilter}>${tspans}</text>`
    })
    .join('\n  ')

  const bgLayer = baseImageHref
    ? `<image href="${escapeXml(baseImageHref)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"/>`
    : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
  <defs>
    <filter id="lyr-shadow" x="-15%" y="-15%" width="130%" height="130%">
      <feDropShadow dx="0" dy="${Math.max(1, Math.round(2 * scale))}" stdDeviation="${Math.max(2, Math.round(4 * scale))}" flood-color="#000000" flood-opacity="0.38"/>
    </filter>
  </defs>
  ${bgLayer}
  ${nodes}
</svg>`
}
