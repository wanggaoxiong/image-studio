// Hybrid Dual-Mode Typography Studio:
// Mode A: Designer Vector Typography Overlay ($0, 100% crisp & editable, multiline, align, tracking, leading, vertical CJK, rotation, opacity, $0 negative-space auto-layout & WCAG contrast)
// Mode B: AI In-Scene Material Text Rendering (curved bottle silkscreen, gold foil emboss, neon tube, embroidery, wood/stone engraving, 3D acrylic + local mask imprint/erase)

function escapeXml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export const IN_SCENE_TEXT_MATERIALS = Object.freeze([
  {
    id: 'silkscreen',
    label: '丝印磨砂',
    shortDesc: '瓶身/管体丝印，贴合曲面透视与漫反射',
    promptRule: '采用高端丝网印刷工艺直接印制在物体主表面，文字边缘微磨砂油墨质感，严格贴合器皿/包装的三维曲面弧度、镜头景深与自然受光漫反射，绝不平浮。',
  },
  {
    id: 'gold_foil',
    label: '烫金压凹',
    shortDesc: '礼盒/书封/皮具金属烫金与压痕高光',
    promptRule: '采用奢品烫金压凹（Gold Foil Stamping & Debossing）工艺印在表面材质上，呈现真实暖金金属镜面微高光与纸张/皮革边缘微下陷阴影。',
  },
  {
    id: 'neon',
    label: '霓虹发光',
    shortDesc: '橱窗/吧台玻璃灯管与环境光晕',
    promptRule: '由真实弯曲玻璃霓虹灯管构成的发光字，具有物理灯管支架细节，并向周围墙面与空气投射柔和真实的环境辉光反射。',
  },
  {
    id: 'embroidery',
    label: '织物刺绣',
    shortDesc: '服饰/帆布/亚麻立体丝线针脚',
    promptRule: '采用精细立体棉麻丝线刺绣工艺缝制在织物表面，可见细腻真实的丝线纹理走向、布料微褶皱跟随与针脚微投影。',
  },
  {
    id: 'engraved',
    label: '木石雕刻',
    shortDesc: '原木/洞石/金属内凹蚀刻投影',
    promptRule: '直接内凹雕刻/激光蚀刻于木质、石材或拉丝金属表面内部，凹槽内侧带有真实材质肌理与侧向自然光投射的内阴影。',
  },
  {
    id: 'acrylic_3d',
    label: '立体亚克力',
    shortDesc: '展台/门头半透明磨砂立体字块',
    promptRule: '采用实体厚度磨砂半透明亚克力/金属立体字块，稳固立于台面或墙面，具备真实物理厚度、边缘折射高光与柔和接触阴影。',
  },
])

export const IN_SCENE_FONT_STYLES = Object.freeze([
  {
    id: 'sans_minimal',
    label: '极简无衬线',
    promptRule: '现代极简几何无衬线字体（Clean Geometric Sans-Serif），笔画粗细均匀克制、字怀通透、微宽字距（Tracking），呈现高端专柜护肤与器皿包装排版质感。',
  },
  {
    id: 'serif_luxury',
    label: '高定衬线',
    promptRule: '经典奢品高定衬线字体（Luxury Editorial Didone/Serif），主副笔画粗细对比优雅、衬角锐利精致，呈现高定香氛与典藏画册级字形。',
  },
  {
    id: 'script_hand',
    label: '手写签名',
    promptRule: '自然松弛的现代手写签名艺术体（Artisanal Handwritten Script），笔触连贯灵动且字母/笔画结构清晰易认。',
  },
  {
    id: 'bold_display',
    label: '摩登粗黑',
    promptRule: '现代醒目重黑标题字（Bold Modern Display），字面饱满有力、轮廓干净利落，具备强烈主视觉识别度。',
  },
  {
    id: 'oriental_serif',
    label: '东方人文宋楷',
    promptRule: '温润雅致的东方人文宋楷书韵（Refined Oriental Serif/Calligraphy），起收笔内敛端庄、气韵典雅，严禁潦草失真。',
  },
])

