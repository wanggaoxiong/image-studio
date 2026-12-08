import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  analyzeNegativeSpaceZones,
  compileLayeredSceneSpec,
  drawLayersOnCanvas2d,
  LAYER_FONT_PRESETS,
  renderLayersToSvg,
  resolveLayerFontFamily,
} from '../../../shared/layered-canvas.mjs'

// True 1:1 WYSIWYG Designer Vector Typography & Badge Overlay directly over the artwork image!
// Supports multiline, textAlign, letterSpacing, lineHeight, vertical CJK writingMode, rotation, opacity,
// magnetic center snap guides, 0ms undo/redo, and $0 negative-space WCAG auto-layout.
export default function LayeredPosterOverlay({
  imageUrl,
  width = 1024,
  height = 1024,
  layers = [],
  promptHint = '',
  brandName = 'Image Studio',
  compactMobile = false,
  onChange,
  onOpenMaterialImprint,
  busy = false,
}) {
  const stageRef = useRef(null)
  const dragRef = useRef(null)
  const undoStackRef = useRef([])
  const redoStackRef = useRef([])
  const [selectedId, setSelectedId] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [snapGuide, setSnapGuide] = useState({ x: false, y: false })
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

  const commitLayers = useCallback((nextLayers, recordHistory = true) => {
    if (recordHistory) {
      undoStackRef.current = [...undoStackRef.current.slice(-29), layers]
      redoStackRef.current = []
    }
    onChange?.(nextLayers)
  }, [layers, onChange])

  const handleUndo = useCallback(() => {
    if (!undoStackRef.current.length) return
    const prev = undoStackRef.current[undoStackRef.current.length - 1]
    undoStackRef.current = undoStackRef.current.slice(0, -1)
    redoStackRef.current = [...redoStackRef.current, layers]
    onChange?.(prev)
  }, [layers, onChange])

  const handleRedo = useCallback(() => {
    if (!redoStackRef.current.length) return
    const next = redoStackRef.current[redoStackRef.current.length - 1]
    redoStackRef.current = redoStackRef.current.slice(0, -1)
    undoStackRef.current = [...undoStackRef.current, layers]
    onChange?.(next)
  }, [layers, onChange])

  useEffect(() => {
    if (!selectedId || editingId) return
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && selectedId && !editingId) {
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return
        e.preventDefault()
        commitLayers(layers.filter((l) => l.id !== selectedId))
        setSelectedId(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [commitLayers, editingId, handleRedo, handleUndo, layers, selectedId])

  function updateLayer(id, patch, recordHistory = true) {
    commitLayers(layers.map((item) => (item.id === id ? { ...item, ...patch } : item)), recordHistory)
  }

  function addTextLayer(kind = 'heading') {
    const id = `lyr_${Date.now().toString(36)}`
    const next = {
      id,
      type: kind,
      fontId: kind === 'heading' ? 'heavy' : 'sans',
      text: kind === 'badge' ? 'NEW · 新品首发' : '双击输入标题文案\n支持回车多行排版',
      x: 0.08,
      y: 0.12 + (layers.length % 5) * 0.11,
      fontSize: kind === 'badge' ? 24 : 46,
      fontWeight: kind === 'badge' ? 700 : 800,
      textAlign: 'left',
      letterSpacing: kind === 'badge' ? 1 : 0.5,
      lineHeight: 1.28,
      writingMode: 'horizontal',
      rotation: 0,
      opacity: 1,
      color: '#FFFFFF',
      strokeColor: kind === 'badge' ? '' : '#18181B',
      bgColor: kind === 'badge' ? 'rgba(24, 26, 32, 0.82)' : '',
      shadow: true,
      visible: true,
    }
    commitLayers([...layers, next])
    setSelectedId(id)
    setEditingId(id)
  }

  function duplicateLayer(layer) {
    if (!layer) return
    const id = `lyr_${Date.now().toString(36)}`
    const copy = {
      ...layer,
      id,
      x: Math.min(0.90, Number(((layer.x ?? 0.08) + 0.03).toFixed(4))),
      y: Math.min(0.90, Number(((layer.y ?? 0.14) + 0.04).toFixed(4))),
    }
    commitLayers([...layers, copy])
    setSelectedId(id)
  }

  function reorderLayer(id, dir = 1) {
    const idx = layers.findIndex((l) => l.id === id)
    if (idx < 0) return
    const target = idx + dir
    if (target < 0 || target >= layers.length) return
    const copy = [...layers]
    const [picked] = copy.splice(idx, 1)
    copy.splice(target, 0, picked)
    commitLayers(copy)
  }

  function removeLayer(id) {
    commitLayers(layers.filter((l) => l.id !== id))
    if (selectedId === id) setSelectedId(null)
  }

  async function handleSmartAutoLayout() {
    if (!imageUrl || busy) return
    let analysis = null
    try {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.src = imageUrl
      await img.decode()
      const grid = 48
      const c = document.createElement('canvas')
      c.width = grid
      c.height = grid
      const ctx = c.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(img, 0, 0, grid, grid)
      const data = ctx.getImageData(0, 0, grid, grid).data
      analysis = analyzeNegativeSpaceZones(data, grid, grid)
    } catch {
      analysis = analyzeNegativeSpaceZones(null, 48, 48)
    }

    const spec = compileLayeredSceneSpec({
      prompt: promptHint,
      size: `${width}x${height}`,
      brandName,
      placement: analysis.placement,
      contrastPalette: analysis.palette,
    })
    commitLayers(spec.layers)
    setSelectedId(spec.layers[1]?.id || spec.layers[0]?.id || null)
  }

  function startDrag(event, layer) {
    if (editingId === layer.id || busy) return
    event.stopPropagation()
    setSelectedId(layer.id)
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || !rect.width || !rect.height) return
    undoStackRef.current = [...undoStackRef.current.slice(-29), layers]
    redoStackRef.current = []
    dragRef.current = {
      id: layer.id,
      originX: layer.x ?? 0.08,
      originY: layer.y ?? 0.12,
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
    let nextX = Math.max(0.01, Math.min(0.95, active.originX + dx))
    let nextY = Math.max(0.02, Math.min(0.94, active.originY + dy))
    const snapX = Math.abs(nextX - 0.5) < 0.016
    const snapY = Math.abs(nextY - 0.5) < 0.016
    if (snapX) nextX = 0.5
    if (snapY) nextY = 0.5
    setSnapGuide({ x: snapX, y: snapY })
    updateLayer(active.id, {
      x: Number(nextX.toFixed(4)),
      y: Number(nextY.toFixed(4)),
    }, false)
  }

  function stopDrag() {
    dragRef.current = null
    setSnapGuide({ x: false, y: false })
  }

  async function exportCompositedPng() {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = imageUrl
    await img.decode()
    const w = img.naturalWidth || width
    const h = img.naturalHeight || height
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, w, h)
    drawLayersOnCanvas2d(ctx, layers, w, h)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    const dlUrl = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = dlUrl
    a.download = `图文合成-${Date.now()}.png`
    a.click()
    setTimeout(() => URL.revokeObjectURL(dlUrl), 500)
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
      className={`wysiwyg-layer-overlay ${layers.length > 0 ? 'has-layers' : ''} ${compactMobile ? 'is-mobile-overlay' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setSelectedId(null)
          setEditingId(null)
          setAdvancedOpen(false)
        }
      }}
    >
      {snapGuide.x && <span className="wysiwyg-snap-line vertical" aria-hidden="true" />}
      {snapGuide.y && <span className="wysiwyg-snap-line horizontal" aria-hidden="true" />}

      <div className="wysiwyg-floating-pillbar" onClick={(e) => e.stopPropagation()}>
        <button type="button" disabled={busy} onClick={() => addTextLayer('heading')} title="叠加可多行编辑、旋转与调字距的矢量文字（0算力）">
          + 文字
        </button>
        <button type="button" disabled={busy} onClick={() => addTextLayer('badge')} title="叠加胶囊角标贴纸">
          + 标签
        </button>
        <button type="button" disabled={busy} onClick={handleSmartAutoLayout} title="自动分析画面留白区并生成高对比海报配文排版（0算力）">
          ✦ 智能排版
        </button>
        {onOpenMaterialImprint && (
          <button type="button" disabled={busy} onClick={onOpenMaterialImprint} title="切换到局部材质印字，在器皿/包装/灯牌表面用 AI 融合印制真实曲面光影文字">
            {compactMobile ? '材质印字 →' : 'AI 材质印字 →'}
          </button>
        )}
        {layers.length > 0 && (
          <>
            <span className="pill-sep" aria-hidden="true" />
            {undoStackRef.current.length > 0 && (
              <button type="button" onClick={handleUndo} title="撤销上一步排版 (Cmd/Ctrl+Z)">↶</button>
            )}
            <button type="button" onClick={exportCompositedPng}>导出 PNG</button>
            {!compactMobile && <button type="button" onClick={exportEditableSvg}>SVG</button>}
          </>
        )}
      </div>

      {selectedLayer && (
        <div className="wysiwyg-floating-inspector" onClick={(e) => e.stopPropagation()}>
          <div className="wysiwyg-inspector-row">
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
                max={180}
                value={selectedLayer.fontSize || 44}
                onChange={(e) => updateLayer(selectedLayer.id, { fontSize: Number(e.target.value) || 36 })}
              />
            </label>

            <label title="文字颜色">
              <input
                type="color"
                aria-label="文字颜色"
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
            >
              描边
            </button>

            <button
              type="button"
              aria-pressed={Boolean(selectedLayer.bgColor)}
              className={selectedLayer.bgColor ? 'active-chip' : ''}
              onClick={() => updateLayer(selectedLayer.id, {
                bgColor: selectedLayer.bgColor ? '' : 'rgba(20, 22, 27, 0.78)',
                color: selectedLayer.bgColor ? selectedLayer.color : '#FFFFFF',
              })}
            >
              底衬
            </button>

            <button
              type="button"
              aria-expanded={advancedOpen}
              className={advancedOpen ? 'active-chip' : ''}
              onClick={() => setAdvancedOpen((v) => !v)}
              title="展开字距、对齐、竖排、旋转与图层顺序"
            >
              排版 ▾
            </button>

            <button type="button" onClick={() => setEditingId(selectedLayer.id)} title="修改文字内容">
              改字
            </button>

            <button type="button" className="danger-chip" onClick={() => removeLayer(selectedLayer.id)}>
              删除
            </button>
          </div>

          {advancedOpen && (
            <div className="wysiwyg-inspector-row wysiwyg-inspector-subrow">
              <select
                aria-label="字重"
                value={String(selectedLayer.fontWeight || 700)}
                onChange={(e) => updateLayer(selectedLayer.id, { fontWeight: Number(e.target.value) })}
              >
                <option value="400">常规</option>
                <option value="600">中粗</option>
                <option value="800">重黑</option>
              </select>

              <select
                aria-label="对齐方式"
                value={selectedLayer.textAlign || 'left'}
                onChange={(e) => updateLayer(selectedLayer.id, { textAlign: e.target.value })}
              >
                <option value="left">左对齐</option>
                <option value="center">居中</option>
                <option value="right">右对齐</option>
              </select>

              <button
                type="button"
                aria-pressed={selectedLayer.writingMode === 'vertical'}
                className={selectedLayer.writingMode === 'vertical' ? 'active-chip' : ''}
                onClick={() => updateLayer(selectedLayer.id, {
                  writingMode: selectedLayer.writingMode === 'vertical' ? 'horizontal' : 'vertical',
                })}
                title="横排 / 中式竖排切换"
              >
                {selectedLayer.writingMode === 'vertical' ? '竖排' : '横排'}
              </button>

              <label title="字间距">
                <span>字距</span>
                <input
                  type="number"
                  step="0.5"
                  min={-2}
                  max={24}
                  value={selectedLayer.letterSpacing ?? 0}
                  onChange={(e) => updateLayer(selectedLayer.id, { letterSpacing: Number(e.target.value) || 0 })}
                />
              </label>

              <label title="行高倍数">
                <span>行距</span>
                <input
                  type="number"
                  step="0.05"
                  min={0.9}
                  max={2.2}
                  value={selectedLayer.lineHeight ?? 1.28}
                  onChange={(e) => updateLayer(selectedLayer.id, { lineHeight: Number(e.target.value) || 1.28 })}
                />
              </label>

              <label title="旋转角度">
                <span>旋转°</span>
                <input
                  type="number"
                  step="2"
                  min={-180}
                  max={180}
                  value={selectedLayer.rotation ?? 0}
                  onChange={(e) => updateLayer(selectedLayer.id, { rotation: Number(e.target.value) || 0 })}
                />
              </label>

              <label title="不透明度">
                <span>透明</span>
                <input
                  type="number"
                  step="0.05"
                  min={0.2}
                  max={1}
                  value={selectedLayer.opacity ?? 1}
                  onChange={(e) => updateLayer(selectedLayer.id, { opacity: Number(e.target.value) || 1 })}
                />
              </label>

              <button type="button" onClick={() => updateLayer(selectedLayer.id, { x: 0.5, textAlign: 'center', rotation: 0 })} title="水平居中归正">
                居中
              </button>
              <button type="button" onClick={() => duplicateLayer(selectedLayer)} title="复制当前文字层">
                复制
              </button>
              <button type="button" onClick={() => reorderLayer(selectedLayer.id, 1)} title="上移一层">
                ↑
              </button>
            </div>
          )}
        </div>
      )}

      {layers.filter((l) => l.visible !== false).map((layer) => {
        const scaledPx = Math.max(12, Math.round((layer.fontSize || 40) * displayScale))
        const scaledSpacing = Number(((layer.letterSpacing || 0) * displayScale).toFixed(2))
        const align = layer.textAlign || 'left'
        const isVertical = layer.writingMode === 'vertical'
        const rotation = Number(layer.rotation) || 0
        const opacity = Math.max(0.15, Math.min(1, Number(layer.opacity ?? 1)))
        const anchorShift = !isVertical && align === 'center'
          ? 'translateX(-50%)'
          : !isVertical && align === 'right'
            ? 'translateX(-100%)'
            : ''
        const transformValue = [anchorShift, rotation ? `rotate(${rotation}deg)` : ''].filter(Boolean).join(' ')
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
              textAlign: align,
              letterSpacing: `${scaledSpacing}px`,
              lineHeight: layer.lineHeight || 1.28,
              writingMode: isVertical ? 'vertical-rl' : 'horizontal-tb',
              transform: transformValue || undefined,
              opacity,
              padding: layer.bgColor ? '4px 12px' : '2px 4px',
              borderRadius: layer.type === 'badge' && !String(layer.text || '').includes('\n') ? '999px' : '8px',
              textShadow: layer.bgColor ? 'none' : textShadowCss,
              whiteSpace: 'pre-wrap',
            }}
            onClick={(e) => { e.stopPropagation(); setSelectedId(layer.id) }}
            onPointerDown={(e) => startDrag(e, layer)}
            onPointerMove={moveDrag}
            onPointerUp={stopDrag}
            onPointerCancel={stopDrag}
            onDoubleClick={(e) => { e.stopPropagation(); setEditingId(layer.id) }}
          >
            {editingId === layer.id ? (
              <textarea
                autoFocus
                rows={Math.max(2, String(layer.text || '').split('\n').length)}
                className="wysiwyg-inline-input"
                value={layer.text}
                onChange={(e) => updateLayer(layer.id, { text: e.target.value }, false)}
                onBlur={() => setEditingId(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
                    e.preventDefault()
                    setEditingId(null)
                  }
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
