import React, { useEffect, useRef, useState } from 'react'
import { LAYER_FONT_PRESETS, renderLayersToSvg, resolveLayerFontFamily } from '../../../shared/layered-canvas.mjs'

// True 1:1 WYSIWYG Vector Text & Badge Overlay directly over the artwork image!
// Never shrinks or pushes the underlying <img> out of place.
export default function LayeredPosterOverlay({
  imageUrl,
  width = 1024,
  height = 1024,
  layers = [],
  onChange,
  busy = false,
}) {
  const stageRef = useRef(null)
  const dragRef = useRef(null)
  const [selectedId, setSelectedId] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [stageWidthPx, setStageWidthPx] = useState(512)

  const selectedLayer = layers.find((l) => l.id === selectedId) || null

  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width
      if (w > 40) setStageWidthPx(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  function updateLayer(id, patch) {
    onChange?.(layers.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  function addTextLayer(kind = 'heading') {
    const id = `lyr_${Date.now().toString(36)}`
    const next = {
      id,
      type: kind,
      fontId: 'sans',
      text: kind === 'badge' ? 'NEW · 新品首发' : '双击输入标题文案',
      x: 0.08,
      y: 0.10 + (layers.length % 5) * 0.11,
      fontSize: kind === 'badge' ? 24 : 48,
      fontWeight: 700,
      color: '#FFFFFF',
      strokeColor: kind === 'badge' ? '' : '#18181B',
      bgColor: kind === 'badge' ? 'rgba(24, 26, 32, 0.82)' : '',
      shadow: true,
      visible: true,
    }
    onChange?.([...layers, next])
    setSelectedId(id)
    setEditingId(id)
  }

  function removeLayer(id) {
    onChange?.(layers.filter((l) => l.id !== id))
    if (selectedId === id) setSelectedId(null)
  }

  function startDrag(event, layer) {
    if (editingId === layer.id || busy) return
    event.stopPropagation()
    setSelectedId(layer.id)
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || !rect.width || !rect.height) return
    dragRef.current = {
      id: layer.id,
      originX: layer.x || 0.08,
      originY: layer.y || 0.12,
      startClientX: event.clientX,
      startClientY: event.clientY,
      rectW: rect.width,
      rectH: rect.height,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  function moveDrag(event) {
    const active = dragRef.current
    if (!active) return
    const dx = (event.clientX - active.startClientX) / active.rectW
    const dy = (event.clientY - active.startClientY) / active.rectH
    updateLayer(active.id, {
      x: Math.max(0.01, Math.min(0.90, Number((active.originX + dx).toFixed(4)))),
      y: Math.max(0.02, Math.min(0.90, Number((active.originY + dy).toFixed(4)))),
    })
  }

  function stopDrag() {
    dragRef.current = null
  }

  async function exportCompositedPng() {
    const img = new Image()
    img.src = imageUrl
    await img.decode()
    const w = img.naturalWidth || width
    const h = img.naturalHeight || height
    const svgString = renderLayersToSvg(layers, w, h, '')
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' })
    const svgUrl = URL.createObjectURL(svgBlob)
    try {
      const overlayImg = new Image()
      overlayImg.src = svgUrl
      await overlayImg.decode()
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, w, h)
      ctx.drawImage(overlayImg, 0, 0, w, h)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      const dlUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = dlUrl
      a.download = `图文合成-${Date.now()}.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(dlUrl), 500)
    } finally {
      URL.revokeObjectURL(svgUrl)
    }
  }

  function exportEditableSvg() {
    const svgText = renderLayersToSvg(layers, width, height, imageUrl)
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `可编辑矢量分层-${Date.now()}.svg`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 500)
  }

  const displayScale = stageWidthPx / Math.max(256, width || 1024)

  return (
    <div
      ref={stageRef}
      className={`wysiwyg-layer-overlay ${layers.length > 0 ? 'has-layers' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setSelectedId(null)
          setEditingId(null)
        }
      }}
    >
      <div className="wysiwyg-floating-pillbar" onClick={(e) => e.stopPropagation()}>
        <button type="button" disabled={busy} onClick={() => addTextLayer('heading')} title="在画面上叠加可自由拖拽、选字体的高清矢量文字">
          + 叠加文字
        </button>
        <button type="button" disabled={busy} onClick={() => addTextLayer('badge')} title="在画面上叠加促销/品牌胶囊贴纸">
          + 标签贴纸
        </button>
        {layers.length > 0 && (
          <>
            <span className="pill-sep" aria-hidden="true" />
            <button type="button" onClick={exportCompositedPng}>导出合成图</button>
            <button type="button" onClick={exportEditableSvg}>导出 SVG</button>
          </>
        )}
      </div>

      {selectedLayer && (
        <div className="wysiwyg-floating-inspector" onClick={(e) => e.stopPropagation()}>
          <select
            aria-label="字体选择"
            value={selectedLayer.fontId || 'sans'}
            onChange={(e) => updateLayer(selectedLayer.id, { fontId: e.target.value })}
          >
            {LAYER_FONT_PRESETS.map((f) => (
              <option key={f.id} value={f.id}>{f.label}</option>
            ))}
          </select>

          <label title="字号大小">
            <span>字号</span>
            <input
              type="number"
              min={14}
              max={160}
              value={selectedLayer.fontSize || 44}
              onChange={(e) => updateLayer(selectedLayer.id, { fontSize: Number(e.target.value) || 36 })}
            />
          </label>

          <label title="文字颜色">
            <span>颜色</span>
            <input
              type="color"
              value={selectedLayer.color?.startsWith('#') ? selectedLayer.color : '#FFFFFF'}
              onChange={(e) => updateLayer(selectedLayer.id, { color: e.target.value })}
            />
          </label>

          <button
            type="button"
            aria-pressed={Boolean(selectedLayer.strokeColor)}
            className={selectedLayer.strokeColor ? 'active-chip' : ''}
            onClick={() => updateLayer(selectedLayer.id, {
              strokeColor: selectedLayer.strokeColor ? '' : (selectedLayer.color === '#18181B' ? '#FFFFFF' : '#18181B'),
            })}
            title="开启反差描边，深色头发或复杂背景上文字依然清晰锐利"
          >
            描边
          </button>

          <button
            type="button"
            aria-pressed={Boolean(selectedLayer.bgColor)}
            className={selectedLayer.bgColor ? 'active-chip' : ''}
            onClick={() => updateLayer(selectedLayer.id, {
              bgColor: selectedLayer.bgColor ? '' : 'rgba(20, 22, 27, 0.76)',
              color: selectedLayer.bgColor ? selectedLayer.color : '#FFFFFF',
            })}
            title="切换半透明暗色底衬胶囊"
          >
            底衬
          </button>

          <button type="button" className="danger-chip" onClick={() => removeLayer(selectedLayer.id)}>
            删除
          </button>
        </div>
      )}

      {layers.filter((l) => l.visible !== false).map((layer) => {
        const scaledPx = Math.max(13, Math.round((layer.fontSize || 40) * displayScale))
        const textShadowCss = [
          layer.strokeColor
            ? `-1.5px -1.5px 0 ${layer.strokeColor}, 1.5px -1.5px 0 ${layer.strokeColor}, -1.5px 1.5px 0 ${layer.strokeColor}, 1.5px 1.5px 0 ${layer.strokeColor}`
            : '',
          layer.shadow !== false ? '0 2px 8px rgba(0,0,0,0.42)' : '',
        ].filter(Boolean).join(', ')

        return (
          <div
            key={layer.id}
            className={`wysiwyg-layer-node ${selectedId === layer.id ? 'selected' : ''}`}
            style={{
              left: `${(layer.x ?? 0.08) * 100}%`,
              top: `${(layer.y ?? 0.14) * 100}%`,
              color: layer.color || '#FFFFFF',
              fontFamily: resolveLayerFontFamily(layer.fontId),
              background: layer.bgColor || 'transparent',
              fontSize: `${scaledPx}px`,
              fontWeight: layer.fontWeight || 700,
              padding: layer.bgColor ? '4px 12px' : '2px 4px',
              borderRadius: layer.type === 'badge' ? '999px' : '8px',
              textShadow: layer.bgColor ? 'none' : textShadowCss,
            }}
            onClick={(e) => { e.stopPropagation(); setSelectedId(layer.id) }}
            onPointerDown={(e) => startDrag(e, layer)}
            onPointerMove={moveDrag}
            onPointerUp={stopDrag}
            onDoubleClick={(e) => { e.stopPropagation(); setEditingId(layer.id) }}
          >
            {editingId === layer.id ? (
              <input
                autoFocus
                type="text"
                className="wysiwyg-inline-input"
                value={layer.text}
                onChange={(e) => updateLayer(layer.id, { text: e.target.value })}
                onBlur={() => setEditingId(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') setEditingId(null)
                }}
              />
            ) : (
              <span>{layer.text}</span>
            )}
          </div>
        )
      })}
    </div>
  )
}