export const IN_SCENE_INK_COLORS = Object.freeze([
  {
    id: 'auto_contrast',
    label: '自适应反差',
    promptRule: '根据承印载体底色明暗自动选用高辨识度同色系深炭、暖瓷白或微金属油墨，自然融入载体漫反射光影且清晰可读。',
  },
  {
    id: 'matte_charcoal',
    label: '哑光炭黑',
    promptRule: '采用深邃柔和的哑光炭黑（Matte Charcoal #222220）油墨，不刺眼不死黑，保留细腻油墨微颗粒。',
  },
  {
    id: 'warm_porcelain',
    label: '暖瓷白',
    promptRule: '采用柔和温润的暖瓷白（Warm Porcelain #F7F4EE）油墨，受光侧亮润、背光侧自然过渡。',
  },
  {
    id: 'champagne_gold',
    label: '香槟金',
    promptRule: '采用细腻内敛的香槟暖金（Champagne Metallic Gold）微金属光泽，随物体曲率产生真实柔和的高光反射。',
  },
  {
    id: 'vintage_bronze',
    label: '复古暗铜',
    promptRule: '采用沉稳质感的复古暗古铜（Aged Bronze）金属油墨色泽，与原木、洞石、陶土或深色器皿高度契合。',
  },
])

/**
 * Deterministically separates natural-language command phrasing from literal imprint text ($0, <1ms).
 * Example:
 * - "陶罐是印biubiubox" -> { targetText: "biubiubox", carrierHint: "陶罐", wasParsedCommand: true }
 * - "在磨砂瓶身印上“SLOW LIVING”" -> { targetText: "SLOW LIVING", carrierHint: "磨砂瓶身", wasParsedCommand: true }
 * - "SLOW LIVING" -> { targetText: "SLOW LIVING", carrierHint: "", wasParsedCommand: false }
 */
export function parseSmartImprintInput(rawInput = '') {
  const raw = String(rawInput || '').trim()
  if (!raw) {
    return { raw: '', targetText: '', carrierHint: '', wasParsedCommand: false }
  }

  // 1. Explicit quoted literal takes highest priority: 在陶罐上印“biubiubox”
  const quoteMatch = /[“"「『《]([^”"」』》]{1,40})[”"」』》]/.exec(raw)
  if (quoteMatch && quoteMatch[1].trim()) {
    const extracted = quoteMatch[1].trim()
    const remainder = (raw.slice(0, quoteMatch.index) + ' ' + raw.slice(quoteMatch.index + quoteMatch[0].length))
      .replace(/^(?:请|帮我)?(?:在|把|将)?/, '')
      .replace(/(?:上面|表面|正中|正面|中间|底部|顶部|位置|区域)?(?:是印|上印|里印|印上|印制|印着|印个|刻上|刻着|绣上|写上|写着|改成|换成|替换为|改为|印)?\s*[:：]?/g, '')
      .trim()
    return {
      raw,
      targetText: extracted,
      carrierHint: remainder.slice(0, 24),
      wasParsedCommand: extracted !== raw,
    }
  }

  // 2. Direct verb prefix: "印上 biubiubox", "改成 SLOW LIVING", "印制：桂花乌龙"
  const prefixVerb = /^(?:请|帮我)?(?:是印|印制|印上|印着|印个|刻上|刻着|绣上|写上|写着|添加文字|加上文字|改成|换成|替换为|改为)\s*[:：]?\s*(.+)$/.exec(raw)
  if (prefixVerb && prefixVerb[1].trim()) {
    return {
      raw,
      targetText: prefixVerb[1].trim().replace(/[。！!]+$/, ''),
      carrierHint: '',
      wasParsedCommand: true,
    }
  }

  // 3. Carrier + command verb + literal text: "陶罐是印biubiubox", "在瓶身上面印上 SLOW LIVING", "把原文字改成 AURORA"
  const carrierVerb = /^(?:请|帮我)?(?:在|把|将)?(.{1,16}?)(?:上面|表面|正中|正面|中间|底部|顶部|上的字|原文字|旧文字|旧字|文字)?(?:是印|上印|里印|印上|印制|印着|印个|刻上|刻着|绣上|写上|写着|改成|换成|替换为|改为)\s*[:：]?\s*(.+)$/.exec(raw)
  if (carrierVerb && carrierVerb[2]?.trim()) {
    const cleanCarrier = carrierVerb[1]
      .replace(/^(?:这个|那个|当前|原图)/, '')
      .trim()
    return {
      raw,
      targetText: carrierVerb[2].trim().replace(/[。！!]+$/, ''),
      carrierHint: cleanCarrier.slice(0, 20),
      wasParsedCommand: true,
    }
  }

  return {
    raw,
    targetText: raw,
    carrierHint: '',
    wasParsedCommand: false,
  }
}

