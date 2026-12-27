import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { imageMetadata, renderDelivery } from '../../imageDelivery.js'
import { copyTextSafely } from '../../clipboard.mjs'

function formatRatioLabel(w, h) {
  if (!w || !h) return ''
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b))
  const g = gcd(w, h)
  const rw = w / g
  const rh = h / g
  if (rw <= 21 && rh <= 21) return `${rw}:${rh}`
  return (w / h).toFixed(2)
}

function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((v) => Number(v || 0).toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

function MetadataLine({ label, meta, fallbackText }) {
  if (!meta) {
    return (
      <div className="inspection-meta-pill">
        <strong>{label}</strong>
        <span>{fallbackText || '读取图像参数…'}</span>
      </div>
    )
  }
  const ratio = formatRatioLabel(meta.width, meta.height)
  return (
    <div className="inspection-meta-pill">
      <strong>{label}</strong>
      <span>
        {meta.width} × {meta.height} px{ratio ? ` (${ratio})` : ''}
        {' · '}{meta.format.replace('image/', '').toUpperCase()}
        {' · '}{(meta.bytes / 1024).toFixed(1)} KB
        {' · '}{meta.transparent ? '含透明像素' : '实心不透明'}
      </span>
    </div>
  )
}

function GuideOverlay({ guide, width, height }) {
  if (!guide || guide === 'none' || !width || !height) return null
  if (guide === 'thirds') {
    return (
      <svg className="inspection-guide-svg" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <line x1={width / 3} y1={0} x2={width / 3} y2={height} />
        <line x1={(width * 2) / 3} y1={0} x2={(width * 2) / 3} y2={height} />
        <line x1={0} y1={height / 3} x2={width} y2={height / 3} />
        <line x1={0} y1={(height * 2) / 3} x2={width} y2={(height * 2) / 3} />
      </svg>
    )
  }
  const targetRatio = guide === '1:1' ? 1 : guide === '3:4' ? 3 / 4 : guide === '9:16' ? 9 / 16 : 0
  if (!targetRatio) return null
  const imgRatio = width / height
  let boxW = width
  let boxH = height
  if (imgRatio > targetRatio) {
    boxW = height * targetRatio
  } else {
    boxH = width / targetRatio
  }
  const bx = (width - boxW) / 2
  const by = (height - boxH) / 2
  return (
    <svg className="inspection-guide-svg" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <rect x={bx} y={by} width={boxW} height={boxH} className="guide-safe-rect" />
    </svg>
  )
}

export default function InspectionViewer({
  before = '',
  after = '',
  activeEntry = null,
  historyCandidates = [],
  overlayLayers = [],
  isStarred = false,
  onToggleStar = null,
  onDownload = null,
  onCopyClipboard = null,
  onClose,
}) {
  const hasVisibleTextLayers = useMemo(
    () => Array.isArray(overlayLayers) && overlayLayers.some((l) => l && l.visible !== false && String(l.text || '').trim()),
    [overlayLayers],
  )
  const [showTextLayers, setShowTextLayers] = useState(true)
  const [compositedAfterUrl, setCompositedAfterUrl] = useState('')

  const [baselineKey, setBaselineKey] = useState(() => (before ? 'original' : 'none'))
  const [mode, setMode] = useState(() => (before ? 'slider' : 'single')) // 'single' | 'slider' | 'pair'
  const [background, setBackground] = useState('studio-dark')
  const [userPickedBg, setUserPickedBg] = useState(false)
  const [customColor, setCustomColor] = useState('#3B3F4A')
  const [guide, setGuide] = useState('none') // 'none' | 'thirds' | '1:1' | '3:4' | '9:16'
  const [loupeEnabled, setLoupeEnabled] = useState(false)
  const [blinkingBefore, setBlinkingBefore] = useState(false)
  const [split, setSplit] = useState(50)
  const [scale, setScale] = useState(1)
  const [fit, setFit] = useState(true)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dimensions, setDimensions] = useState(null)
  const [viewport, setViewport] = useState({ width: 800, height: 600 })
  const [beforeMeta, setBeforeMeta] = useState(null)
  const [afterMeta, setAfterMeta] = useState(null)
  const [hoverProbe, setHoverProbe] = useState(null)
  const [toastMsg, setToastMsg] = useState('')

  const stageRef = useRef(null)
  const dragRef = useRef(null)
  const splitDragRef = useRef(false)
  const samplerCanvasRef = useRef(null)

  useEffect(() => {
    if (!after || !hasVisibleTextLayers || !showTextLayers) {
      setCompositedAfterUrl('')
      return
    }
    let alive = true
    let tempUrl = ''
    renderDelivery(after, { enabled: false }, { overlayLayers, format: 'png' })
      .then((rendered) => {
        if (!alive) return
        tempUrl = URL.createObjectURL(rendered.blob)
        setCompositedAfterUrl(tempUrl)
      })
      .catch(() => {
        if (alive) setCompositedAfterUrl('')
      })
    return () => {
      alive = false
      if (tempUrl) URL.revokeObjectURL(tempUrl)
    }
  }, [after, hasVisibleTextLayers, overlayLayers, showTextLayers])

  const effectiveAfter = (hasVisibleTextLayers && showTextLayers && compositedAfterUrl) ? compositedAfterUrl : after

  const effectiveBefore = useMemo(() => {
    if (baselineKey === 'original') return before || ''
    if (baselineKey.startsWith('hist:')) {
      const targetId = baselineKey.slice(5)
      return historyCandidates.find((h) => h.id === targetId)?.afterUrl || ''
    }
    return ''
  }, [baselineKey, before, historyCandidates])

  const baselineLabel = useMemo(() => {
    if (baselineKey === 'original') return '输入原图'
    if (baselineKey.startsWith('hist:')) {
      const hit = historyCandidates.find((h) => h.id === baselineKey.slice(5))
      return hit?.parameters?.model || hit?.versionName || '历史对照版'
    }
    return '对照图'
  }, [baselineKey, historyCandidates])

  const activeMode = effectiveBefore ? mode : 'single'

  useEffect(() => {
    if (!stageRef.current) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect && rect.width > 10 && rect.height > 10) {
        setViewport({ width: rect.width, height: rect.height })
      }
    })
    observer.observe(stageRef.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let alive = true
    setAfterMeta(null)
    if (effectiveAfter) {
      imageMetadata(effectiveAfter)
        .then((m) => {
          if (!alive) return
          setAfterMeta(m)
          if (m.transparent && !userPickedBg) {
            setBackground('checker')
          }
        })
        .catch(() => {})

      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => {
        if (!alive) return
        const c = document.createElement('canvas')
        c.width = img.naturalWidth || 1
        c.height = img.naturalHeight || 1
        const ctx = c.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(img, 0, 0)
        samplerCanvasRef.current = { canvas: c, ctx, width: c.width, height: c.height }
      }
      img.src = effectiveAfter
    }
    return () => { alive = false }
  }, [effectiveAfter, userPickedBg])

  useEffect(() => {
    let alive = true
    setBeforeMeta(null)
    if (effectiveBefore) {
      imageMetadata(effectiveBefore).then((m) => { if (alive) setBeforeMeta(m) }).catch(() => {})
    }
    return () => { alive = false }
  }, [effectiveBefore])

  useEffect(() => {
    let alive = true
    const loadDim = (src) => new Promise((resolve) => {
      if (!src) return resolve({ width: 0, height: 0 })
      const img = new Image()
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
      img.onerror = () => resolve({ width: 0, height: 0 })
      img.src = src
    })
    Promise.all([loadDim(effectiveBefore), loadDim(effectiveAfter)]).then(([original, result]) => {
      if (!alive) return
      setDimensions({
        width: Math.max(original.width, result.width, 1),
        height: Math.max(original.height, result.height, 1),
        original,
        result,
      })
    })
    return () => { alive = false }
  }, [effectiveAfter, effectiveBefore])

  useEffect(() => {
    if (!effectiveBefore) return
    const onKeyDown = (e) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) return
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault()
        setBlinkingBefore(true)
      }
    }
    const onKeyUp = (e) => {
      if (e.code === 'Space') setBlinkingBefore(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [effectiveBefore])

  const paneWidth = activeMode === 'pair' ? viewport.width / 2 : viewport.width
  const fitZoom = dimensions
    ? Math.min((paneWidth - 28) / dimensions.width, (viewport.height - 28) / dimensions.height)
    : 1
  const zoom = fit ? Math.max(0.05, fitZoom) : scale

  const applyZoomPreset = useCallback((preset) => {
    if (preset === 'fit') {
      setFit(true)
      setPan({ x: 0, y: 0 })
    } else {
      setFit(false)
      setScale(preset)
      setPan({ x: 0, y: 0 })
    }
  }, [])

  const showToast = (msg) => {
    setToastMsg(msg)
    setTimeout(() => setToastMsg((curr) => (curr === msg ? '' : curr)), 2200)
  }

  const handleStageWheel = (e) => {
    e.preventDefault()
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return
    const factor = e.deltaY > 0 ? 0.88 : 1.14
    const nextZoom = Math.max(0.05, Math.min(16, zoom * factor))
    const cursorOffsetX = e.clientX - (rect.left + rect.width / 2)
    const cursorOffsetY = e.clientY - (rect.top + rect.height / 2)
    const ratio = nextZoom / zoom
    setFit(false)
    setScale(nextZoom)
    setPan((curr) => ({
      x: cursorOffsetX - (cursorOffsetX - curr.x) * ratio,
      y: cursorOffsetY - (cursorOffsetY - curr.y) * ratio,
    }))
  }

  const updateSplitFromPointer = (clientX) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || !rect.width) return
    const pct = Math.max(2, Math.min(98, ((clientX - rect.left) / rect.width) * 100))
    setSplit(Number(pct.toFixed(1)))
  }

  const updateLoupeProbe = (clientX, clientY) => {
    if (!loupeEnabled || !dimensions?.result?.width || !stageRef.current) {
      if (hoverProbe) setHoverProbe(null)
      return
    }
    const rect = stageRef.current.getBoundingClientRect()
    const stageX = clientX - rect.left
    const stageY = clientY - rect.top
    const rw = dimensions.result.width
    const rh = dimensions.result.height
    const centerStageX = (activeMode === 'pair' ? rect.width * 0.75 : rect.width * 0.5) + pan.x
    const centerStageY = rect.height * 0.5 + pan.y
    const imgX = Math.floor((stageX - centerStageX) / zoom + rw / 2)
    const imgY = Math.floor((stageY - centerStageY) / zoom + rh / 2)
    if (imgX < 0 || imgY < 0 || imgX >= rw || imgY >= rh) {
      setHoverProbe(null)
      return
    }
    let hex = '#000000'
    const sampler = samplerCanvasRef.current
    if (sampler && sampler.width === rw && sampler.height === rh) {
      try {
        const px = sampler.ctx.getImageData(imgX, imgY, 1, 1).data
        hex = rgbToHex(px[0], px[1], px[2])
      } catch {}
    }
    setHoverProbe({ stageX, stageY, imgX, imgY, hex, rw, rh })
  }

  const stageBgStyle = useMemo(() => {
    if (background === 'studio-dark') return { backgroundColor: '#181A20' }
    if (background === 'neutral-mid') return { backgroundColor: '#767A84' }
    if (background === 'white') return { backgroundColor: '#F8FAFC' }
    if (background === 'black') return { backgroundColor: '#090A0D' }
    if (background === 'custom') return { backgroundColor: customColor }
    return { backgroundColor: '#23262E' }
  }, [background, customColor])

  const renderArtworkBox = (src, label, isOriginal = false) => {
    const dim = isOriginal ? dimensions?.original : dimensions?.result
    const w = dim?.width || dimensions?.width || 1024
    const h = dim?.height || dimensions?.height || 1024
    if (!src) return null
    return (
      <div
        className="inspection-art-frame"
        style={{
          width: w,
          height: h,
          transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) scale(${zoom})`,
        }}
      >
        <img draggable={false} src={src} alt={label} width={w} height={h} />
        {!isOriginal && <GuideOverlay guide={guide} width={w} height={h} />}
      </div>
    )
  }

  return (
    <WorkflowModal label="专业图片验收" onClose={onClose}>
      <section className="workflow-dialog inspection-dialog">
        <header className="td-modal-header inspection-header">
          <div>
            <h2>
              图片细节验收
              {activeEntry?.parameters?.model && <span className="inspection-model-badge">{activeEntry.parameters.model}</span>}
            </h2>
            <p>
              滚轮指向缩放 · 双击画面切换 100% 像素级审阅
              {effectiveBefore ? ' · 按住空格键瞬时闪烁对比原图' : ''}
            </p>
          </div>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        <div className="inspection-controlbar">
          <div className="inspection-mode-pills" role="group" aria-label="验收视图模式">
            <button
              type="button"
              aria-pressed={activeMode === 'single'}
              className={activeMode === 'single' ? 'active' : ''}
              onClick={() => { setMode('single'); applyZoomPreset('fit') }}
            >
              单图精审
            </button>
            <button
              type="button"
              disabled={!effectiveBefore}
              aria-pressed={activeMode === 'slider'}
              className={activeMode === 'slider' ? 'active' : ''}
              title={!effectiveBefore ? '可先在右侧「对比基准」选择一张历史版本或原图开启对比' : '左右拉动分界手柄对比'}
              onClick={() => { setMode('slider'); applyZoomPreset('fit') }}
            >
              滑杆对比
            </button>
            <button
              type="button"
              disabled={!effectiveBefore}
              aria-pressed={activeMode === 'pair'}
              className={activeMode === 'pair' ? 'active' : ''}
              title={!effectiveBefore ? '可先在右侧「对比基准」选择一张历史版本或原图开启对比' : '左右同步平移缩放并排审阅'}
              onClick={() => { setMode('pair'); applyZoomPreset('fit') }}
            >
              并排双图
            </button>
          </div>

          {(before || historyCandidates.length > 0) && (
            <label className="inspection-ctrl-select">
              <span>对比基准</span>
              <select
                aria-label="对比基准"
                value={baselineKey}
                onChange={(e) => {
                  const val = e.target.value
                  setBaselineKey(val)
                  if (val === 'none') setMode('single')
                  else if (mode === 'single') setMode('slider')
                }}
              >
                <option value="none">无（单图满幅）</option>
                {before && <option value="original">输入原图</option>}
                {historyCandidates.slice(0, 12).map((cand, idx) => (
                  <option key={cand.id} value={`hist:${cand.id}`}>
                    候选 {idx + 1}：{cand.parameters?.model || cand.versionName || cand.filename}
                  </option>
                ))}
              </select>
            </label>
          )}

          {effectiveBefore && (
            <button
              type="button"
              className={`inspection-chip-btn ${blinkingBefore ? 'active' : ''}`}
              onPointerDown={() => setBlinkingBefore(true)}
              onPointerUp={() => setBlinkingBefore(false)}
              onPointerLeave={() => setBlinkingBefore(false)}
              onPointerCancel={() => setBlinkingBefore(false)}
              title="按住不放（或按住键盘空格）原位切换为基准图，松开恢复成片，快速检验细节变化"
            >
              按住闪烁原图
            </button>
          )}

          <div className="inspection-zoom-group" role="group" aria-label="缩放比例">
            <button type="button" className={fit ? 'active' : ''} onClick={() => applyZoomPreset('fit')}>适合</button>
            <button type="button" className={!fit && Math.abs(zoom - 1) < 0.02 ? 'active' : ''} onClick={() => applyZoomPreset(1)}>100%</button>
            <button type="button" className={!fit && Math.abs(zoom - 2) < 0.02 ? 'active' : ''} onClick={() => applyZoomPreset(2)}>200%</button>
            <span className="inspection-zoom-readout">{Math.round(zoom * 100)}%</span>
          </div>

          <label className="inspection-ctrl-select">
            <span>底色</span>
            <select
              aria-label="预览底色"
              value={background}
              onChange={(e) => { setBackground(e.target.value); setUserPickedBg(true) }}
            >
              <option value="studio-dark">暗房深灰</option>
              <option value="neutral-mid">标准中灰</option>
              <option value="white">纯白底</option>
              <option value="black">纯黑底</option>
              <option value="checker">透明棋盘格</option>
              <option value="custom">自定义色</option>
            </select>
          </label>
          {background === 'custom' && (
            <input aria-label="自定义预览色" type="color" value={customColor} onChange={(e) => setCustomColor(e.target.value)} />
          )}

          <label className="inspection-ctrl-select">
            <span>参考框</span>
            <select aria-label="构图裁切参考框" value={guide} onChange={(e) => setGuide(e.target.value)}>
              <option value="none">无参考线</option>
              <option value="thirds">三分九宫格</option>
              <option value="1:1">1:1 主图框</option>
              <option value="3:4">3:4 笔记框</option>
              <option value="9:16">9:16 竖屏框</option>
            </select>
          </label>

          <button
            type="button"
            aria-pressed={loupeEnabled}
            className={`inspection-chip-btn ${loupeEnabled ? 'active' : ''}`}
            onClick={() => { setLoupeEnabled((v) => !v); setHoverProbe(null) }}
            title="开启 3x 光学局部放大镜与实时像素 HEX 吸管（点击画面即可复制色值）"
          >
            放大镜取色
          </button>

          {hasVisibleTextLayers && (
            <label className="td-checkbox-inline" style={{ marginLeft: 2 }}>
              <input type="checkbox" checked={showTextLayers} onChange={(e) => setShowTextLayers(e.target.checked)} />
              含排版字
            </label>
          )}
        </div>

        <div
          ref={stageRef}
          className={`inspection-stage ${background === 'checker' ? 'studio-checker' : ''} ${loupeEnabled ? 'loupe-cursor' : ''}`}
          style={stageBgStyle}
          onWheel={handleStageWheel}
          onDoubleClick={() => applyZoomPreset(fit ? 1 : 'fit')}
          onPointerDown={(e) => {
            if (splitDragRef.current) return
            if (loupeEnabled && hoverProbe?.hex) {
              copyTextSafely(hoverProbe.hex).then((res) => {
                if (res.ok) showToast(`✓ 已复制色值 ${hoverProbe.hex}`)
              })
              return
            }
            dragRef.current = { x: e.clientX, y: e.clientY, pan }
            e.currentTarget.setPointerCapture?.(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (splitDragRef.current) {
              updateSplitFromPointer(e.clientX)
              return
            }
            if (dragRef.current) {
              setPan({
                x: dragRef.current.pan.x + e.clientX - dragRef.current.x,
                y: dragRef.current.pan.y + e.clientY - dragRef.current.y,
              })
              return
            }
            if (loupeEnabled) updateLoupeProbe(e.clientX, e.clientY)
          }}
          onPointerUp={() => { dragRef.current = null; splitDragRef.current = false }}
          onPointerCancel={() => { dragRef.current = null; splitDragRef.current = false }}
          onPointerLeave={() => { setHoverProbe(null) }}
        >
          {activeMode === 'pair' && effectiveBefore ? (
            <div className="inspection-pair">
              <div className={background === 'checker' ? 'studio-checker' : ''} style={stageBgStyle}>
                {renderArtworkBox(effectiveBefore, '验收基准图', true)}
                <b className="inspection-badge">{baselineLabel}</b>
              </div>
              <div className={background === 'checker' ? 'studio-checker' : ''} style={stageBgStyle}>
                {renderArtworkBox(blinkingBefore ? effectiveBefore : effectiveAfter, '验收成片', false)}
                <b className="inspection-badge">{blinkingBefore ? `${baselineLabel}（闪烁对照中）` : '当前成片'}</b>
              </div>
            </div>
          ) : activeMode === 'slider' && effectiveBefore ? (
            <>
              <div className={`inspection-layer ${background === 'checker' ? 'studio-checker' : ''}`} style={stageBgStyle}>
                {renderArtworkBox(blinkingBefore ? effectiveBefore : effectiveAfter, '验收成片', false)}
              </div>
              {!blinkingBefore && (
                <div
                  className={`inspection-layer ${background === 'checker' ? 'studio-checker' : ''}`}
                  style={{ ...stageBgStyle, clipPath: `inset(0 ${100 - split}% 0 0)` }}
                >
                  {renderArtworkBox(effectiveBefore, '验收基准图', true)}
                </div>
              )}
              {!blinkingBefore && (
                <div
                  className="inspection-split-line"
                  style={{ left: `${split}%` }}
                  role="slider"
                  aria-label="左右对比分界手柄"
                  aria-valuemin={2}
                  aria-valuemax={98}
                  aria-valuenow={Math.round(split)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); setSplit(e.key === 'Home' ? 2 : 98) }
                    if (e.key === 'ArrowLeft') setSplit((s) => Math.max(2, s - 4))
                    if (e.key === 'ArrowRight') setSplit((s) => Math.min(98, s + 4))
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    splitDragRef.current = true
                    stageRef.current?.setPointerCapture?.(e.pointerId)
                  }}
                >
                  <span className="inspection-split-knob" aria-hidden="true">⇄</span>
                </div>
              )}
              <b className="inspection-badge">
                {blinkingBefore ? `${baselineLabel}（松开恢复成片）` : `左：${baselineLabel} · 右：当前成片`}
              </b>
            </>
          ) : (
            <>
              <div className={`inspection-layer ${background === 'checker' ? 'studio-checker' : ''}`} style={stageBgStyle}>
                {renderArtworkBox(blinkingBefore && effectiveBefore ? effectiveBefore : effectiveAfter, '验收成片', false)}
              </div>
              {blinkingBefore && effectiveBefore && (
                <b className="inspection-badge">{baselineLabel}（松开恢复成片）</b>
              )}
            </>
          )}

          {loupeEnabled && hoverProbe && effectiveAfter && (
            <>
              <div
                className="inspection-loupe-lens"
                style={{
                  left: Math.min(viewport.width - 154, Math.max(12, hoverProbe.stageX + 18)),
                  top: Math.min(viewport.height - 154, Math.max(12, hoverProbe.stageY - 148)),
                  backgroundImage: `url("${effectiveAfter}")`,
                  backgroundSize: `${hoverProbe.rw * 3}px ${hoverProbe.rh * 3}px`,
                  backgroundPosition: `${-(hoverProbe.imgX * 3 - 68)}px ${-(hoverProbe.imgY * 3 - 68)}px`,
                }}
                aria-hidden="true"
              >
                <span className="loupe-crosshair" />
              </div>
              <div className="inspection-color-hud">
                <span className="color-hud-swatch" style={{ backgroundColor: hoverProbe.hex }} />
                <code>{hoverProbe.hex}</code>
                <small>({hoverProbe.imgX}, {hoverProbe.imgY}) · 点击复制色值</small>
              </div>
            </>
          )}

          {toastMsg && <div className="inspection-toast" role="status">{toastMsg}</div>}
        </div>

        <footer className="inspection-footer">
          <div className="inspection-meta-group">
            {effectiveBefore && <MetadataLine label={baselineLabel} meta={beforeMeta} />}
            <MetadataLine label="当前成片" meta={afterMeta} />
          </div>

          <div className="inspection-signoff-actions">
            {onCopyClipboard && (
              <button
                type="button"
                className="secondary-btn slim"
                onClick={() => {
                  onCopyClipboard()
                  showToast('✓ 已复制成片到剪贴板')
                }}
              >
                复制成片
              </button>
            )}
            {onToggleStar && (
              <button
                type="button"
                aria-pressed={isStarred}
                className="secondary-btn slim"
                onClick={onToggleStar}
              >
                {isStarred ? '★ 已定稿保护' : '☆ 设为星标定稿'}
              </button>
            )}
            {onDownload && (
              <button type="button" className="primary-btn slim" onClick={onDownload}>
                下载高清成片
              </button>
            )}
          </div>
        </footer>
      </section>
    </WorkflowModal>
  )
}
