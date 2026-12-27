import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildMaskRgbaBuffers,
  buildPinSelectionCommands,
  clearMaskStack,
  createMaskStack,
  invertMaskStack,
  pushMaskCommand,
  rasterizeMaskCommands,
  redoMaskCommand,
  undoMaskCommand,
} from '../../../shared/mask-geometry.mjs'
import {
  evaluateInSceneTextGuardrail,
  IN_SCENE_FONT_STYLES,
  IN_SCENE_INK_COLORS,
  IN_SCENE_TEXT_MATERIALS,
  parseSmartImprintInput,
} from '../../../shared/layered-canvas.mjs'
import VoiceDraftCapsule, { useVoiceDictation } from './VoiceDraftCapsule.jsx'

/**
 * On-demand 1:1 PNG mask synthesizer — runs ONLY once when submitting refinement!
 * Strictly matches `(targetWidth, targetHeight)` pixel-for-pixel so 1536x1024 / 2K / 4K edits never fail size validation.
 */
export function synthesizeMaskPngDataUrl(vectorStack, pins = [], targetWidth = 1024, targetHeight = 1024, options = {}) {
  const stack = createMaskStack(vectorStack || {})
  const w = Math.max(1, Math.round(targetWidth || 1024))
  const h = Math.max(1, Math.round(targetHeight || 1024))
  const pinCommands = buildPinSelectionCommands(pins, {
    hasManualStrokes: stack.commands.length > 0,
    imprintTextLength: options.imprintTextLength || 0,
  })
  const { alpha, hasSelection } = rasterizeMaskCommands(w, h, [...pinCommands, ...stack.commands], {
    expandPx: Math.round(stack.expandPx),
    featherPx: Math.round(stack.featherPx),
  })
  if (!hasSelection) return ''
  const { apiMaskRgba } = buildMaskRgbaBuffers(alpha, w, h, 'tint')
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d').putImageData(new ImageData(apiMaskRgba, w, h), 0, 0)
  return canvas.toDataURL('image/png')
}