export function evaluateInSceneTextGuardrail(rawText = '') {
  const parsed = parseSmartImprintInput(rawText)
  const clean = parsed.targetText
  if (!clean) {
    return { level: 'empty', cjkCount: 0, totalLength: 0, suggestOverlay: false, message: '', parsed }
  }
  const cjkMatches = clean.match(/[\u3400-\u9FFF\uF900-\uFAFF]/g) || []
  const cjkCount = cjkMatches.length
  const totalLength = [...clean].length
  if (cjkCount > 10 || totalLength > 28) {
    return {
      level: 'warn',
      cjkCount,
      totalLength,
      suggestOverlay: true,
      parsed,
      message: `当前印字含 ${cjkCount} 个汉字（共 ${totalLength} 字），AI 原生入画长句易出现笔画粘连；短词/品牌英文入画最佳，长句促销文案建议用画布「悬浮排版字（0算力·零错字）」。`,
    }
  }
  return { level: 'ok', cjkCount, totalLength, suggestOverlay: false, message: '', parsed }
}

export function buildInSceneTextPrompt({
  basePrompt = '',
  targetText = '',
  useLiteralRaw = false,
  materialId = 'silkscreen',
  fontStyleId = 'sans_minimal',
  inkColorId = 'auto_contrast',
  replaceExisting = true,
  mode = 'generate', // 'generate' | 'imprint'
  placementHint = '',
} = {}) {
  const parsed = useLiteralRaw
    ? { targetText: String(targetText || '').trim(), carrierHint: '' }
    : parseSmartImprintInput(targetText)
  const exactText = parsed.targetText
  if (!exactText) return String(basePrompt || '').trim()

  const mat = IN_SCENE_TEXT_MATERIALS.find((m) => m.id === materialId) || IN_SCENE_TEXT_MATERIALS[0]
  const fontStyle = IN_SCENE_FONT_STYLES.find((f) => f.id === fontStyleId) || IN_SCENE_FONT_STYLES[0]
  const inkColor = IN_SCENE_INK_COLORS.find((c) => c.id === inkColorId) || IN_SCENE_INK_COLORS[0]
  const posClause = [parsed.carrierHint ? `承印载体为${parsed.carrierHint}` : '', String(placementHint || '').trim()]
    .filter(Boolean)
    .join('，')

  if (mode === 'imprint') {
    const cleanStep = replaceExisting !== false
      ? `第一步（无痕净底除旧字）：若选区范围内存在任何原有的旧文字、字母或旧标签印记，必须先将其彻底清除并无缝还原${parsed.carrierHint || '器皿/物体'}原本连续的表面肌理、曲率与自然光影，严禁新旧文字重叠或残留旧字母笔画。`
      : ''
    return [
      cleanStep,
      `${cleanStep ? '第二步（专业曲面印字）：' : ''}在选区目标物体表面居中稳重地融合印制文字："${exactText}"。`,
      `材质与三维透视工艺：${mat.promptRule}`,
      `字形与排版设计：${fontStyle.promptRule}`,
      `油墨与色彩匹配：${inkColor.promptRule}`,
      posClause ? `载体与位置细节：${posClause}。` : '',
      `拼写与纯净红线：必须 100% 逐字符精确拼写引号内的 "${exactText}"（严格区分大小写，严禁把载体说明词印入画面，严禁多字、漏字或变形乱码）；选区以外的主体轮廓、环境与背景像素保持 100% 原样不动。`,
    ].filter(Boolean).join('\n')
  }

  return [
    String(basePrompt || '').trim() || '高端商业静物摄影画面，自然光影质感真实细腻',
    `画面原生材质融合文字要求：在主体核心位置${posClause ? `（${posClause}）` : ''}自然呈现文字 "${exactText}"。`,
    `材质与透视细节：${mat.promptRule}`,
    `字形与排版设计：${fontStyle.promptRule}`,
    `油墨与色彩匹配：${inkColor.promptRule}`,
    `拼写锁定红线：文字内容必须严格精确为 "${exactText}"，笔画清晰锐利；除该指定文字外，背景与周边严禁出现任何多余伪文字、乱码或水印。`,
  ].filter(Boolean).join('\n')
}

