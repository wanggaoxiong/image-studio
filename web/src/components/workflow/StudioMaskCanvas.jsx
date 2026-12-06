import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildMaskRgbaBuffers,
  clearMaskStack,
  createMaskStack,
  invertMaskStack,
  pushMaskCommand,
  rasterizeMaskCommands,
  redoMaskCommand,
  undoMaskCommand,
} from '../../../shared/mask-geometry.mjs'

// Unified Professional Mask + Spatial Pin ("指哪儿改哪儿") Canvas.
// Uses resolution-independent vector commands [0..1] for 0ms Undo/Redo and lazy PNG synthesis.
export default function StudioMaskCanvas({
  imageUrl,
  imageName,
  sourceKind = 'ai', // 'ai' -> defaults to model-full; 'photo' -> defaults to pixel-lock
  value,
  pins = [],
  onPinsChange,
  onInsertPinToken,
  onChange,
  disabled = false,
}) {
  const viewportRef = useRef(null)
  const stageRef = useRef(null)
  const previewCanvasRef = useRef(null)
  const drawingRef = useRef(null)
  const spacePressedRef = useRef(false)

  const [naturalSize, setNaturalSize] = useState({ width: 1024, height: 1024 })
  const [tool, setTool] = useState('pin') // 'pin' | 'brush' | 'eraser' | 'rect' | 'lasso'
  const [brushPx, setBrushPx] = useState(36)
  const [previewMode, setPreviewMode] = useState('tint') // 'tint' | 'alpha'
  const [holdingCompare, setHoldingCompare] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [cursorPos, setCursorPos] = useState(null)
  const [draftShape, setDraftShape] = useState(null)

  const stack = useMemo(() => {
    const defaultFusion = sourceKind === 'photo' ? 'pixel-lock' : 'model-full'
    return createMaskStack({
      fusionMode: defaultFusion,
      ...value?.vectorStack,
    })
  }, [sourceKind, value?.vectorStack])

  useEffect(() => {
    if (!imageUrl) return
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (!cancelled) setNaturalSize({ width: img.naturalWidth || 1024, height: img.naturalHeight || 1024 })
    }
    img.src = imageUrl
    return () => { cancelled = true }
  }, [imageUrl])

  // Synthesize feathered/expanded PNG mask & preview overlay on lightweight working resolution (<=1024px) for display,
  // and full resolution for API submission.
  const syncMaskOutputs = useCallback((nextStack, nextPins = pins) => {
    const workScale = Math.min(1, 768 / Math.max(naturalSize.width, naturalSize.height))
    const w = Math.max(1, Math.round(naturalSize.width * workScale))
    const h = Math.max(1, Math.round(naturalSize.height * workScale))

    // Combine explicit mask commands + soft discs around spatial pins!
    const pinCommands = (nextPins || []).map((pin) => ({
      type: 'stroke',
      mode: 'add',
      radiusNorm: pin.radiusNorm || 0.055,
      points: [{ x: pin.x, y: pin.y }],
    }))
    const allCommands = [...pinCommands, ...nextStack.commands]

    const { alpha, hasSelection, selectedRatio } = rasterizeMaskCommands(w, h, allCommands, {
      expandPx: Math.round(nextStack.expandPx * workScale),
      featherPx: Math.round(nextStack.featherPx * workScale),
    })

    const { apiMaskRgba, previewRgba } = buildMaskRgbaBuffers(
      alpha,
      w,
      h,
      holdingCompare ? 'compare' : previewMode,
    )

    if (previewCanvasRef.current) {
      previewCanvasRef.current.width = w
      previewCanvasRef.current.height = h
      const ctx = previewCanvasRef.current.getContext('2d')
      ctx.putImageData(new ImageData(previewRgba, w, h), 0, 0)
    }

    let maskDataUrl = ''
    let overlayDataUrl = ''
    if (hasSelection) {
      const apiCanvas = document.createElement('canvas')
      apiCanvas.width = w
      apiCanvas.height = h
      apiCanvas.getContext('2d').putImageData(new ImageData(apiMaskRgba, w, h), 0, 0)
      maskDataUrl = apiCanvas.toDataURL('image/png')
      if (previewCanvasRef.current) {
        overlayDataUrl = previewCanvasRef.current.toDataURL('image/png')
      }
    }

    onChange?.({
      touched: hasSelection,
      selectedRatio,
      maskDataUrl,
      overlayDataUrl,
      fusionMode: nextStack.fusionMode,
      vectorStack: nextStack,
    })
  }, [holdingCompare, naturalSize.height, naturalSize.width, onChange, pins, previewMode])

  // Re-render preview canvas whenever previewMode, holdingCompare, or naturalSize updates.
  useEffect(() => {
    const workScale = Math.min(1, 768 / Math.max(naturalSize.width, naturalSize.height))
    const w = Math.max(1, Math.round(naturalSize.width * workScale))
    const h = Math.max(1, Math.round(naturalSize.height * workScale))
    const pinCommands = (pins || []).map((pin) => ({
      type: 'stroke',
      mode: 'add',
      radiusNorm: pin.radiusNorm || 0.055,
      points: [{ x: pin.x, y: pin.y }],
    }))
    const { alpha } = rasterizeMaskCommands(w, h, [...pinCommands, ...stack.commands], {
      expandPx: Math.round(stack.expandPx * workScale),
      featherPx: Math.round(stack.featherPx * workScale),
    })
    const { previewRgba } = buildMaskRgbaBuffers(alpha, w, h, holdingCompare ? 'compare' : previewMode)
    if (previewCanvasRef.current) {
      previewCanvasRef.current.width = w
      previewCanvasRef.current.height = h
      previewCanvasRef.current.getContext('2d').putImageData(new ImageData(previewRgba, w, h), 0, 0)
    }
  }, [holdingCompare, naturalSize, pins, previewMode, stack])

  // Keyboard shortcuts: `[` / `]` brush size, Spacebar pan, Cmd+Z / Cmd+Shift+Z vector undo/redo
  useEffect(() => {
    const down = (e) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable) return
      if (e.code === 'Space') { spacePressedRef.current = true }
      if (e.key === '[') setBrushPx((v) => Math.max(6, v - 6))
      if (e.key === ']') setBrushPx((v) => Math.min(180, v + 6))
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !disabled) {
        if (stack.commands.length || stack.redoStack.length) {
          e.preventDefault()
          const next = e.shiftKey ? redoMaskCommand(stack) : undoMaskCommand(stack)
          syncMaskOutputs(next)
        }
      }
    }
    const up = (e) => {
      if (e.code === 'Space') spacePressedRef.current = false
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [disabled, stack, syncMaskOutputs])

  function getNormalizedPoint(event) {
    const el = stageRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
      localX: event.clientX - rect.left,
      localY: event.clientY - rect.top,
      stageW: rect.width,
    }
  }

  function handlePointerDown(event) {
    if (disabled) return
    if (spacePressedRef.current || event.button === 1) {
      drawingRef.current = { kind: 'pan', startX: event.clientX - pan.x, startY: event.clientY - pan.y }
      event.currentTarget.setPointerCapture?.(event.pointerId)
      return
    }
    const pt = getNormalizedPoint(event)
    if (!pt) return

    if (tool === 'pin') {
      const nextIndex = (pins?.length || 0) + 1
      const nextPins = [
        ...(pins || []),
        { id: crypto.randomUUID(), index: nextIndex, x: pt.x, y: pt.y, radiusNorm: 0.055 },
      ]
      onPinsChange?.(nextPins)
      onInsertPinToken?.(`@位置${nextIndex}`)
      syncMaskOutputs(stack, nextPins)
      return
    }

    event.currentTarget.setPointerCapture?.(event.pointerId)
    if (tool === 'brush' || tool === 'eraser') {
      const radiusNorm = (brushPx / 2) / Math.max(naturalSize.width, naturalSize.height)
      const stroke = {
        type: 'stroke',
        mode: tool === 'eraser' ? 'erase' : 'add',
        radiusNorm,
        points: [{ x: pt.x, y: pt.y }],
      }
      drawingRef.current = { kind: 'stroke', stroke }
      setDraftShape(stroke)
    } else if (tool === 'rect') {
      const rect = { type: 'rect', mode: 'add', startX: pt.x, startY: pt.y, x: pt.x, y: pt.y, w: 0, h: 0 }
      drawingRef.current = { kind: 'rect', rect }
      setDraftShape(rect)
    } else if (tool === 'lasso') {
      const lasso = { type: 'lasso', mode: 'add', points: [{ x: pt.x, y: pt.y }] }
      drawingRef.current = { kind: 'lasso', lasso }
      setDraftShape(lasso)
    }
  }

  function handlePointerMove(event) {
    const pt = getNormalizedPoint(event)
    if (pt) setCursorPos({ x: pt.localX, y: pt.localY, stageW: pt.stageW })
    if (!drawingRef.current) return

    if (drawingRef.current.kind === 'pan') {
      setPan({
        x: event.clientX - drawingRef.current.startX,
        y: event.clientY - drawingRef.current.startY,
      })
      return
    }
    if (!pt) return

    if (drawingRef.current.kind === 'stroke') {
      drawingRef.current.stroke.points.push({ x: pt.x, y: pt.y })
      setDraftShape({ ...drawingRef.current.stroke, points: [...drawingRef.current.stroke.points] })
    } else if (drawingRef.current.kind === 'rect') {
      const r = drawingRef.current.rect
      const next = {
        ...r,
        x: Math.min(r.startX, pt.x),
        y: Math.min(r.startY, pt.y),
        w: Math.abs(pt.x - r.startX),
        h: Math.abs(pt.y - r.startY),
      }
      drawingRef.current.rect = next
      setDraftShape(next)
    } else if (drawingRef.current.kind === 'lasso') {
      drawingRef.current.lasso.points.push({ x: pt.x, y: pt.y })
      setDraftShape({ ...drawingRef.current.lasso, points: [...drawingRef.current.lasso.points] })
    }
  }

  function handlePointerUp() {
    const active = drawingRef.current
    drawingRef.current = null
    setDraftShape(null)
    if (!active || active.kind === 'pan') return

    if (active.kind === 'stroke') {
      syncMaskOutputs(pushMaskCommand(stack, active.stroke))
    } else if (active.kind === 'rect' && active.rect.w > 0.008 && active.rect.h > 0.008) {
      const { x, y, w, h, mode } = active.rect
      syncMaskOutputs(pushMaskCommand(stack, { type: 'rect', mode, x, y, w, h }))
    } else if (active.kind === 'lasso' && active.lasso.points.length >= 3) {
      syncMaskOutputs(pushMaskCommand(stack, active.lasso))
    }
  }

  function handleWheel(event) {
    if (!event.ctrlKey && !event.metaKey && Math.abs(event.deltaY) < 8) return
    event.preventDefault()
    const factor = event.deltaY < 0 ? 1.14 : 0.88
    setZoom((z) => Math.max(0.25, Math.min(8, Number((z * factor).toFixed(2)))))
  }

  const removePin = (pinId) => {
    const nextPins = (pins || [])
      .filter((p) => p.id !== pinId)
      .map((p, idx) => ({ ...p, index: idx + 1 }))
    onPinsChange?.(nextPins)
    syncMaskOutputs(stack, nextPins)
  }

  const cursorRadiusPx = cursorPos
    ? Math.max(4, ((brushPx / Math.max(naturalSize.width, naturalSize.height)) * cursorPos.stageW) / 2)
    : 12

  return (
    <div className="studio-mask-shell">
      <div className="studio-mask-toolbar" role="toolbar" aria-label="蒙版与指哪改哪工具栏">
        <div className="studio-mask-tools">
          {[
            ['pin', '点选'],
            ['brush', '画笔'],
            ['eraser', '橡皮'],
            ['rect', '框选'],
            ['lasso', '套索'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              disabled={disabled}
              aria-pressed={tool === id}
              onClick={() => setTool(id)}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            disabled={disabled}
            onClick={() => syncMaskOutputs(invertMaskStack(stack))}
            title="反转已选与保护区域"
          >
            反选
          </button>
          <button
            type="button"
            disabled={disabled || (!stack.commands.length && !(pins?.length))}
            onClick={() => { onPinsChange?.([]); syncMaskOutputs(clearMaskStack(stack), []) }}
          >
            清空
          </button>
        </div>

        <div className="studio-mask-viewbar">
          <button type="button" disabled={disabled || !stack.commands.length} onClick={() => syncMaskOutputs(undoMaskCommand(stack))} title="撤销笔触 (⌘Z)">↶</button>
          <button type="button" disabled={disabled || !stack.redoStack.length} onClick={() => syncMaskOutputs(redoMaskCommand(stack))} title="重做笔触 (⌘⇧Z)">↷</button>
          <button type="button" aria-pressed={previewMode === 'alpha'} onClick={() => setPreviewMode((m) => (m === 'tint' ? 'alpha' : 'tint'))}>
            {previewMode === 'alpha' ? '黑白 Alpha' : '红膜视图'}
          </button>
          <button
            type="button"
            onPointerDown={() => setHoldingCompare(true)}
            onPointerUp={() => setHoldingCompare(false)}
            onPointerLeave={() => setHoldingCompare(false)}
          >
            按住看原图
          </button>
          <button type="button" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }) }}>
            {Math.round(zoom * 100)}% · 复位
          </button>
        </div>
      </div>

      <div className="studio-mask-params">
        {(tool === 'brush' || tool === 'eraser') && (
          <label>
            画笔 {brushPx}px
            <input type="range" min={6} max={180} value={brushPx} onChange={(e) => setBrushPx(Number(e.target.value))} />
          </label>
        )}
        <label>
          羽化 {stack.featherPx}px
          <input
            type="range"
            min={0}
            max={64}
            value={stack.featherPx}
            onChange={(e) => syncMaskOutputs({ ...stack, featherPx: Number(e.target.value) })}
          />
        </label>
        <label>
          外扩 {stack.expandPx > 0 ? `+${stack.expandPx}` : stack.expandPx}px
          <input
            type="range"
            min={-32}
            max={64}
            value={stack.expandPx}
            onChange={(e) => syncMaskOutputs({ ...stack, expandPx: Number(e.target.value) })}
          />
        </label>
        <label className="studio-fusion-select">
          融合策略
          <select
            aria-label="精修融合策略"
            value={stack.fusionMode}
            onChange={(e) => syncMaskOutputs({ ...stack, fusionMode: e.target.value })}
          >
            <option value="model-full">语境光影融合（适合文生图/改构图）</option>
            <option value="pixel-lock">非选区像素锁死（适合实拍商品修瑕）</option>
          </select>
        </label>
      </div>

      {pins?.length > 0 && (
        <div className="spatial-pin-strip" aria-label="空间锚点列表">
          {pins.map((pin) => (
            <span key={pin.id} className="spatial-pin-chip">
              <button type="button" onClick={() => onInsertPinToken?.(`@位置${pin.index}`)}>
                📍 @位置{pin.index}
              </button>
              <button type="button" aria-label={`移除位置 ${pin.index}`} onClick={() => removePin(pin.id)}>×</button>
            </span>
          ))}
        </div>
      )}

      <div
        ref={viewportRef}
        className="studio-mask-viewport dark-canvas-well"
        onWheel={handleWheel}
      >
        <div
          ref={stageRef}
          className={`studio-mask-stage tool-${tool}`}
          style={{
            aspectRatio: `${naturalSize.width} / ${naturalSize.height}`,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => setCursorPos(null)}
        >
          <img className="studio-mask-base" src={imageUrl} alt={imageName || '精修画布底图'} draggable={false} />
          <canvas ref={previewCanvasRef} className="studio-mask-overlay" />

          <svg className="studio-mask-vector-hud" viewBox="0 0 1000 1000" preserveAspectRatio="none">
            {draftShape?.type === 'rect' && (
              <rect
                x={draftShape.x * 1000}
                y={draftShape.y * 1000}
                width={draftShape.w * 1000}
                height={draftShape.h * 1000}
                fill="rgba(255,90,54,0.22)"
                stroke="#FF5A36"
                strokeWidth="3"
                strokeDasharray="8 6"
              />
            )}
            {draftShape?.type === 'lasso' && draftShape.points.length > 1 && (
              <polygon
                points={draftShape.points.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ')}
                fill="rgba(255,90,54,0.2)"
                stroke="#FF5A36"
                strokeWidth="3"
              />
            )}
            {draftShape?.type === 'stroke' && draftShape.points.length > 1 && (
              <polyline
                points={draftShape.points.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ')}
                fill="none"
                stroke={draftShape.mode === 'erase' ? '#38BDF8' : 'rgba(255,90,54,0.75)'}
                strokeWidth={Math.max(4, draftShape.radiusNorm * 2000)}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </svg>

          {(pins || []).map((pin) => (
            <button
              key={pin.id}
              type="button"
              className="spatial-pin-marker"
              style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onInsertPinToken?.(`@位置${pin.index}`)}
              title={`点击在提示词插入 @位置${pin.index}`}
            >
              {pin.index}
            </button>
          ))}

          {cursorPos && (tool === 'brush' || tool === 'eraser') && (
            <span
              className="brush-cursor-ring"
              style={{
                left: `${cursorPos.x}px`,
                top: `${cursorPos.y}px`,
                width: `${cursorRadiusPx * 2}px`,
                height: `${cursorRadiusPx * 2}px`,
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