// Unified In-Canvas Refine Studio: Point-and-Edit (@位置N), Vector Brush/Eraser/Rect/Lasso,
// Live Brush Ring HUD, Collapsible Edge/Fusion Popover, and Docked Single-Prompt Command Bar.
export default function StudioMaskCanvas({
  imageUrl,
  imageName,
  sourceKind = 'ai',
  value,
  pins = [],
  onPinsChange,
  onChange,
  refineInstruction = '',
  onRefineInstructionChange,
  onSubmitRefine,
  quoteLabel = '',
  onEraseTextRefine,
  onImprintTextRefine,
  defaultIntentMode = 'inpaint',
  errorMessage = '',
  onClearError,
  onAddReferenceClick,
  referenceCount = 0,
  busy = false,
  disabled = false,
}) {
  const viewportRef = useRef(null)
  const stageRef = useRef(null)
  const previewCanvasRef = useRef(null)
  const instructionInputRef = useRef(null)
  const drawingRef = useRef(null)
  const spacePressedRef = useRef(false)

  const [naturalSize, setNaturalSize] = useState({ width: 1024, height: 1024 })
  const [tool, setTool] = useState(() => (defaultIntentMode === 'imprint_text' ? 'rect' : 'brush'))
  const [refineActionMode, setRefineActionMode] = useState(() => defaultIntentMode || 'inpaint') // 'inpaint' | 'imprint_text' | 'clean_erase'
  const [imprintText, setImprintText] = useState('')
  const [useLiteralRaw, setUseLiteralRaw] = useState(false)
  const [imprintMaterialId, setImprintMaterialId] = useState('silkscreen')
  const [imprintFontStyleId, setImprintFontStyleId] = useState('sans_minimal')
  const [imprintInkColorId, setImprintInkColorId] = useState('auto_contrast')
  const [replaceOldText, setReplaceOldText] = useState(true)

  useEffect(() => {
    if (defaultIntentMode) {
      setRefineActionMode(defaultIntentMode)
      if (defaultIntentMode === 'imprint_text' && !value?.touched && !pins?.length) {
        setTool('rect')
      }
    }
  }, [defaultIntentMode, pins?.length, value?.touched])

  const parsedImprint = useMemo(() => parseSmartImprintInput(imprintText), [imprintText])
  const effectiveImprintTarget = useLiteralRaw ? imprintText.trim() : parsedImprint.targetText
  const imprintGuardrail = useMemo(() => evaluateInSceneTextGuardrail(effectiveImprintTarget), [effectiveImprintTarget])
  const [brushPx, setBrushPx] = useState(44)
  const [previewMode, setPreviewMode] = useState('tint')
  const [holdingCompare, setHoldingCompare] = useState(false)
  const [edgePopoverOpen, setEdgePopoverOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [cursorPos, setCursorPos] = useState(null)
  const [draftShape, setDraftShape] = useState(null)

  const stack = useMemo(() => {
    const defaultFusion = sourceKind === 'photo' ? 'pixel-lock' : 'model-full'
    return createMaskStack({
      fusionMode: defaultFusion,
      ...(value?.vectorStack || {}),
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

  const appendPinTokenToInstruction = useCallback((token) => {
    if (!onRefineInstructionChange) return
    const curr = String(refineInstruction || '')
    if (!curr.includes(token)) {
      onRefineInstructionChange(`${curr ? `${curr.trimEnd()} ` : ''}${token} `)
    }
    requestAnimationFrame(() => instructionInputRef.current?.focus())
  }, [onRefineInstructionChange, refineInstruction])

  const voice = useVoiceDictation({
    disabled,
    onInsert: (spoken) => {
      if (refineActionMode === 'imprint_text') {
        const prev = String(imprintText || '')
        const next = prev.trim() ? `${prev.trimEnd()} ${spoken}` : spoken
        setImprintText(next)
        return {
          revert: () => setImprintText(prev),
          replace: (polished) => {
            if (polished) setImprintText(prev.trim() ? `${prev.trimEnd()} ${polished}` : polished)
          },
        }
      }
      const prev = String(refineInstruction || '')
      const next = prev.trim() ? `${prev.trimEnd()}，${spoken}` : spoken
      onRefineInstructionChange?.(next)
      return {
        revert: () => onRefineInstructionChange?.(prev),
        replace: (polished) => {
          if (polished) onRefineInstructionChange?.(prev.trim() ? `${prev.trimEnd()}，${polished}` : polished)
        },
      }
    },
  })

  // Render live raster preview on canvas (<2ms) and emit ONLY lightweight vector metadata (zero toDataURL!).
  const commitVectorState = useCallback((nextStack, nextPins = pins) => {
    const workScale = Math.min(1, 640 / Math.max(naturalSize.width, naturalSize.height))
    const w = Math.max(1, Math.round(naturalSize.width * workScale))
    const h = Math.max(1, Math.round(naturalSize.height * workScale))
    const pinCommands = buildPinSelectionCommands(nextPins, {
      hasManualStrokes: nextStack.commands.length > 0,
      imprintTextLength: refineActionMode === 'imprint_text' ? Math.max(4, [...effectiveImprintTarget].length) : 0,
    })
    const { hasSelection, selectedRatio } = rasterizeMaskCommands(w, h, [...pinCommands, ...nextStack.commands], {
      expandPx: Math.round(nextStack.expandPx * workScale),
      featherPx: Math.round(nextStack.featherPx * workScale),
    })

    onChange?.({
      touched: hasSelection,
      selectedRatio,
      naturalWidth: naturalSize.width,
      naturalHeight: naturalSize.height,
      fusionMode: nextStack.fusionMode,
      vectorStack: nextStack,
    })
  }, [effectiveImprintTarget, naturalSize.height, naturalSize.width, onChange, pins, refineActionMode])

  useEffect(() => {
    const workScale = Math.min(1, 640 / Math.max(naturalSize.width, naturalSize.height))
    const w = Math.max(1, Math.round(naturalSize.width * workScale))
    const h = Math.max(1, Math.round(naturalSize.height * workScale))
    const pinCommands = buildPinSelectionCommands(pins, {
      hasManualStrokes: stack.commands.length > 0,
      imprintTextLength: refineActionMode === 'imprint_text' ? Math.max(4, [...effectiveImprintTarget].length) : 0,
    })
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
  }, [effectiveImprintTarget, holdingCompare, naturalSize, pins, previewMode, refineActionMode, stack])

  useEffect(() => {
    const down = (e) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable) return
      if (e.code === 'Space') spacePressedRef.current = true
      if (e.key === '[') setBrushPx((v) => Math.max(8, v - 8))
      if (e.key === ']') setBrushPx((v) => Math.min(200, v + 8))
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !disabled) {
        if (stack.commands.length || stack.redoStack.length) {
          e.preventDefault()
          commitVectorState(e.shiftKey ? redoMaskCommand(stack) : undoMaskCommand(stack))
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
  }, [commitVectorState, disabled, stack])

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
        { id: crypto.randomUUID(), index: nextIndex, x: pt.x, y: pt.y, radiusNorm: 0.06 },
      ]
      onPinsChange?.(nextPins)
      appendPinTokenToInstruction(`@位置${nextIndex}`)
      commitVectorState(stack, nextPins)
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
      commitVectorState(pushMaskCommand(stack, active.stroke))
    } else if (active.kind === 'rect' && active.rect.w > 0.006 && active.rect.h > 0.006) {
      const { x, y, w, h, mode } = active.rect
      commitVectorState(pushMaskCommand(stack, { type: 'rect', mode, x, y, w, h }))
    } else if (active.kind === 'lasso' && active.lasso.points.length >= 3) {
      commitVectorState(pushMaskCommand(stack, active.lasso))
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
    commitVectorState(stack, nextPins)
  }

  const cursorRadiusPx = cursorPos
    ? Math.max(5, ((brushPx / Math.max(naturalSize.width, naturalSize.height)) * cursorPos.stageW) / 2)
    : 14
  const hasAnySelection = Boolean(stack.commands.length || pins?.length)

  return (
    <div className="studio-mask-shell">
      <div className="studio-mask-toolbar" role="toolbar" aria-label="蒙版与指哪改哪工具栏">
        <div className="studio-mask-tools">
          {[
            ['brush', '画笔'],
            ['pin', '点选'],
            ['rect', '框选'],
            ['lasso', '套索'],
            ['eraser', '橡皮'],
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

          {(tool === 'brush' || tool === 'eraser') && (
            <label className="inline-brush-slider" title="快捷键 [ 与 ] 调整画笔大小">
              <span>{brushPx}px</span>
              <input
                type="range"
                min={8}
                max={200}
                value={brushPx}
                onChange={(e) => setBrushPx(Number(e.target.value))}
              />
            </label>
          )}

          <span className="toolbar-vsep" aria-hidden="true" />

          <button
            type="button"
            disabled={disabled || !hasAnySelection}
            onClick={() => commitVectorState(invertMaskStack(stack))}
            title="反转已选与保护区域"
          >
            反选
          </button>
          <button
            type="button"
            disabled={disabled || !hasAnySelection}
            onClick={() => { onPinsChange?.([]); commitVectorState(clearMaskStack(stack), []) }}
          >
            清空
          </button>
        </div>

        <div className="studio-mask-viewbar">
          <button type="button" disabled={disabled || !stack.commands.length} onClick={() => commitVectorState(undoMaskCommand(stack))} title="撤销选区笔触 (⌘Z)">↶</button>
          <button type="button" disabled={disabled || !stack.redoStack.length} onClick={() => commitVectorState(redoMaskCommand(stack))} title="重做选区笔触 (⌘⇧Z)">↷</button>

          <div className="edge-popover-anchor">
            <button
              type="button"
              aria-expanded={edgePopoverOpen}
              onClick={() => setEdgePopoverOpen((v) => !v)}
            >
              羽化/融合 ▾
            </button>
            {edgePopoverOpen && (
              <div className="edge-popover-card" role="dialog" aria-label="边缘羽化与融合策略">
                <label className="td-field">
                  <span>边缘羽化半径 · {stack.featherPx}px</span>
                  <input
                    type="range"
                    min={0}
                    max={64}
                    value={stack.featherPx}
                    onChange={(e) => commitVectorState({ ...stack, featherPx: Number(e.target.value) })}
                  />
                </label>
                <label className="td-field">
                  <span>选区外扩/收缩 · {stack.expandPx > 0 ? `+${stack.expandPx}` : stack.expandPx}px</span>
                  <input
                    type="range"
                    min={-32}
                    max={64}
                    value={stack.expandPx}
                    onChange={(e) => commitVectorState({ ...stack, expandPx: Number(e.target.value) })}
                  />
                </label>
                <label className="td-field">
                  <span>非选区保护模式</span>
                  <select
                    aria-label="精修融合策略"
                    value={stack.fusionMode}
                    onChange={(e) => commitVectorState({ ...stack, fusionMode: e.target.value })}
                  >
                    <option value="pixel-lock">像素级锁死（实拍图修字/去瑕推荐）</option>
                    <option value="model-full">全局光影融合（换大背景/改构图）</option>
                  </select>
                </label>
              </div>
            )}
          </div>

          <button type="button" aria-pressed={previewMode === 'alpha'} onClick={() => setPreviewMode((m) => (m === 'tint' ? 'alpha' : 'tint'))}>
            {previewMode === 'alpha' ? 'Alpha' : '遮罩'}
          </button>
          <button
            type="button"
            onPointerDown={() => setHoldingCompare(true)}
            onPointerUp={() => setHoldingCompare(false)}
            onPointerLeave={() => setHoldingCompare(false)}
          >
            对比原图
          </button>
          <button type="button" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }) }}>
            {Math.round(zoom * 100)}%
          </button>
        </div>
      </div>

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
              <>
                <rect
                  x={draftShape.x * 1000}
                  y={draftShape.y * 1000}
                  width={draftShape.w * 1000}
                  height={draftShape.h * 1000}
                  fill="rgba(255, 51, 102, 0.28)"
                  stroke="#FFFFFF"
                  strokeWidth="5"
                />
                <rect
                  x={draftShape.x * 1000}
                  y={draftShape.y * 1000}
                  width={draftShape.w * 1000}
                  height={draftShape.h * 1000}
                  fill="none"
                  stroke="#FF2A55"
                  strokeWidth="3"
                  strokeDasharray="10 6"
                />
              </>
            )}
            {draftShape?.type === 'lasso' && draftShape.points.length > 1 && (
              <>
                <polygon
                  points={draftShape.points.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ')}
                  fill="rgba(255, 51, 102, 0.26)"
                  stroke="#FFFFFF"
                  strokeWidth="5"
                />
                <polygon
                  points={draftShape.points.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ')}
                  fill="none"
                  stroke="#FF2A55"
                  strokeWidth="3"
                  strokeDasharray="10 6"
                />
              </>
            )}
            {draftShape?.type === 'stroke' && draftShape.points.length > 1 && (
              <polyline
                points={draftShape.points.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ')}
                fill="none"
                stroke={draftShape.mode === 'erase' ? '#38BDF8' : 'rgba(255, 51, 102, 0.85)'}
                strokeWidth={Math.max(4, draftShape.radiusNorm * 2000)}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {(pins || []).map((pin, idx) => {
              const palette = ['#FF2A55', '#0EA5E9', '#10B981', '#F59E0B', '#A855F7']
              const pinColor = palette[idx % palette.length]
              const cx = pin.x * 1000
              const cy = pin.y * 1000
              const r = (pin.radiusNorm || 0.06) * 1000
              return (
                <g key={`ring-${pin.id}`}>
                  <circle cx={cx} cy={cy} r={r} fill="none" stroke="#FFFFFF" strokeWidth="4.5" opacity="0.9" />
                  <circle cx={cx} cy={cy} r={r} fill={`${pinColor}24`} stroke={pinColor} strokeWidth="2.8" strokeDasharray="8 5" />
                  <line x1={cx - 14} y1={cy} x2={cx + 14} y2={cy} stroke="#FFFFFF" strokeWidth="3.5" />
                  <line x1={cx} y1={cy - 14} x2={cx} y2={cy + 14} stroke="#FFFFFF" strokeWidth="3.5" />
                  <line x1={cx - 12} y1={cy} x2={cx + 12} y2={cy} stroke={pinColor} strokeWidth="2" />
                  <line x1={cx} y1={cy - 12} x2={cx} y2={cy + 12} stroke={pinColor} strokeWidth="2" />
                </g>
              )
            })}
          </svg>

          {(pins || []).map((pin, idx) => {
            const palette = ['#FF2A55', '#0EA5E9', '#10B981', '#F59E0B', '#A855F7']
            const pinColor = palette[idx % palette.length]
            return (
              <div
                key={pin.id}
                className="spatial-pin-marker"
                style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%`, backgroundColor: pinColor }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="spatial-pin-badge"
                  onClick={() => appendPinTokenToInstruction(`@位置${pin.index}`)}
                  title={`点击在下方指令框插入 @位置${pin.index}`}
                >
                  @{pin.index}
                </button>
                <button
                  type="button"
                  className="spatial-pin-del"
                  aria-label={`移除位置 ${pin.index}`}
                  onClick={() => removePin(pin.id)}
                >
                  ×
                </button>
              </div>
            )
          })}

          {cursorPos && (tool === 'brush' || tool === 'eraser') && (
            <span
              className={`brush-cursor-ring ${tool === 'eraser' ? 'eraser' : ''}`}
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

      {/* Unified Non-Contradictory In-Canvas Refine Dock: 1 Intent Toggle + 1 Input + 1 Primary Button */}
      <div className="in-canvas-refine-dock" aria-label="原位精修指令舱">
        {errorMessage && (
          <div className="td-alert error refine-inline-error" role="alert">
            <span>{errorMessage}</span>
            {onClearError && (
              <button type="button" onClick={onClearError}>知道了</button>
            )}
          </div>
        )}

        <div className="refine-dock-input-row">
          <div className="refine-intent-pill" role="group" aria-label="局部精修方式">
            <button
              type="button"
              aria-pressed={refineActionMode === 'inpaint'}
              className={refineActionMode === 'inpaint' ? 'active' : ''}
              onClick={() => setRefineActionMode('inpaint')}
              title="按您的提示词修改或替换选区内容"
            >
              局部重绘
            </button>
            <button
              type="button"
              aria-pressed={refineActionMode === 'imprint_text'}
              className={refineActionMode === 'imprint_text' ? 'active' : ''}
              onClick={() => {
                setRefineActionMode('imprint_text')
                if (!hasAnySelection) setTool('rect')
              }}
              title="在框选或点选的器皿、包装、衣服或灯牌表面融合印制具有真实透视光影的文字"
            >
              材质印字
            </button>
            <button
              type="button"
              aria-pressed={refineActionMode === 'clean_erase'}
              className={refineActionMode === 'clean_erase' ? 'active' : ''}
              onClick={() => setRefineActionMode('clean_erase')}
              title="自动抹除选区内的乱码文字或杂物并还原干净底纹"
            >
              无痕消除
            </button>
          </div>

          {refineActionMode === 'inpaint' && onAddReferenceClick && (
            <button
              type="button"
              className="refine-ref-btn"
              disabled={disabled || busy}
              onClick={onAddReferenceClick}
              title="上传参考图配合选区替换材质或元素"
            >
              + 参考图{referenceCount > 0 ? ` (${referenceCount})` : ''}
            </button>
          )}

          {refineActionMode === 'imprint_text' ? (
            <input
              type="text"
              aria-label="印入画面的文字内容"
              disabled={disabled || busy}
              value={imprintText}
              onChange={(e) => { setImprintText(e.target.value); setUseLiteralRaw(false) }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && hasAnySelection && effectiveImprintTarget && !busy && !disabled) {
                  e.preventDefault()
                  onImprintTextRefine?.({
                    targetText: imprintText.trim(),
                    useLiteralRaw,
                    materialId: imprintMaterialId,
                    fontStyleId: imprintFontStyleId,
                    inkColorId: imprintInkColorId,
                    replaceExisting: replaceOldText,
                  })
                }
              }}
              placeholder={!hasAnySelection ? '先框选/点选瓶身或牌匾位置，再输入文字（如 biubiubox）…' : '输入要印的字（如 biubiubox / 桂花乌龙）…'}
            />
          ) : (
            <input
              ref={instructionInputRef}
              type="text"
              aria-label="局部精修指令"
              disabled={disabled || busy}
              value={refineInstruction}
              onChange={(e) => onRefineInstructionChange?.(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && hasAnySelection && !busy && !disabled) {
                  e.preventDefault()
                  if (refineActionMode === 'clean_erase') onEraseTextRefine?.()
                  else onSubmitRefine?.()
                }
              }}
              placeholder={
                !hasAnySelection
                  ? '先用上方「画笔 / 框选 / 套索 / 点选定位」标出要处理的区域…'
                  : refineActionMode === 'clean_erase'
                    ? '选填：可补充底纹细节（不填则自动无痕擦除选区文字/杂物并还原周围背景材质）…'
                    : '输入修改要求（如：把 @位置1 换成极简陶瓷杯，或把衣服改为浅米色亚麻），回车即修…'
              }
            />
          )}
          <VoiceDraftCapsule voice={voice} disabled={disabled || busy} />
          <button
            type="button"
            className="primary-btn refine-submit-btn"
            disabled={disabled || busy || !hasAnySelection || (refineActionMode === 'imprint_text' && !effectiveImprintTarget)}
            onClick={() => {
              if (refineActionMode === 'clean_erase') onEraseTextRefine?.()
              else if (refineActionMode === 'imprint_text') {
                onImprintTextRefine?.({
                  targetText: imprintText.trim(),
                  useLiteralRaw,
                  materialId: imprintMaterialId,
                  fontStyleId: imprintFontStyleId,
                  inkColorId: imprintInkColorId,
                  replaceExisting: replaceOldText,
                })
              } else onSubmitRefine?.()
            }}
          >
            {busy ? '处理中…' : refineActionMode === 'clean_erase' ? '开始消除' : refineActionMode === 'imprint_text' ? '融合印字' : '开始精修'}
            {!busy && quoteLabel && ` · ${quoteLabel}`}
          </button>
        </div>

        {refineActionMode === 'imprint_text' && (
          <div className="imprint-pro-strip" aria-label="专业材质印字参数">
            <select
              aria-label="印字材质工艺"
              disabled={disabled || busy}
              value={imprintMaterialId}
              onChange={(e) => setImprintMaterialId(e.target.value)}
            >
              {IN_SCENE_TEXT_MATERIALS.map((mat) => (
                <option key={mat.id} value={mat.id}>{mat.label}</option>
              ))}
            </select>
            <select
              aria-label="字形设计气质"
              disabled={disabled || busy}
              value={imprintFontStyleId}
              onChange={(e) => setImprintFontStyleId(e.target.value)}
            >
              {IN_SCENE_FONT_STYLES.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
            <select
              aria-label="油墨色泽匹配"
              disabled={disabled || busy}
              value={imprintInkColorId}
              onChange={(e) => setImprintInkColorId(e.target.value)}
            >
              {IN_SCENE_INK_COLORS.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
            <button
              type="button"
              aria-pressed={replaceOldText}
              className={`imprint-replace-chip ${replaceOldText ? 'active' : ''}`}
              disabled={disabled || busy}
              onClick={() => setReplaceOldText((v) => !v)}
              title="开启后先彻底抹除选区内原有的旧文字（如原瓶身旧标）再印上新字，防止重影"
            >
              {replaceOldText ? '✓ 覆盖原旧字' : '空白处新印'}
            </button>
          </div>
        )}

        {refineActionMode === 'imprint_text' && parsedImprint.wasParsedCommand && (
          <div className="imprint-parsed-hint" role="status">
            <span>
              已智能剥离指令 → 仅印制文字：<strong>「{effectiveImprintTarget}」</strong>
              {!useLiteralRaw && parsedImprint.carrierHint ? `（载体：${parsedImprint.carrierHint}）` : ''}
            </span>
            <button type="button" onClick={() => setUseLiteralRaw((v) => !v)}>
              {useLiteralRaw ? '恢复智能提取' : '按整句原样印'}
            </button>
          </div>
        )}

        {refineActionMode === 'imprint_text' && imprintGuardrail.level === 'warn' && (
          <p className="in-scene-guardrail-note" role="status">{imprintGuardrail.message}</p>
        )}
        {voice.recording && (
          <div className="voice-inline-livebar compact" role="status">
            <span className="voice-live-text">{voice.liveText || '正在聆听局部修改要求…'}</span>
            <button type="button" className="voice-cancel-link" onClick={voice.cancelDictation}>取消</button>
          </div>
        )}
      </div>
    </div>
  )
}