/**
 * $0 Deterministic Negative-Space & WCAG Contrast Analyzer (`<2ms`).
 * Accepts RGBA pixel buffer (e.g. from a 48x48 downsampled canvas) and finds the calmest, lowest-clutter region
 * plus optimal WCAG high-contrast text/stroke/badge colors.
 */
export function analyzeNegativeSpaceZones(rgbaPixels, gridW = 48, gridH = 48) {
  const w = Math.max(4, Math.floor(Number(gridW) || 48))
  const h = Math.max(4, Math.floor(Number(gridH) || 48))
  const expectedLen = w * h * 4
  if (!rgbaPixels || rgbaPixels.length < expectedLen) {
    return {
      placement: 'left',
      meanLuminance: 0.25,
      isDarkBg: true,
      palette: {
        headingColor: '#F8FAFC',
        subColor: '#E2E8F0',
        strokeColor: '#0F172A',
        badgeText: '#FFFFFF',
        badgeBg: 'rgba(15, 23, 42, 0.78)',
        bulletBg: 'rgba(15, 23, 42, 0.62)',
      },
    }
  }

  const lumAt = (x, y) => {
    const idx = (y * w + x) * 4
    const r = rgbaPixels[idx] / 255
    const g = rgbaPixels[idx + 1] / 255
    const b = rgbaPixels[idx + 2] / 255
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }

  const zones = [
    { id: 'left', x0: 0.04, x1: 0.42, y0: 0.10, y1: 0.84, bias: 0.0 },
    { id: 'top', x0: 0.08, x1: 0.92, y0: 0.05, y1: 0.36, bias: -0.01 },
    { id: 'right', x0: 0.58, x1: 0.96, y0: 0.10, y1: 0.84, bias: 0.005 },
    { id: 'bottom', x0: 0.08, x1: 0.92, y0: 0.64, y1: 0.95, bias: 0.015 },
  ]

  let best = null
  for (const z of zones) {
    const sx0 = Math.max(0, Math.floor(z.x0 * w))
    const sx1 = Math.min(w - 1, Math.ceil(z.x1 * w))
    const sy0 = Math.max(0, Math.floor(z.y0 * h))
    const sy1 = Math.min(h - 1, Math.ceil(z.y1 * h))
    let sumLum = 0
    let sumEdge = 0
    let count = 0
    for (let y = sy0; y <= sy1; y++) {
      for (let x = sx0; x <= sx1; x++) {
        const l = lumAt(x, y)
        const lx = x + 1 < w ? Math.abs(l - lumAt(x + 1, y)) : 0
        const ly = y + 1 < h ? Math.abs(l - lumAt(x, y + 1)) : 0
        sumLum += l
        sumEdge += (lx + ly)
        count++
      }
    }
    const meanLum = count > 0 ? sumLum / count : 0.5
    const edgeScore = (count > 0 ? sumEdge / count : 0.5) + z.bias
    if (!best || edgeScore < best.edgeScore) {
      best = { placement: z.id, meanLuminance: Number(meanLum.toFixed(3)), edgeScore }
    }
  }

  const isDarkBg = best.meanLuminance < 0.52
  const palette = isDarkBg
    ? {
        headingColor: '#F8FAFC',
        subColor: '#E2E8F0',
        strokeColor: '#0F172A',
        badgeText: '#F8FAFC',
        badgeBg: 'rgba(15, 23, 42, 0.76)',
        bulletBg: 'rgba(15, 23, 42, 0.60)',
      }
    : {
        headingColor: '#18181B',
        subColor: '#3F3F46',
        strokeColor: '#FFFFFF',
        badgeText: '#FFF8F2',
        badgeBg: '#18181B',
        bulletBg: 'rgba(255, 252, 247, 0.84)',
      }

  return {
    placement: best.placement,
    meanLuminance: best.meanLuminance,
    isDarkBg,
    palette,
  }
}

