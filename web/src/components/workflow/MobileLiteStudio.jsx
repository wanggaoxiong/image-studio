import { artworkLayers, mobileWorkspace, toggleApproval } from '../../artwork.mjs'
import { resultSource } from '../../workflow.mjs'
import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useVoiceDictation } from './VoiceDraftCapsule.jsx'
import LayeredPosterOverlay from './LayeredPosterOverlay.jsx'
import ShareDialog from './ShareDialog.jsx'
import { executeCloudflareSafeImageJob, getSessionByokSummary } from '../../api.js'
import { describeDelivery, estimateGeneration, prepareHistoryResults, requestQuote } from '../../generationReceipt.mjs'
import { industrySceneOptions } from '../../../shared/industry-scenes.mjs'
import { buildInSceneTextPrompt, IN_SCENE_TEXT_MATERIALS, parseSmartImprintInput } from '../../../shared/layered-canvas.mjs'

const MOBILE_ASPECTS = [
  ['1024x1024', '1:1 方图'],
  ['1024x1536', '2:3 竖版'],
  ['1536x1024', '3:2 横版'],
]

const MOBILE_SHORT_STARTERS = [
  { label: '纯净白底', prompt: '极简纯净商业柔光白底棚拍，保留自然柔和地面接触阴影，商品边缘干净锐利' },
  { label: '洞石晨光', prompt: '温润天然洞石展台与午后柔和侧逆窗光，高级美妆专柜静物摄影质感' },
  { label: '木桌静物', prompt: '清晨原木桌面搭配亚麻织物与绿植散景光斑，自然生活美学商业摄影' },
  { label: '暗调展台', prompt: '极简哑光黑曜石展台配精准轮廓追光与微弱倒影，轻奢旗舰广告大片质感' },
]

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取照片失败'))
    reader.readAsDataURL(file)
  })
}

/**
 * Dedicated Thumb-First Mobile Lite Shell (`<=767px`):
 * 1) Full-screen clean stage (hold-to-compare original, finger-touch mask retouch, 1-tap share)
 * 2) Unified rounded bottom composer (`16px` multiline input + linear SVG tools + sole primary CTA)
 */
