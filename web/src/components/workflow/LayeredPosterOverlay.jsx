import React, { useRef, useState } from 'react'
import { renderLayersToSvg } from '../../../shared/layered-canvas.mjs'

// Interactive Vector Text & Brand Badge Overlay for Hybrid Layered Studio.
// Drag to reposition, double-click to edit copywriting at $0 / 0ms without re-generating pixels!
export default function LayeredPosterOverlay({
  imageUrl,
  width = 1024,
  height = 1024,
  layers = [],
  onChange,
  onEraseBakedText,
  busy = false,
}) {
  const stageRef = useRef(null)
  const dragRef = useRef(null)
  const [selectedId, setSelectedId] = useState(null)
  const [editingId, setEditingId] = useState(null)

  const selectedLayer = layers.find((l) => l.id === selectedId) || null

  function updateLayer(id, patch) {
    onChange?.(layers.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  function addTextLayer(kind = 'heading') {
    const id = `lyr_${Date.now().toString(36)}`
    const next = {
      id,
      type: kind,
      text: kind === 'badge' ? 'NEW · 精选' : '双击编辑标题文案',
      x: 0.1,
      y: 0.14 + (layers.length % 5) * 0.1,
      fontSize: kind === 'badge' ? 22 : 44,
      fontWeight: 700,
      color: kind === 'badge' ? '#FFF8F2' : '#18181B',
      bgColor: kind === 'badge' ? '#B35D2F' : '',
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
    if (!rect) return
    dragRef.current = {
      id: layer.id,
      originX: layer.x,
      originY: layer.y,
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
      x: Math.max(0.01, Math.min(0.92, Number((active.originX + dx).toFixed(4)))),
      y: Math.max(0.02, Math.min(0.92, Number((active.originY + dy).toFixed(4)))),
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
      a.download = `Image-Studio-图文合成-${Date.now()}.png`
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
    a.download = `Image-Studio-可编辑分层-${Date.now()}.svg`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 500)
  }

  return (
    <div className="layered-studio-bar">
      <div className="layered-studio-controls">
        <button type="button" disabled={busy} onClick={() => addTextLayer('heading')}>+ 标题文字层</button>
        <button type="button" disabled={busy} onClick={() => addTextLayer('badge')}>+ 标签胶囊层</button>
        {onEraseBakedText && (
          <button
            type="button"
            disabled={busy}
            onClick={onEraseBakedText}
            title="先在精修模式圈住原图旧字，一键擦除还原背景并替换为可编辑矢量文字层"
          >
            🧹 擦除选区旧字换层
          </button>
        )}
        {layers.length > 0 && (
          <>
            <button type="button" onClick={exportCompositedPng}>导出合并 PNG</button>
            <button type="button" onClick={exportEditableSvg}>导出分层 SVG</button>
          </>
        )}
      </div>

      {selectedLayer && (
        <div className="layered-inspector">
          <input
            type="text"
            aria-label="当前图层文字"
            value={selectedLayer.text}
            onChange={(e) => updateLayer(selectedLayer.id, { text: e.target.value })}
          />
          <label>
            字号
            <input
              type="number"
              min={12}
              max={160}
              value={selectedLayer.fontSize || 36}
              onChange={(e) => updateLayer(selectedLayer.id, { fontSize: Number(e.target.value) || 32 })}
            />
          </label>
          <label>
            字色
            <input
              type="color"
              value={selectedLayer.color?.startsWith('#') ? selectedLayer.color : '#18181B'}
              onChange={(e) => updateLayer(selectedLayer.id, { color: e.target.value })}
            />
          </label>
          <button type="button" className="toolbar-link danger" onClick={() => removeLayer(selectedLayer.id)}>
            删除图层
          </button>
        </div>
      )}

      {layers.length > 0 && (
        <div
          ref={stageRef}
          className="layered-vector-canvas"
          onClick={() => { setSelectedId(null); setEditingId(null) }}
        >
          {layers.filter((l) => l.visible !== false).map((layer) => (
            <div
              key={layer.id}
              className={`vector-layer-node ${selectedId === layer.id ? 'selected' : ''}`}
              style={{
                left: `${(layer.x || 0.08) * 100}%`,
                top: `${(layer.y || 0.16) * 100}%`,
                color: layer.color || '#18181B',
                background: layer.bgColor || 'transparent',
                fontSize: `${Math.max(12, Math.round((layer.fontSize || 32) * 0.48))}px`,
                fontWeight: layer.fontWeight || 700,
                padding: layer.bgColor ? '4px 12px' : '2px 4px',
                borderRadius: layer.type === 'badge' ? '999px' : '6px',
              }}
              onPointerDown={(e) => startDrag(e, layer)}
              onPointerMove={moveDrag}
              onPointerUp={stopDrag}
              onDoubleClick={(e) => { e.stopPropagation(); setEditingId(layer.id) }}
            >
              {editingId === layer.id ? (
                <input
                  autoFocus
                  type="text"
                  value={layer.text}
                  onChange={(e) => updateLayer(layer.id, { text: e.target.value })}
                  onBlur={() => setEditingId(null)}
                  onKeyDown={(e) => { if (e.key === 'Enter') setEditingId(null) }}
                />
              ) : (
                <span>{layer.text}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