function extractSmartCopyFromPrompt(raw = '', industryScene = 'general') {
  const quoted = [...raw.matchAll(/[“"「『《]([^”"」』》]{2,28})[”"」』》]/g)].map((m) => m[1].trim())
  if (quoted.length > 0) {
    return {
      headline: quoted[0],
      subheading: quoted[1] || '东方美学 · 质感视觉甄选',
      bullets: quoted.slice(2, 5),
    }
  }
  // Extract crisp semantic clauses from natural unquoted prompt when available
  const clauses = raw
    .replace(/(?:85mm|50mm|4k|8k|浅景深|自然光|商业摄影|静物摄影|写实|高清)/gi, '')
    .split(/[，,。；;！!？?\n·|]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3 && s.length <= 18)

  const defaultHeadline = industryScene === 'education'
    ? '系统进阶 · 实战课程'
    : industryScene === 'ecommerce'
      ? '年度质感新品首发'
      : '灵感视觉 · 品质呈现'

  return {
    headline: clauses[0] ? clauses[0].slice(0, 12) : defaultHeadline,
    subheading: clauses[1] ? clauses[1].slice(0, 22) : '双击文字即可自由换行、调字距与旋转排版',
    bullets: clauses.slice(2, 4),
  }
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
  placement = 'left', // 'left' | 'top' | 'right' | 'bottom'
  contrastPalette = null,
} = {}) {
  const raw = String(prompt || '').trim()
  const extracted = extractSmartCopyFromPrompt(raw, industryScene)
  const headline = extracted.headline
  const subheading = extracted.subheading
  const finalBullets = extracted.bullets.length
    ? extracted.bullets
    : ['自然留白构图 · 零乱码', '独立矢量图层 · 随时改字']

  const spaceInstruction = placement === 'top'
    ? '画面上方约 30% 区域保持干净柔和的低对比度留白背景（Negative Space），主体稳重置于中下方'
    : placement === 'bottom'
      ? '画面中上方完整呈现主体细节，下方约 28% 保持柔和低对比度干净台面/前景留白区'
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

  const pal = contrastPalette || {
    headingColor: '#18181B',
    subColor: '#3F3F46',
    strokeColor: '',
    badgeText: '#FFF8F2',
    badgeBg: '#B35D2F',
    bulletBg: 'rgba(255,252,247,0.82)',
  }

  const isCentered = placement === 'top' || placement === 'bottom'
  const baseX = placement === 'right' ? 0.58 : isCentered ? 0.50 : 0.07
  const baseY = placement === 'top' ? 0.08 : placement === 'bottom' ? 0.66 : 0.15
  const align = isCentered ? 'center' : 'left'
  const stamp = Date.now().toString(36)

  const layers = [
    {
      id: `lyr_badge_${stamp}_1`,
      type: 'badge',
      fontId: 'sans',
      text: brandName || 'STUDIO',
      x: baseX,
      y: baseY,
      fontSize: 20,
      fontWeight: 700,
      textAlign: align,
      letterSpacing: 1.5,
      lineHeight: 1.25,
      writingMode: 'horizontal',
      rotation: 0,
      opacity: 1,
      color: pal.badgeText || '#FFF8F2',
      strokeColor: '',
      bgColor: pal.badgeBg || '#B35D2F',
      shadow: true,
      visible: true,
    },
    {
      id: `lyr_head_${stamp}_2`,
      type: 'heading',
      fontId: 'heavy',
      text: headline,
      x: baseX,
      y: baseY + 0.075,
      fontSize: 52,
      fontWeight: 800,
      textAlign: align,
      letterSpacing: 1,
      lineHeight: 1.22,
      writingMode: 'horizontal',
      rotation: 0,
      opacity: 1,
      color: pal.headingColor || '#18181B',
      strokeColor: pal.strokeColor || '',
      bgColor: '',
      shadow: Boolean(pal.strokeColor),
      visible: true,
    },
    {
      id: `lyr_sub_${stamp}_3`,
      type: 'subheading',
      fontId: 'sans',
      text: subheading,
      x: baseX,
      y: baseY + 0.175,
      fontSize: 24,
      fontWeight: 500,
      textAlign: align,
      letterSpacing: 0.5,
      lineHeight: 1.35,
      writingMode: 'horizontal',
      rotation: 0,
      opacity: 0.94,
      color: pal.subColor || '#3F3F46',
      strokeColor: '',
      bgColor: '',
      shadow: Boolean(pal.strokeColor),
      visible: true,
    },
    ...finalBullets.map((item, idx) => ({
      id: `lyr_bul_${stamp}_${idx + 4}`,
      type: 'bullet',
      fontId: 'sans',
      text: `✦ ${item}`,
      x: baseX,
      y: baseY + 0.255 + idx * 0.068,
      fontSize: 21,
      fontWeight: 600,
      textAlign: align,
      letterSpacing: 0.3,
      lineHeight: 1.3,
      writingMode: 'horizontal',
      rotation: 0,
      opacity: 0.96,
      color: pal.headingColor === '#F8FAFC' ? '#F8FAFC' : '#27272A',
      strokeColor: '',
      bgColor: pal.bulletBg || 'rgba(255,252,247,0.82)',
      shadow: true,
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
  { id: 'heavy', label: '海报重黑', family: "'PingFang SC', 'Hiragino Sans GB', 'Source Han Sans SC', 'Arial Black', sans-serif" },
  { id: 'serif', label: '人文宋体', family: "'Songti SC', 'STSong', 'Noto Serif SC', Georgia, serif" },
  { id: 'editorial', label: '经典衬线', family: "'Didot', 'Bodoni 72', 'Times New Roman', 'Songti SC', serif" },
  { id: 'round', label: '亲和圆体', family: "'Yuanti SC', 'YouYuan', 'Hiragino Maru Gothic ProN', 'PingFang SC', sans-serif" },
  { id: 'display', label: '几何英文/数字', family: "'SF Pro Display', 'Avenir Next', 'Helvetica Neue', 'PingFang SC', sans-serif" },
])

export function resolveLayerFontFamily(fontId = 'sans') {
  return LAYER_FONT_PRESETS.find((f) => f.id === fontId)?.family || LAYER_FONT_PRESETS[0].family
}

/**
 * Direct 1:1 Canvas 2D renderer so exported PNGs match live DOM typography (multiline, align, letterSpacing, lineHeight, vertical writingMode, rotation, opacity) without SVG rasterization drift.
 */
export function drawLayersOnCanvas2d(ctx, layers = [], width = 1024, height = 1024) {
  const w = Math.max(64, Math.round(Number(width) || 1024))
  const h = Math.max(64, Math.round(Number(height) || 1024))
  const scale = Math.min(w, h) / 1024

  for (const layer of Array.isArray(layers) ? layers : []) {
    if (!layer || layer.visible === false || !String(layer.text || '').trim()) continue
    const px = Math.max(0, Math.min(0.98, Number(layer.x) ?? 0.08)) * w
    const py = Math.max(0.01, Math.min(0.98, Number(layer.y) ?? 0.18)) * h
    const fontSize = Math.max(12, Math.round((Number(layer.fontSize) || 36) * scale))
    const weight = Number(layer.fontWeight) || 700
    const align = ['left', 'center', 'right'].includes(layer.textAlign) ? layer.textAlign : 'left'
    const letterSpacing = Number(layer.letterSpacing || 0) * scale
    const lineHeightMult = Math.max(0.9, Math.min(2.5, Number(layer.lineHeight) || 1.28))
    const lineStep = Math.round(fontSize * lineHeightMult)
    const rotationRad = ((Number(layer.rotation) || 0) * Math.PI) / 180
    const opacity = Math.max(0.1, Math.min(1, Number(layer.opacity ?? 1)))
    const isVertical = layer.writingMode === 'vertical'
    const fontFamily = resolveLayerFontFamily(layer.fontId)
    const lines = String(layer.text || '').split('\n')

    ctx.save()
    ctx.globalAlpha = opacity
    ctx.translate(px, py)
    if (rotationRad !== 0) ctx.rotate(rotationRad)
    ctx.font = `${weight} ${fontSize}px ${fontFamily}`
    if ('letterSpacing' in ctx) {
      try { ctx.letterSpacing = `${letterSpacing}px` } catch {}
    }

    if (isVertical) {
      // Vertical CJK column rendering (right-to-left columns, top-to-bottom glyphs)
      const colStep = Math.round(fontSize * lineHeightMult)
      if (layer.shadow !== false) {
        ctx.shadowColor = 'rgba(0,0,0,0.38)'
        ctx.shadowBlur = Math.max(4, Math.round(8 * scale))
        ctx.shadowOffsetY = Math.max(1, Math.round(2 * scale))
      }
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      lines.forEach((colText, colIdx) => {
        const chars = [...colText]
        const colX = -colIdx * colStep + fontSize * 0.5
        chars.forEach((ch, rowIdx) => {
          const charY = rowIdx * Math.round(fontSize + letterSpacing)
          if (layer.strokeColor) {
            ctx.strokeStyle = layer.strokeColor
            ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.11))
            ctx.lineJoin = 'round'
            ctx.strokeText(ch, colX, charY)
          }
          ctx.fillStyle = layer.color || '#FFFFFF'
          ctx.fillText(ch, colX, charY)
        })
      })
      ctx.restore()
      continue
    }

    const measuredWidths = lines.map((line) => {
      const base = ctx.measureText(line).width
      return base + Math.max(0, [...line].length - 1) * Math.max(0, letterSpacing * 0.25)
    })
    const maxLineW = Math.max(...measuredWidths, fontSize)
    const padX = layer.bgColor ? Math.round(fontSize * 0.65) : 0
    const padY = layer.bgColor ? Math.round(fontSize * 0.34) : 0
    const boxW = Math.round(maxLineW + padX * 2)
    const boxH = Math.round(lines.length * lineStep + padY * 2 - (lineStep - fontSize) * 0.35)
    const offsetX = align === 'center' ? -boxW / 2 : align === 'right' ? -boxW : 0

    if (layer.shadow !== false) {
      ctx.shadowColor = 'rgba(0,0,0,0.38)'
      ctx.shadowBlur = Math.max(4, Math.round(8 * scale))
      ctx.shadowOffsetY = Math.max(1, Math.round(2 * scale))
    }

    if (layer.type === 'badge' || layer.bgColor) {
      const rx = layer.type === 'badge' && lines.length === 1 ? Math.round(boxH / 2) : Math.round(12 * scale)
      ctx.fillStyle = layer.bgColor || 'rgba(20,22,27,0.78)'
      ctx.beginPath()
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(offsetX, 0, boxW, boxH, rx)
      } else {
        ctx.rect(offsetX, 0, boxW, boxH)
      }
      ctx.fill()
      ctx.shadowColor = 'transparent'
    }

    ctx.textAlign = align
    ctx.textBaseline = 'alphabetic'
    const textAnchorX = align === 'center' ? 0 : align === 'right' ? -padX : padX

    lines.forEach((line, idx) => {
      const baselineY = padY + fontSize * 0.88 + idx * lineStep
      if (layer.strokeColor && !layer.bgColor) {
        ctx.strokeStyle = layer.strokeColor
        ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.12))
        ctx.lineJoin = 'round'
        ctx.strokeText(line, textAnchorX, baselineY)
      }
      ctx.fillStyle = layer.color || '#FFFFFF'
      ctx.fillText(line, textAnchorX, baselineY)
    })

    ctx.restore()
  }
}

