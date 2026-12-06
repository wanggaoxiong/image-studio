import React, { useMemo, useRef, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import {
  BRAND_ACCENT_PRESETS,
  encodePngBuffersToIco,
  generateBrandLogoCandidates,
  getDefaultBrandLogoUrl,
  LOGO_PALETTES,
  renderBrandLogoSvg,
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
  const [accentColor, setAccentColor] = useState(currentLogo?.accentColor || BRAND_ACCENT_PRESETS[0].hex)
  const [geometry, setGeometry] = useState(currentLogo?.geometry || 'aperture')
  const [showMonogram, setShowMonogram] = useState(Boolean(currentLogo?.showMonogram))
  const [customUploadedUrl, setCustomUploadedUrl] = useState(currentLogo?.customUploadedUrl || '')
  const [customSvgRaw, setCustomSvgRaw] = useState(currentLogo?.customSvgRaw || '')
  const [exporting, setExporting] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  const palette = LOGO_PALETTES.find((p) => p.id === paletteId) || LOGO_PALETTES[0]
  const candidates = useMemo(
    () => generateBrandLogoCandidates({
      brandName,
      bg: palette.bg,
      primary: palette.primary,
      accent: palette.accent,
      fg: palette.fg,
      showMonogram,
    }),
    [brandName, palette, showMonogram],
  )

  const parametricSvg = useMemo(
    () => renderBrandLogoSvg({
      brandName,
      geometry,
      bg: palette.bg,
      primary: palette.primary,
      accent: palette.accent,
      fg: palette.fg,
      showMonogram,
    }),
    [brandName, geometry, palette, showMonogram],
  )

  const parametricDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(parametricSvg)}`
  const activeLogoUrl = sourceMode === 'upload' && customUploadedUrl ? customUploadedUrl : parametricDataUrl
  const activeSvgForExport = sourceMode === 'upload' && customSvgRaw ? customSvgRaw : parametricSvg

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
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result || ''))
          reader.onerror = () => reject(new Error('读取图片失败'))
          reader.readAsDataURL(file)
        })
        setCustomSvgRaw('')
        setCustomUploadedUrl(dataUrl)
        setSourceMode('upload')
        setStatus('✓ 已加载自定义位图品牌标志')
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
      const entries = await Promise.all(sizes.map(async (s) => ({ size: s, bytes: await imageUrlToPngBytes(activeLogoUrl, s) })))
      const icoBytes = encodePngBuffersToIco(entries)
      triggerBlobDownload(new Blob([icoBytes], { type: 'image/x-icon' }), 'brand-logo.ico')
      setStatus('✓ 已导出多尺寸 Windows .ico 图标（16 / 32 / 48 / 256）')
    } catch (err) {
      setError(err.message || 'ICO 导出失败')
    } finally {
      setExporting(false)
    }
  }

  function handleResetDefault() {
    const defaultAccent = BRAND_ACCENT_PRESETS[0].hex
    setBrandName('Image Studio')
    setPaletteId(LOGO_PALETTES[0].id)
    setAccentColor(defaultAccent)
    setGeometry('aperture')
    setShowMonogram(false)
    setCustomUploadedUrl('')
    setCustomSvgRaw('')
    setSourceMode('parametric')
    onApplyLogo?.({
      brandName: 'Image Studio',
      paletteId: LOGO_PALETTES[0].id,
      accentColor: defaultAccent,
      geometry: 'aperture',
      showMonogram: false,
      svgDataUrl: getDefaultBrandLogoUrl(defaultAccent),
    })
    setStatus('✓ 已恢复官方默认品牌与主题色')
  }

  return (
    <WorkflowModal label="品牌定制与全站换肤工坊" onClose={onClose}>
      <section className="workflow-dialog logo-studio-dialog">
        <header className="td-modal-header">
          <div>
            <h2>品牌标识与全站换肤（White-Label）</h2>
            <p>支持上传企业自有 SVG/PNG 标志或零成本生成几何矢量母版，一键同步顶栏、浏览器标签、登录门户与分享海报。</p>
          </div>
          <button type="button" className="td-close-btn" onClick={onClose}>关闭</button>
        </header>

        <div className="logo-studio-body">
          <aside className="logo-preview-pane">
            <div className="logo-hero-card">
              <img src={activeLogoUrl} alt={brandName || 'Image Studio'} className="logo-hero-img" />
              <div className="logo-appbar-mock" aria-label="顶栏实景预览">
                <img src={activeLogoUrl} alt="" />
                <strong>{brandName.trim() || 'Image Studio'}</strong>
                <span>未命名项目 ⌄</span>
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
                  <label className="td-checkbox-inline">
                    <input type="checkbox" checked={showMonogram} onChange={(e) => setShowMonogram(e.target.checked)} />
                    嵌入缩写字母
                  </label>
                </div>

                <div className="logo-candidate-grid">
                  {candidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      className={`logo-candidate-card ${geometry === cand.id ? 'selected' : ''}`}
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
            className="primary-btn"
            onClick={() => {
              onApplyLogo?.({
                brandName: brandName.trim() || 'Image Studio',
                paletteId,
                accentColor,
                geometry,
                showMonogram,
                customUploadedUrl: sourceMode === 'upload' ? customUploadedUrl : '',
                customSvgRaw: sourceMode === 'upload' ? customSvgRaw : '',
                svgDataUrl: activeLogoUrl,
              })
              setStatus('✓ 全站品牌已更新（顶栏、浏览器标签、登录页与分享海报已同步）')
            }}
          >
            应用全站品牌
          </button>
        </footer>
      </section>
    </WorkflowModal>
  )
}