export default function MobileLiteStudio({
  projectId = '',
  projectName = '未命名项目',
  brandLogo = null,
  pricing = null,
  initialWorkspace = {},
  readOnly = false,
  onWorkspaceChange,
  onBusyChange,
  onCheckpoint,
  onSwitchToProDesktop,
  studioActions,
  usageControl,
  onGenerationSettled,
}) {
  const brandName = brandLogo?.brandName?.trim() || 'Image Studio'
  const [history, setHistory] = useState(() => Array.isArray(initialWorkspace?.history) ? initialWorkspace.history : [])
  const [activeIdx, setActiveIdx] = useState(() => Math.max(0, history.findIndex(x => x.id === initialWorkspace.activeResultId)))
  const [layersMap, setLayersMap] = useState(() => initialWorkspace.layersMap || {})
  const [batchFiles, setBatchFiles] = useState(() => initialWorkspace.batchFiles || [])
  const [sourcePhoto, setSourcePhoto] = useState(() => {
    if (initialWorkspace.workflow === 'generate') return null
    const file = batchFiles.find(x => x.id === initialWorkspace.activeImageId) || batchFiles[0]
    return file?.preview ? { ...file, dataUrl: file.preview } : null
  })
  const [prompt, setPrompt] = useState(() => initialWorkspace.prompt || '')
  const [sceneId, setSceneId] = useState(() => initialWorkspace.industryScene || 'ecommerce')
  const [sizeOption, setSize] = useState(() => initialWorkspace.size || '1024x1024')
  const size = sizeOption === '__custom__' ? `${initialWorkspace.customSizeDraft?.width}x${initialWorkspace.customSizeDraft?.height}` : sizeOption
  const activePricing = pricing && getSessionByokSummary() ? { ...pricing, billingSource: 'byok' } : pricing
  const quality = initialWorkspace.quality || 'auto'
  const background = initialWorkspace.background || 'opaque'
  const estimate = estimateGeneration(activePricing, [{ size, quality, n: 1 }])
  const [presetSheetOpen, setPresetSheetOpen] = useState(false)
  const [holdingOriginal, setHoldingOriginal] = useState(false)
  const [touchMaskMode, setTouchMaskMode] = useState(false)
  const [textOverlayOpen, setTextOverlayOpen] = useState(false)
  const [inSceneText, setInSceneText] = useState('')
  const [inSceneMaterialId, setInSceneMaterialId] = useState('silkscreen')
  const [hasTouchStrokes, setHasTouchStrokes] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stageHint, setStageHint] = useState('')
  const [notice, setNotice] = useState(null)

  const promptRef = useRef(null)
  useImperativeHandle(studioActions, () => ({ home: () => promptRef.current?.focus() }), [])
  const fileInputRef = useRef(null)
  const stageImage = useRef(null)
  const maskCanvasRef = useRef(null)
  const drawingRef = useRef(false)

  const activeEntry = history[activeIdx] || null
  const activeLayers = artworkLayers(activeEntry, layersMap)
  const draft = useMemo(() => mobileWorkspace(initialWorkspace, {
    history, activeEntry, prompt, size: sizeOption, sceneId, layersMap, sourcePhoto, batchFiles,
  }), [initialWorkspace, history, activeEntry, prompt, sizeOption, sceneId, layersMap, sourcePhoto, batchFiles])
  const previousDraft = useRef(draft)
  useEffect(() => {
    if (previousDraft.current === draft || readOnly) return
    previousDraft.current = draft
    onWorkspaceChange?.(draft)
  }, [draft, readOnly, onWorkspaceChange])
  const displayUrl = holdingOriginal && (activeEntry?.beforeUrl || sourcePhoto?.dataUrl)
    ? (activeEntry?.beforeUrl || sourcePhoto?.dataUrl)
    : (resultSource(activeEntry) || sourcePhoto?.dataUrl || '')

  const activeScene = industrySceneOptions.find((s) => s.value === sceneId) || industrySceneOptions[0]
  const activeAspectLabel = MOBILE_ASPECTS.find(([v]) => v === size)?.[1] || size
  const voice = useVoiceDictation({
    disabled: busy || readOnly,
    onInsert: (txt) => setPrompt((prev) => (prev ? `${prev} ${txt}` : txt)),
  })

  async function handlePickPhoto(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || readOnly || busy) return
    onBusyChange?.(true); setBusy(true)
    try {
      const dataUrl = await readFileAsDataUrl(file)
      const image = new Image()
      image.src = dataUrl
      await image.decode()
      const fileEntry = { id: crypto.randomUUID(), name: file.name || 'mobile-photo.png', preview: dataUrl,
        type: file.type || 'image/png', width: image.naturalWidth, height: image.naturalHeight, status: '待处理', assetRole: 'original' }
      setBatchFiles(list => [fileEntry, ...list]); setActiveIdx(-1)
      setSourcePhoto({ ...fileEntry, dataUrl })
      setTouchMaskMode(false)
      setHasTouchStrokes(false)
      setNotice({ tone: 'ok', text: '✓ 已载入实拍图，底部输入想法即可锁真品改场景' })
      setTimeout(() => setNotice(null), 3200)
    } catch (err) {
      setNotice({ tone: 'error', text: err.message })
    } finally { onBusyChange?.(false); setBusy(false) }
  }

  function clearMaskCanvas() {
    const c = maskCanvasRef.current
    if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height)
    setHasTouchStrokes(false)
  }

  function paintTouchPoint(clientX, clientY) {
    const c = maskCanvasRef.current
    if (!c) return
    const rect = c.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const x = ((clientX - rect.left) / rect.width) * c.width
    const y = ((clientY - rect.top) / rect.height) * c.height
    const ctx = c.getContext('2d')
    ctx.fillStyle = 'rgba(239, 68, 68, 0.58)'
    ctx.beginPath()
    ctx.arc(x, y, 18 * c.width / rect.width, 0, Math.PI * 2)
    ctx.fill()
    setHasTouchStrokes(true)
  }

  function exportTouchMaskDataUrl() {
    const srcCanvas = maskCanvasRef.current
    if (!srcCanvas || !hasTouchStrokes) return ''
    const out = document.createElement('canvas')
    out.width = srcCanvas.width
    out.height = srcCanvas.height
    const octx = out.getContext('2d')
    const raw = srcCanvas.getContext('2d').getImageData(0, 0, srcCanvas.width, srcCanvas.height)
    const maskImg = octx.createImageData(out.width, out.height)
    // OpenAI / Provider mask convention: transparent alpha (0) = region to regenerate, opaque (255) = keep locked!
    for (let i = 0; i < raw.data.length; i += 4) {
      const painted = raw.data[i + 3] > 20
      maskImg.data[i] = 0
      maskImg.data[i + 1] = 0
      maskImg.data[i + 2] = 0
      maskImg.data[i + 3] = painted ? 0 : 255
    }
    octx.putImageData(maskImg, 0, 0)
    return out.toDataURL('image/png')
  }

  function handleUpdateActiveLayers(nextLayers) {
    if (!activeEntry || readOnly || busy || activeEntry.finalSnapshot) return
    setLayersMap(prev => ({ ...prev, [activeEntry.id]: nextLayers }))
  }

  async function approve() {
    if (!activeEntry || readOnly || busy) return
    onBusyChange?.(true); setBusy(true)
    try {
      const approved = await toggleApproval(activeEntry, layersMap)
      const next = history.map(x => x.id === approved.id ? approved : x)
      setHistory(next); setTextOverlayOpen(false)
      await onCheckpoint?.({ ...draft, history: next })
      setNotice({ tone: 'ok', text: approved.starred ? '定稿已保存，分享将使用此快照。' : '已恢复可编辑版本。' })
    } catch (err) { setNotice({ tone: 'error', text: err.message }) }
    finally { setBusy(false); onBusyChange?.(false) }
  }

  async function handleSubmit(e) {
    e?.preventDefault()
    if (busy || readOnly) return
    const effectiveBaseUrl = touchMaskMode ? (resultSource(activeEntry) || sourcePhoto?.dataUrl) : sourcePhoto?.dataUrl
    const isEdit = Boolean(effectiveBaseUrl)
    const fallbackGuidance = isEdit ? activeScene?.guidance?.redesign : activeScene?.guidance?.generate
    const baseComposed = prompt.trim() || fallbackGuidance || '高级商业静物摄影，柔和自然侧逆光，主体细节真实锐利'
    const maskDataUrl = touchMaskMode && hasTouchStrokes ? exportTouchMaskDataUrl() : ''
    const autoParsedPromptImprint = isEdit && maskDataUrl && !inSceneText.trim()
      ? parseSmartImprintInput(prompt.trim())
      : null
    const effectiveImprintRaw = inSceneText.trim() || (autoParsedPromptImprint?.wasParsedCommand ? prompt.trim() : '')
    const composedPrompt = effectiveImprintRaw
      ? buildInSceneTextPrompt({
          basePrompt: baseComposed,
          targetText: effectiveImprintRaw,
          materialId: inSceneMaterialId,
          replaceExisting: true,
          mode: isEdit && maskDataUrl ? 'imprint' : 'generate',
          placementHint: isEdit && maskDataUrl && inSceneText.trim() ? prompt.trim() : '',
        })
      : baseComposed

    onBusyChange?.(true)
    setBusy(true)
    setNotice(null)
    setStageHint(isEdit ? (effectiveImprintRaw ? '正在融合印字…' : '正在锁真品精修…') : '正在生成…')
    try {
      const payload = isEdit
        ? {
            idempotencyKey: crypto.randomUUID(),
            workflow: touchMaskMode ? 'retouch' : 'redesign',
            prompt: effectiveImprintRaw && maskDataUrl
              ? composedPrompt
              : `${composedPrompt}。严禁改变商品主体原始包装文字、Logo与几何比例。`,
            size,
            quality, background,
            n: 1,
            images: [{ name: touchMaskMode && activeEntry ? activeEntry.filename : sourcePhoto?.name,
              type: effectiveBaseUrl.match(/^data:([^;]+)/)?.[1] || 'image/png', dataUrl: effectiveBaseUrl }],
            ...(maskDataUrl ? { mask: { name: 'mobile-mask.png', type: 'image/png', dataUrl: maskDataUrl } } : {}),
          }
        : {
            idempotencyKey: crypto.randomUUID(),
            prompt: composedPrompt,
            size,
            quality, background,
            n: 1,
          }

      await onCheckpoint?.(draft)
      const result = await executeCloudflareSafeImageJob(isEdit ? 'edit' : 'generate', {
        ...payload, projectId, ...requestQuote(activePricing, payload),
      }, {
        onStage: (s) => setStageHint(s),
      })
      const { results, receipt } = await prepareHistoryResults(result, 1, async img => {
        const image = new Image()
        image.src = img.dataUrl || img.url
        await image.decode()
        return {
          id: crypto.randomUUID(), attemptId: payload.idempotencyKey,
          parameters: { size, quality, background, n: 1, model: activePricing?.model },
          sourceId: isEdit ? sourcePhoto?.id : undefined,
          parentResultId: touchMaskMode ? activeEntry?.id : undefined,
          type: isEdit ? 'edit' : 'generate',
          workflow: payload.workflow || 'generate', prompt: payload.prompt,
          createdAt: new Date().toISOString(), beforeUrl: effectiveBaseUrl || '',
          afterUrl: image.src, filename: `mobile-${Date.now()}.png`,
          width: image.naturalWidth, height: image.naturalHeight,
        }
      })
      const nextHistory = [...results, ...history]
      setHistory(nextHistory)
      setActiveIdx(0)
      setTouchMaskMode(false)
      clearMaskCanvas()
      try {
        await onCheckpoint?.({ ...draft, activeResultId: results[0].id, history: nextHistory })
      } catch (error) {
        setNotice({ tone: 'error', text: `${describeDelivery(receipt)}，项目保存失败，请重试保存而非重新生成。` })
        return
      }
      setNotice({ tone: 'ok', text: `✓ ${describeDelivery(receipt)}` })
      setTimeout(() => setNotice((curr) => (curr?.tone === 'ok' ? null : curr)), 4000)
    } catch (err) {
      setNotice({ tone: err.code === 'CANCELLED' ? 'warn' : 'error', text: err.message || '执行失败，请稍后重试' })
    } finally {
      onGenerationSettled?.()
      setBusy(false)
      onBusyChange?.(false)
      setStageHint('')
    }
  }

  return (
    <div className="mobile-lite-shell" aria-label={`${brandName} 移动极简创作台`}>
      {notice?.text && (
        <div className={`completion-notice tone-${notice.tone || 'ok'}`} style={{ margin: '8px 12px 0' }} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}>知道了</button>
        </div>
      )}

      <main className="mobile-lite-stage">
        {!displayUrl ? (
          <div className="mobile-empty-card">
            <button type="button" className="mobile-shoot-card" onClick={() => fileInputRef.current?.click()} disabled={readOnly}>
              <span className="mobile-cam-svg" aria-hidden="true">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                  <circle cx="12" cy="13" r="3.5" />
                </svg>
              </span>
              <strong>拍摄或选择商品图</strong>
              <small>自动锁定包装文字，也可直接输入描述生图</small>
            </button>
            <div className="mobile-starter-chips">
              {MOBILE_SHORT_STARTERS.map((item) => (
                <button key={item.label} type="button" onClick={() => setPrompt(item.prompt)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mobile-canvas-frame">
            <div className="mobile-img-container">
              <img ref={stageImage} src={displayUrl} alt={projectName} className="mobile-stage-img" />
              {!touchMaskMode && !holdingOriginal && activeEntry && !activeEntry.finalSnapshot && (textOverlayOpen || activeLayers.length > 0) && (
                <LayeredPosterOverlay
                  imageUrl={displayUrl}
                  width={activeEntry.width || 1024}
                  height={activeEntry.height || 1024}
                  layers={activeLayers}
                  promptHint={activeEntry.prompt || prompt}
                  brandName={brandName}
                  compactMobile
                  busy={busy || readOnly}
                  onChange={handleUpdateActiveLayers}
                  onOpenMaterialImprint={() => {
                    setTextOverlayOpen(false)
                    setTouchMaskMode(true)
                    setNotice({ tone: 'ok', text: '手指涂抹要印字的瓶身/表面区域，底部输入如“印上 biubiubox”即可融合印字' })
                  }}
                />
              )}
              {touchMaskMode && (
                <canvas
                  ref={maskCanvasRef}
                  width={stageImage.current?.naturalWidth || activeEntry?.width || sourcePhoto?.width || 1024}
                  height={stageImage.current?.naturalHeight || activeEntry?.height || sourcePhoto?.height || 1024}
                  className="mobile-touch-mask-canvas"
                  onPointerDown={(e) => { drawingRef.current = true; paintTouchPoint(e.clientX, e.clientY) }}
                  onPointerMove={(e) => { if (drawingRef.current) paintTouchPoint(e.clientX, e.clientY) }}
                  onPointerUp={() => { drawingRef.current = false }}
                  onPointerCancel={() => { drawingRef.current = false }}
                />
              )}
            </div>

            <div className="mobile-floating-bar">
              {(activeEntry?.beforeUrl || sourcePhoto?.dataUrl) && !touchMaskMode && (
                <button
                  type="button"
                  onPointerDown={() => setHoldingOriginal(true)}
                  onPointerUp={() => setHoldingOriginal(false)}
                  onPointerLeave={() => setHoldingOriginal(false)}
                  onPointerCancel={() => setHoldingOriginal(false)}
                >
                  按住看原图
                </button>
              )}
              {!readOnly && activeEntry && !touchMaskMode && (
                <button type="button" disabled={busy || activeEntry.archived} aria-pressed={!!activeEntry.starred} onClick={approve}>
                  {activeEntry.starred ? '★ 取消定稿' : '☆ 定稿'}
                </button>
              )}
              {!readOnly && activeEntry && !activeEntry.finalSnapshot && !touchMaskMode && (
                <button
                  type="button"
                  aria-pressed={textOverlayOpen}
                  onClick={() => setTextOverlayOpen((v) => !v)}
                >
                  {textOverlayOpen ? '收起文字栏' : '加字排版'}
                </button>
              )}
              {!readOnly && (
                <button
                  type="button"
                  aria-pressed={touchMaskMode}
                  onClick={() => {
                    setTouchMaskMode((v) => !v)
                    setTextOverlayOpen(false)
                    clearMaskCanvas()
                  }}
                >
                  {touchMaskMode ? '退出涂抹' : '涂抹改图'}
                </button>
              )}
              {touchMaskMode && hasTouchStrokes && (
                <button type="button" onClick={clearMaskCanvas}>清空</button>
              )}
              <button type="button" disabled={!!activeEntry?.archived} className="mobile-share-chip" onClick={() => setShareOpen(true)}>
                分享审稿
              </button>
              {(history.length > 1 || (activeIdx < 0 && history.length > 0)) && !touchMaskMode && (
                <div className="mobile-ver-stepper">
                  <button type="button" aria-label="上一张结果" onClick={() => setActiveIdx((i) => (i - 1 + history.length) % history.length)}>◀</button>
                  <span>{activeIdx + 1}/{history.length}</span>
                  <button type="button" aria-label="下一张结果" onClick={() => setActiveIdx((i) => (i + 1) % history.length)}>▶</button>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {presetSheetOpen && (
        <>
          <div
            className="mobile-sheet-backdrop"
            aria-hidden="true"
            onClick={() => setPresetSheetOpen(false)}
          />
          <section className="mobile-preset-sheet" aria-label="快捷光影与比例">
            <div className="mobile-sheet-head">
              <strong>比例与场景光影</strong>
              <button
                type="button"
                className="mobile-sheet-close"
                aria-label="关闭"
                onClick={() => setPresetSheetOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="mobile-sheet-row">
              <span>比例</span>
              <div className="mobile-aspect-pills">
                {MOBILE_ASPECTS.map(([val, label]) => (
                  <button key={val} type="button" className={size === val ? 'active' : ''} onClick={() => setSize(val)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="mobile-sheet-row">
              <span>场景光影</span>
              <div className="mobile-scene-pills">
                {industrySceneOptions.slice(0, 6).map((sc) => (
                  <button
                    key={sc.value}
                    type="button"
                    className={sceneId === sc.value ? 'active' : ''}
                    onClick={() => { setSceneId(sc.value); setPresetSheetOpen(false) }}
                  >
                    {sc.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="mobile-sheet-row">
              <span>AI 材质融合印字（选填，留空则不印字）</span>
              <div className="mobile-inscene-row">
                <select
                  aria-label="手机端入画文字材质"
                  value={inSceneMaterialId}
                  onChange={(e) => setInSceneMaterialId(e.target.value)}
                >
                  {IN_SCENE_TEXT_MATERIALS.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={inSceneText}
                  onChange={(e) => setInSceneText(e.target.value)}
                  placeholder="如 SLOW LIVING / 新品名"
                />
              </div>
            </div>
          </section>
        </>
      )}

      {!readOnly && (
        <form className="mobile-thumb-dock" onSubmit={handleSubmit}>
          <div className="mobile-unified-composer">
            <textarea
              ref={promptRef}
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={touchMaskMode ? '描述涂抹区域的修改要求…' : (sourcePhoto ? '输入想替换的场景与光影…' : '描述画面构想，或点左下添加实拍图…')}
              disabled={busy}
            />
            {voice.recording && (
              <div className="mobile-voice-live">
                <span>{voice.liveText || '正在聆听…'}</span>
                <button type="button" onClick={() => voice.finishAndCommit('append')}>完成</button>
              </div>
            )}
            <div className="generation-cost">
              {usageControl}
              {(stageHint || activePricing) && (
                <span className={stageHint ? 'mobile-stage-hint' : 'mobile-price-hint'}>
                  {stageHint || (activePricing?.billingSource === 'byok' ? '自备密钥' : estimate?.label || '刷新报价')}
                </span>
              )}
            </div>
            <div className="mobile-composer-bar">
              <div className="mobile-composer-left">
                <button
                  type="button"
                  className="mobile-ghost-tool"
                  aria-label="选择或拍摄商品图"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="3" width="18" height="18" rx="3" />
                    <circle cx="8.5" cy="8.5" r="1.5" />
                    <path d="m21 15-5-5L5 21" />
                  </svg>
                  <span>{sourcePhoto ? '换图' : '加图'}</span>
                </button>
                <button
                  type="button"
                  className="mobile-ghost-tool"
                  onClick={() => setPresetSheetOpen((v) => !v)}
                >
                  <span>{activeScene?.label?.replace('场景', '') || '商业'} · {activeAspectLabel}</span>
                  <span aria-hidden="true">▾</span>
                </button>
                {sourcePhoto && (
                  <button
                    type="button"
                    className="mobile-ghost-tool active-tag"
                    onClick={() => { setSourcePhoto(null); setActiveIdx(0); setTouchMaskMode(false) }}
                  >
                    垫图 ×
                  </button>
                )}
              </div>

              <div className="mobile-composer-right">
                <button
                  type="button"
                  className={`mobile-mic-btn ${voice.recording ? 'recording' : ''}`}
                  aria-label={voice.recording ? '结束语音' : '语音输入'}
                  disabled={busy}
                  onClick={() => (voice.recording ? voice.finishAndCommit('append') : voice.startDictation())}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                    <line x1="12" x2="12" y1="19" y2="22" />
                  </svg>
                </button>
                <button type="submit" className="primary-btn mobile-go-btn" disabled={busy}>
                  {busy ? '生成中' : '生成'}
                </button>
              </div>
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="sr-only-input"
            onChange={handlePickPhoto}
          />
        </form>
      )}

      {shareOpen && displayUrl && (
        <ShareDialog
          projectId={projectId}
          projectName={projectName}
          brandName={brandName}
          beforeUrl={activeEntry?.beforeUrl || sourcePhoto?.dataUrl || ''}
          afterUrl={resultSource(activeEntry) || sourcePhoto?.dataUrl}
          overlayLayers={activeLayers}
          width={activeEntry?.width || 1024}
          height={activeEntry?.height || 1024}
          onClose={() => setShareOpen(false)}
        />
      )}
    </div>
  )
}