export function renderLayersToSvg(layers = [], width = 1024, height = 1024, baseImageHref = '') {
  const w = Math.max(64, Math.round(Number(width) || 1024))
  const h = Math.max(64, Math.round(Number(height) || 1024))
  const scale = Math.min(w, h) / 1024

  const nodes = (Array.isArray(layers) ? layers : [])
    .filter((layer) => layer && layer.visible !== false && String(layer.text || '').trim())
    .map((layer) => {
      const px = Math.round(Math.max(0, Math.min(0.98, Number(layer.x) ?? 0.08)) * w)
      const py = Math.round(Math.max(0.01, Math.min(0.98, Number(layer.y) ?? 0.2)) * h)
      const fontSize = Math.max(12, Math.round((Number(layer.fontSize) || 36) * scale))
      const weight = Number(layer.fontWeight) || 700
      const align = ['left', 'center', 'right'].includes(layer.textAlign) ? layer.textAlign : 'left'
      const svgAnchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start'
      const letterSpacing = Number((Number(layer.letterSpacing || 0) * scale).toFixed(2))
      const lineHeightMult = Math.max(0.9, Math.min(2.5, Number(layer.lineHeight) || 1.28))
      const lineStep = Math.round(fontSize * lineHeightMult)
      const rotation = Number(layer.rotation) || 0
      const opacity = Math.max(0.1, Math.min(1, Number(layer.opacity ?? 1)))
      const isVertical = layer.writingMode === 'vertical'
      const color = escapeXml(layer.color || '#FFFFFF')
      const strokeAttr = layer.strokeColor
        ? ` stroke="${escapeXml(layer.strokeColor)}" stroke-width="${Math.max(2, Math.round(fontSize * 0.12))}" paint-order="stroke fill" stroke-linejoin="round"`
        : ''
      const spacingAttr = letterSpacing !== 0 ? ` letter-spacing="${letterSpacing}"` : ''
      const writingAttr = isVertical ? ' writing-mode="tb" glyph-orientation-vertical="0"' : ''
      const opacityAttr = opacity < 0.999 ? ` opacity="${opacity.toFixed(2)}"` : ''
      const transformAttr = rotation !== 0
        ? `translate(${px}, ${py}) rotate(${rotation.toFixed(1)})`
        : `translate(${px}, ${py})`
      const shadowFilter = layer.shadow !== false ? ' filter="url(#lyr-shadow)"' : ''
      const fontFamily = escapeXml(resolveLayerFontFamily(layer.fontId))
      const lines = String(layer.text || '').split('\n')

      if (layer.type === 'badge' || layer.bgColor) {
        const longest = Math.max(...lines.map((l) => [...l].length), 2)
        const boxW = Math.round(longest * (fontSize * 0.88 + Math.max(0, letterSpacing)) + fontSize * 1.45)
        const boxH = Math.round(lines.length * lineStep + fontSize * 0.65)
        const rx = layer.type === 'badge' && lines.length === 1 ? Math.round(boxH / 2) : Math.round(12 * scale)
        const rectX = align === 'center' ? -Math.round(boxW / 2) : align === 'right' ? -boxW : 0
        const textX = align === 'center' ? 0 : align === 'right' ? -Math.round(fontSize * 0.72) : Math.round(fontSize * 0.72)
        const tspans = lines
          .map((line, idx) => `<tspan x="${textX}" dy="${idx === 0 ? Math.round(fontSize * 1.15) : lineStep}">${escapeXml(line)}</tspan>`)
          .join('')
        return `<g transform="${transformAttr}"${opacityAttr}${shadowFilter}>
          <rect x="${rectX}" y="0" width="${boxW}" height="${boxH}" rx="${rx}" fill="${escapeXml(layer.bgColor || 'rgba(20,22,27,0.78)')}"/>
          <text x="${textX}" y="0" text-anchor="${svgAnchor}" fill="${color}" font-family="${fontFamily}" font-size="${fontSize}" font-weight="${weight}"${spacingAttr}>${tspans}</text>
        </g>`
      }

      const tspans = lines
        .map((line, idx) => `<tspan x="0" dy="${idx === 0 ? fontSize : lineStep}">${escapeXml(line)}</tspan>`)
        .join('')

      return `<g transform="${transformAttr}"${opacityAttr}${shadowFilter}>
        <text x="0" y="0" text-anchor="${svgAnchor}" fill="${color}" font-family="${fontFamily}" font-size="${fontSize}" font-weight="${weight}"${spacingAttr}${writingAttr}${strokeAttr}>${tspans}</text>
      </g>`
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
