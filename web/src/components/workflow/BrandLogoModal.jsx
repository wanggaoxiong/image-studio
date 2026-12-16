import React, { useMemo, useRef, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import {
  BRAND_ACCENT_PRESETS,
  BRAND_BADGE_STYLES,
  computeAlphaTrimBounds,
  encodePngBuffersToIco,
  generateBrandLogoCandidates,
  LOGO_PALETTES,
  renderBrandFaviconSvg,
  renderBrandLogoSvg,
  resolveBadgeColorTokens,
  resolveEffectiveBrandAssets,
  sanitizeCustomBrandSvg,
} from '../../../shared/brand-logo.mjs'

async function imageUrlToPngBytes(srcUrl, size) {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = srcUrl
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, size, size)
  const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  return new Uint8Array(await pngBlob.arrayBuffer())
}

async function imageUrlToPngDataUrl(srcUrl, size) {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = srcUrl
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, size, size)
  return canvas.toDataURL('image/png')
}

async function autoTrimUploadedBitmapDataUrl(rawDataUrl) {
  const img = new Image()
  img.src = rawDataUrl
  await img.decode()
  const srcW = Math.max(1, img.naturalWidth || img.width || 512)
  const srcH = Math.max(1, img.naturalHeight || img.height || 512)
  const probeScale = Math.min(1, 512 / Math.max(srcW, srcH))
  const probeW = Math.max(1, Math.round(srcW * probeScale))
  const probeH = Math.max(1, Math.round(srcH * probeScale))

  const probeCanvas = document.createElement('canvas')
  probeCanvas.width = probeW
  probeCanvas.height = probeH
  const probeCtx = probeCanvas.getContext('2d')
  probeCtx.drawImage(img, 0, 0, probeW, probeH)
  const imgData = probeCtx.getImageData(0, 0, probeW, probeH)
  const trim = computeAlphaTrimBounds(imgData.data, probeW, probeH, { alphaThreshold: 12, paddingRatio: 0.04 })
  if (!trim.trimmed) {
    return { dataUrl: rawDataUrl, trimmed: false }
  }

  const outSize = 512
  const outCanvas = document.createElement('canvas')
  outCanvas.width = outSize
  outCanvas.height = outSize
  const outCtx = outCanvas.getContext('2d')
  const inv = 1 / probeScale
  const sx = trim.x * inv
  const sy = trim.y * inv
  const sw = trim.width * inv
  const sh = trim.height * inv
  outCtx.drawImage(img, sx, sy, sw, sh, 0, 0, outSize, outSize)
  return { dataUrl: outCanvas.toDataURL('image/png'), trimmed: true }
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 400)
}

