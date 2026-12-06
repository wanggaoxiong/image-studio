import React, { useMemo, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import {
  encodePngBuffersToIco,
  generateBrandLogoCandidates,
  LOGO_PALETTES,
  renderBrandLogoSvg,
} from '../../../shared/brand-logo.mjs'

async function svgToPngBytes(svgText, size) {
  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, size, size)
    const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    return new Uint8Array(await pngBlob.arrayBuffer())
  } finally {
    URL.revokeObjectURL(url)
  }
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
  const [brandName, setBrandName] = useState(currentLogo?.brandName || 'Image Studio')
  const [paletteId, setPaletteId] = useState(currentLogo?.paletteId || LOGO_PALETTES[0].id)
  const [geometry, setGeometry] = useState(currentLogo?.geometry || 'aperture')
  const [showMonogram, setShowMonogram] = useState(Boolean(currentLogo?.showMonogram))
  const [exporting, setExporting] = useState(false)
  const [status, setStatus] = useState('')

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

  const activeSvg = useMemo(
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

  const svgDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(activeSvg)}`

  async function handleExportPng(size) {
    setExporting(true)
    try {
      const bytes = await svgToPngBytes(activeSvg, size)
      triggerBlobDownload(new Blob([bytes], { type: 'image/png' }), `brand-logo-${geometry}-${size}x${size}.png`)
      setStatus(`已导出 ${size}×${size} PNG`)
    } finally {
      setExporting(false)
    }
  }

  async function handleExportIco() {
    setExporting(true)
    try {
      const sizes = [16, 32, 48, 256]
      const entries = await Promise.all(sizes.map(async (s) => ({ size: s, bytes: await svgToPngBytes(activeSvg, s) })))
      const icoBytes = encodePngBuffersToIco(entries)
      triggerBlobDownload(new Blob([icoBytes], { type: 'image/x-icon' }), `brand-logo-${geometry}.ico`)
      setStatus('已导出多尺寸标准 .ico 图标（16 / 32 / 48 / 256）')
    } finally {
      setExporting(false)
    }
  }

  return (
    <WorkflowModal label="参数化 SVG 品牌标识工坊" onClose={onClose}>
      <section className="workflow-dialog logo-studio-dialog">
        <header>
          <div>
            <h2>品牌 Logo 参数化工坊</h2>
            <p>零外部 API 成本，实时生成确定性几何矢量 Logo，可一键应用到工作台顶栏或导出 SVG / 多尺寸 PNG / ICO。</p>
          </div>
          <button type="button" onClick={onClose}>关闭</button>
        </header>

        <div className="logo-studio-controls">
          <label>
            品牌名称
            <input type="text" maxLength={40} value={brandName} onChange={(e) => setBrandName(e.target.value)} />
          </label>
          <label>
            配色方案
            <select value={paletteId} onChange={(e) => setPaletteId(e.target.value)}>
              {LOGO_PALETTES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <label className="logo-monogram-toggle">
            <input type="checkbox" checked={showMonogram} onChange={(e) => setShowMonogram(e.target.checked)} />
            底部显示缩写字母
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

        <footer>
          <div className="workflow-toolbar">
            <button
              type="button"
              className="primary-btn"
              onClick={() => {
                onApplyLogo?.({ brandName, paletteId, geometry, showMonogram, svgDataUrl })
                setStatus('已应用到工作台顶栏品牌标识')
              }}
            >
              应用到工作台顶栏
            </button>
            <button
              type="button"
              onClick={() => triggerBlobDownload(new Blob([activeSvg], { type: 'image/svg+xml;charset=utf-8' }), `brand-logo-${geometry}.svg`)}
            >
              导出矢量 SVG
            </button>
            <button type="button" disabled={exporting} onClick={() => handleExportPng(512)}>导出 512 PNG</button>
            <button type="button" disabled={exporting} onClick={() => handleExportPng(1024)}>导出 1024 PNG</button>
            <button type="button" disabled={exporting} onClick={handleExportIco}>导出多尺寸 .ico</button>
          </div>
          {status && <small role="status">{status}</small>}
        </footer>
      </section>
    </WorkflowModal>
  )
}