export default function BrandLogoModal({ currentLogo, onApplyLogo, onClose }) {
  const fileInputRef = useRef(null)
  const [sourceMode, setSourceMode] = useState(currentLogo?.customUploadedUrl ? 'upload' : 'parametric')
  const [brandName, setBrandName] = useState(currentLogo?.brandName || 'Image Studio')
  const [paletteId, setPaletteId] = useState(currentLogo?.paletteId || LOGO_PALETTES[0].id)
  const [badgeStyle, setBadgeStyle] = useState(currentLogo?.badgeStyle || 'solid-dark')
  const [accentColor, setAccentColor] = useState(currentLogo?.accentColor || BRAND_ACCENT_PRESETS[0].hex)
  const [geometry, setGeometry] = useState(currentLogo?.geometry || 'aperture')
  const [showMonogram, setShowMonogram] = useState(Boolean(currentLogo?.showMonogram))
  const [autoTrimUpload, setAutoTrimUpload] = useState(true)
  const [customUploadedUrl, setCustomUploadedUrl] = useState(currentLogo?.customUploadedUrl || '')
  const [customLightUploadedUrl, setCustomLightUploadedUrl] = useState(currentLogo?.customLightUploadedUrl || '')
  const [customSvgRaw, setCustomSvgRaw] = useState(currentLogo?.customSvgRaw || '')
  const [exporting, setExporting] = useState(false)
  const [applyPhase, setApplyPhase] = useState('idle') // 'idle' | 'applying' | 'applied'
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  const palette = LOGO_PALETTES.find((p) => p.id === paletteId) || LOGO_PALETTES[0]
  const activeUiTheme = typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'dark' ? 'dark' : 'light'
  const candidateTokens = useMemo(
    () => resolveBadgeColorTokens({ palette, badgeStyle, theme: activeUiTheme }),
    [palette, badgeStyle, activeUiTheme],
  )
  const candidates = useMemo(
    () => generateBrandLogoCandidates({
      brandName,
      bg: candidateTokens.bg,
      primary: candidateTokens.primary,
      accent: candidateTokens.accent,
      fg: candidateTokens.fg,
      holeFill: candidateTokens.holeFill,
      borderStroke: candidateTokens.borderStroke,
      opticalMode: candidateTokens.opticalMode,
      showMonogram,
    }),
    [brandName, candidateTokens, showMonogram],
  )

  const darkTokens = useMemo(
    () => resolveBadgeColorTokens({ palette, badgeStyle, theme: 'dark' }),
    [palette, badgeStyle],
  )
  const lightTokens = useMemo(
    () => resolveBadgeColorTokens({ palette, badgeStyle, theme: 'light' }),
    [palette, badgeStyle],
  )

  const darkParametricSvg = useMemo(
    () => renderBrandLogoSvg({
      brandName,
      geometry,
      bg: darkTokens.bg,
      primary: darkTokens.primary,
      accent: darkTokens.accent,
      fg: darkTokens.fg,
      holeFill: darkTokens.holeFill,
      borderStroke: darkTokens.borderStroke,
      opticalMode: darkTokens.opticalMode,
      showMonogram,
    }),
    [brandName, geometry, darkTokens, showMonogram],
  )

  const lightParametricSvg = useMemo(
    () => renderBrandLogoSvg({
      brandName,
      geometry,
      bg: lightTokens.bg,
      primary: lightTokens.primary,
      accent: lightTokens.accent,
      fg: lightTokens.fg,
      holeFill: lightTokens.holeFill,
      borderStroke: lightTokens.borderStroke,
      opticalMode: lightTokens.opticalMode,
      showMonogram,
    }),
    [brandName, geometry, lightTokens, showMonogram],
  )

  // Solid-backed variant used for iOS/Android Home Screen & Desktop PWA icon (prevents transparent black corners on iOS)
  const pwaAppIconUrl = useMemo(() => {
    if (sourceMode === 'upload' && customUploadedUrl) return customUploadedUrl
    const appIconStyle = badgeStyle === 'pure-symbol' ? 'solid-dark' : badgeStyle
    const appTokens = resolveBadgeColorTokens({ palette, badgeStyle: appIconStyle, theme: 'dark' })
    const svg = renderBrandLogoSvg({
      brandName,
      geometry,
      bg: appTokens.bg,
      primary: appTokens.primary,
      accent: appTokens.accent,
      fg: appTokens.fg,
      opticalMode: 'emblem',
      showMonogram,
    })
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
  }, [sourceMode, customUploadedUrl, badgeStyle, palette, brandName, geometry, showMonogram])

  const darkParametricUrl = `data:image/svg+xml;utf8,${encodeURIComponent(darkParametricSvg)}`
  const lightParametricUrl = `data:image/svg+xml;utf8,${encodeURIComponent(lightParametricSvg)}`
  const faviconDarkParametricUrl = useMemo(
    () => `data:image/svg+xml;utf8,${encodeURIComponent(renderBrandFaviconSvg({
      brandName,
      geometry,
      paletteId: palette.id,
      badgeStyle,
      theme: 'dark',
    }))}`,
    [brandName, geometry, palette, badgeStyle],
  )
  const faviconLightParametricUrl = useMemo(
    () => `data:image/svg+xml;utf8,${encodeURIComponent(renderBrandFaviconSvg({
      brandName,
      geometry,
      paletteId: palette.id,
      badgeStyle,
      theme: 'light',
    }))}`,
    [brandName, geometry, palette, badgeStyle],
  )
  const activeDarkLogoUrl = sourceMode === 'upload' && customUploadedUrl ? customUploadedUrl : darkParametricUrl
  const activeLightLogoUrl = sourceMode === 'upload' && (customLightUploadedUrl || customUploadedUrl)
    ? (customLightUploadedUrl || customUploadedUrl)
    : lightParametricUrl
  const activeFaviconDarkUrl = sourceMode === 'upload' && customUploadedUrl ? customUploadedUrl : faviconDarkParametricUrl
  const activeFaviconLightUrl = sourceMode === 'upload' && (customLightUploadedUrl || customUploadedUrl)
    ? (customLightUploadedUrl || customUploadedUrl)
    : faviconLightParametricUrl
  const activeLogoUrl = activeDarkLogoUrl
  const activeSvgForExport = sourceMode === 'upload' && customSvgRaw ? customSvgRaw : darkParametricSvg

  async function handleFileUpload(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setError('')
    setStatus('')
    try {
      if (file.size > 512 * 1024) {
        throw new Error('自定义品牌 Logo 文件请控制在 512KB 以内（推荐矢量 SVG 或透明 PNG）。')
      }
      if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
        const rawText = await file.text()
        const cleanSvg = sanitizeCustomBrandSvg(rawText)
        setCustomSvgRaw(cleanSvg)
        setCustomUploadedUrl(`data:image/svg+xml;utf8,${encodeURIComponent(cleanSvg)}`)
        setSourceMode('upload')
        setStatus('✓ 已安全加载自定义矢量 SVG 标志')
      } else if (/^image\/(png|webp|jpeg)$/.test(file.type)) {
        const rawDataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result || ''))
          reader.onerror = () => reject(new Error('读取图片失败'))
          reader.readAsDataURL(file)
        })
        let finalUrl = rawDataUrl
        let didTrim = false
        if (autoTrimUpload) {
          try {
            const trimmedRes = await autoTrimUploadedBitmapDataUrl(rawDataUrl)
            finalUrl = trimmedRes.dataUrl
            didTrim = trimmedRes.trimmed
          } catch {}
        }
        setCustomSvgRaw('')
        setCustomUploadedUrl(finalUrl)
        setSourceMode('upload')
        setStatus(didTrim
          ? '✓ 已加载自定义标志，并自动裁掉四周空白透明边撑满尺寸'
          : '✓ 已加载自定义位图品牌标志')
      } else {
        throw new Error('仅支持上传 SVG、透明 PNG 或 WebP 格式图标。')
      }
    } catch (err) {
      setError(err.message || '上传失败')
    } finally {
      if (event.target) event.target.value = ''
    }
  }

  async function handleExportPng(size) {
    setExporting(true)
    setError('')
    try {
      const bytes = await imageUrlToPngBytes(activeLogoUrl, size)
      triggerBlobDownload(new Blob([bytes], { type: 'image/png' }), `brand-logo-${size}x${size}.png`)
      setStatus(`✓ 已导出 ${size}×${size} PNG`)
    } catch (err) {
      setError(err.message || 'PNG 导出失败')
    } finally {
      setExporting(false)
    }
  }

  async function handleExportIco() {
    setExporting(true)
    setError('')
    try {
      const sizes = [16, 32, 48, 256]
      const entries = await Promise.all(
        sizes.map(async (s) => ({
          size: s,
          bytes: await imageUrlToPngBytes(s <= 32 ? activeFaviconDarkUrl : activeLogoUrl, s),
        })),
      )
      const icoBytes = encodePngBuffersToIco(entries)
      triggerBlobDownload(new Blob([icoBytes], { type: 'image/x-icon' }), 'brand-logo.ico')
      setStatus('✓ 已导出多尺寸光学对齐 .ico 图标（16/32 微距加粗 + 48/256 高清）')
    } catch (err) {
      setError(err.message || 'ICO 导出失败')
    } finally {
      setExporting(false)
    }
  }

  async function handleResetDefault() {
    const defaultAccent = BRAND_ACCENT_PRESETS[0].hex
    const defaultAssets = resolveEffectiveBrandAssets(null, 'dark')
    setBrandName('Image Studio')
    setPaletteId(LOGO_PALETTES[0].id)
    setBadgeStyle('solid-dark')
    setAccentColor(defaultAccent)
    setGeometry('aperture')
    setShowMonogram(false)
    setCustomUploadedUrl('')
    setCustomLightUploadedUrl('')
    setCustomSvgRaw('')
    setSourceMode('parametric')
    let icon192DataUrl = ''
    let icon512DataUrl = ''
    try {
      ;[icon192DataUrl, icon512DataUrl] = await Promise.all([
        imageUrlToPngDataUrl(defaultAssets.darkLogoUrl, 192),
        imageUrlToPngDataUrl(defaultAssets.darkLogoUrl, 512),
      ])
    } catch {}
    onApplyLogo?.({
      brandName: 'Image Studio',
      paletteId: LOGO_PALETTES[0].id,
      badgeStyle: 'solid-dark',
      accentColor: defaultAccent,
      geometry: 'aperture',
      showMonogram: false,
      svgDataUrl: defaultAssets.darkLogoUrl,
      darkSvgDataUrl: defaultAssets.darkLogoUrl,
      lightSvgDataUrl: defaultAssets.lightLogoUrl,
      faviconDarkSvgDataUrl: defaultAssets.faviconDarkUrl,
      faviconLightSvgDataUrl: defaultAssets.faviconLightUrl,
      icon192DataUrl,
      icon512DataUrl,
    })
    setStatus('✓ 已恢复官方默认高反差徽章与雾霭蓝主题')
  }

  async function handleApplyBrand() {
    if (applyPhase === 'applying') return
    setApplyPhase('applying')
    setError('')
    let icon192DataUrl = ''
    let icon512DataUrl = ''
    try {
      ;[icon192DataUrl, icon512DataUrl] = await Promise.all([
        imageUrlToPngDataUrl(pwaAppIconUrl, 192),
        imageUrlToPngDataUrl(pwaAppIconUrl, 512),
      ])
    } catch {}
    setTimeout(() => {
      onApplyLogo?.({
        brandName: brandName.trim() || 'Image Studio',
        paletteId,
        badgeStyle,
        accentColor,
        geometry,
        showMonogram,
        customUploadedUrl: sourceMode === 'upload' ? customUploadedUrl : '',
        customLightUploadedUrl: sourceMode === 'upload' ? customLightUploadedUrl : '',
        customSvgRaw: sourceMode === 'upload' ? customSvgRaw : '',
        svgDataUrl: activeDarkLogoUrl,
        darkSvgDataUrl: activeDarkLogoUrl,
        lightSvgDataUrl: activeLightLogoUrl,
        faviconDarkSvgDataUrl: activeFaviconDarkUrl,
        faviconLightSvgDataUrl: activeFaviconLightUrl,
        icon192DataUrl,
        icon512DataUrl,
      })
      setApplyPhase('applied')
      setStatus('✓ 已同步全站与桌面/手机 App 安装图标（manifest 与启动台图标已实时更新）')
      setTimeout(() => setApplyPhase('idle'), 2200)
    }, 220)
  }

  return (
    <WorkflowModal label="品牌定制与全站换肤工坊" onClose={onClose}>
      <section className="workflow-dialog logo-studio-dialog">
        <header className="td-modal-header">
          <div>
            <h2>品牌标识与深浅双模换肤（White-Label）</h2>
            <p>自动生成「浅色底 / 深色底」双版本标志随日夜主题无缝切换，支持上传企业自有 SVG/PNG 并同步全站触点。</p>
          </div>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        <div className="logo-studio-body">
          <aside className="logo-preview-pane">
            <div className="logo-dual-preview">
              <div className="logo-theme-card browser-tab-mock" aria-label="浏览器标签页 16×16 真实比例预览">
                <span className="mock-tag">浏览器标签页（16×16 真实尺寸）</span>
                <div className="logo-browser-strip">
                  <div className="logo-browser-tab light" title="浅色浏览器标签">
                    <img src={activeFaviconLightUrl} alt="" className={sourceMode === 'parametric' && badgeStyle === 'pure-symbol' ? 'is-pure-symbol' : ''} />
                    <span>{brandName.trim() || 'Image Studio'}</span>
                  </div>
                  <div className="logo-browser-tab dark" title="深色浏览器标签">
                    <img src={activeFaviconDarkUrl} alt="" className={sourceMode === 'parametric' && badgeStyle === 'pure-symbol' ? 'is-pure-symbol' : ''} />
                    <span>{brandName.trim() || 'Image Studio'}</span>
                  </div>
                </div>
              </div>

              <div className="logo-theme-card light-mock" aria-label="浅色模式实景预览">
                <span className="mock-tag">浅色主题顶栏（1:1 比例）</span>
                <div className="logo-appbar-mock light">
                  <img src={activeLightLogoUrl} alt="" className={sourceMode === 'parametric' && badgeStyle === 'pure-symbol' ? 'is-pure-symbol' : ''} />
                  <strong>{brandName.trim() || 'Image Studio'}</strong>
                </div>
              </div>

              <div className="logo-theme-card dark-mock" aria-label="深色模式实景预览">
                <span className="mock-tag">暗房主题顶栏（1:1 比例）</span>
                <div className="logo-appbar-mock dark">
                  <img src={activeDarkLogoUrl} alt="" className={sourceMode === 'parametric' && badgeStyle === 'pure-symbol' ? 'is-pure-symbol' : ''} />
                  <strong>{brandName.trim() || 'Image Studio'}</strong>
                </div>
              </div>
            </div>

            <label className="td-field">
              <span>品牌 / 团队显示名称</span>
              <input
                type="text"
                maxLength={32}
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                placeholder="例如：Image Studio 或 某某视觉中心"
              />
            </label>

            <div className="td-field">
              <span>全站主强调色（按钮与选中态自动对齐对比度）</span>
              <div className="brand-swatch-row">
                {BRAND_ACCENT_PRESETS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    title={item.label}
                    aria-label={item.label}
                    aria-pressed={accentColor.toLowerCase() === item.hex.toLowerCase()}
                    className={`brand-swatch-dot ${accentColor.toLowerCase() === item.hex.toLowerCase() ? 'active' : ''}`}
                    style={{ backgroundColor: item.hex }}
                    onClick={() => setAccentColor(item.hex)}
                  />
                ))}
                <input
                  type="color"
                  aria-label="自定义品牌主色"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="brand-color-picker"
                />
              </div>
            </div>

            <button type="button" className="td-ghost-btn" onClick={handleResetDefault}>
              恢复官方默认品牌
            </button>
          </aside>

          <div className="logo-config-pane">
            <div className="mode-switch-bar" role="tablist" aria-label="Logo 来源方式">
              <button
                type="button"
                role="tab"
                aria-selected={sourceMode === 'parametric'}
                className={`mode-pill ${sourceMode === 'parametric' ? 'active' : ''}`}
                onClick={() => setSourceMode('parametric')}
              >
                参数化矢量母版（$0 生成）
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceMode === 'upload'}
                className={`mode-pill ${sourceMode === 'upload' ? 'active' : ''}`}
                onClick={() => setSourceMode('upload')}
              >
                上传企业自有 Logo
              </button>
            </div>

            {sourceMode === 'parametric' ? (
              <>
                <div className="logo-inline-bar">
                  <label className="td-field-inline">
                    <span>图标色板</span>
                    <select
                      value={paletteId}
                      onChange={(e) => {
                        const nextId = e.target.value
                        setPaletteId(nextId)
                        const matched = LOGO_PALETTES.find((p) => p.id === nextId)
                        if (matched?.brandAccent) setAccentColor(matched.brandAccent)
                      }}
                    >
                      {LOGO_PALETTES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </label>
                  <label className="td-field-inline">
                    <span>底板形态</span>
                    <select value={badgeStyle} onChange={(e) => setBadgeStyle(e.target.value)}>
                      {BRAND_BADGE_STYLES.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                    </select>
                  </label>
                  {badgeStyle !== 'pure-symbol' && (
                    <label className="td-checkbox-inline">
                      <input type="checkbox" checked={showMonogram} onChange={(e) => setShowMonogram(e.target.checked)} />
                      嵌入缩写
                    </label>
                  )}
                </div>

                <div className="logo-candidate-grid">
                  {candidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      className={`logo-candidate-card ${geometry === cand.id ? 'selected' : ''} ${badgeStyle === 'pure-symbol' ? 'pure-symbol-card' : ''}`}
                      onClick={() => setGeometry(cand.id)}
                    >
                      <img src={`data:image/svg+xml;utf8,${encodeURIComponent(cand.svg)}`} alt={cand.label} />
                      <strong>{cand.label}</strong>
                      <small>{cand.subtitle}</small>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="logo-upload-box">
                <label className="td-checkbox-inline">
                  <input type="checkbox" checked={autoTrimUpload} onChange={(e) => setAutoTrimUpload(e.target.checked)} />
                  上传透明 PNG/WebP 时自动裁掉四周空白留边（撑满图标）
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".svg,image/svg+xml,image/png,image/webp"
                  className="sr-only-input"
                  onChange={handleFileUpload}
                />
                <div className="logo-upload-dropzone" onClick={() => fileInputRef.current?.click()}>
                  <strong>点击选择企业标准 SVG / 透明 PNG 图标</strong>
                  <span>建议正方形 1:1 比例，体积 ≤ 512KB；SVG 将自动执行无脚本安全净化。</span>
                  <button type="button" className="secondary-btn slim">浏览本地文件…</button>
                </div>
                {customUploadedUrl && (
                  <p className="workflow-muted">已载入自定义品牌图像，点击右下角「应用全站品牌」即可立即生效。</p>
                )}
              </div>
            )}
          </div>
        </div>

        {(error || status) && (
          <div className={error ? 'td-alert error' : 'td-alert ok'} role="status">
            {error || status}
          </div>
        )}

        <footer className="td-modal-footer">
          <div className="workflow-toolbar">
            <button
              type="button"
              disabled={sourceMode === 'upload' && !customSvgRaw}
              onClick={() => triggerBlobDownload(new Blob([activeSvgForExport], { type: 'image/svg+xml;charset=utf-8' }), 'brand-logo.svg')}
            >
              导出 SVG
            </button>
            <button type="button" disabled={exporting} onClick={() => handleExportPng(512)}>导出 512 PNG</button>
            <button type="button" disabled={exporting} onClick={() => handleExportPng(1024)}>导出 1024 PNG</button>
            <button type="button" disabled={exporting} onClick={handleExportIco}>导出 .ico</button>
          </div>
          <button
            type="button"
            disabled={applyPhase === 'applying'}
            className={`primary-btn brand-apply-btn ${applyPhase === 'applied' ? 'btn-success-state' : ''}`}
            onClick={handleApplyBrand}
          >
            {applyPhase === 'applying'
              ? '⟳ 正在同步全站…'
              : applyPhase === 'applied'
                ? '✓ 已同步应用全站'
                : '应用全站品牌'}
          </button>
        </footer>
      </section>
    </WorkflowModal>
  )
}
