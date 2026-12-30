import React, { useEffect, useMemo, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { RateCardModal } from './TodayStatusStrip.jsx'
import { apiFetch } from '../../api.js'
import { formatCreditsFromMicros, formatUsdFromMicros, imagePriceFactors, singleImageEstimateMicros } from '../../../shared/finops-estimator.mjs'
import { resolveComparisonOptions } from '../../../shared/model-capabilities.mjs'
import { estimateGeneration, quoteReady, requestQuote } from '../../generationReceipt.mjs'

const GATEWAY_DRAWING_MODELS = [
  { model: 'gpt-image-2.5-flare', label: 'GPT-Image 2.5 Flare', badge: '高速低耗' },
  { model: 'gpt-image-2.5-sunburst', label: 'GPT-Image 2.5 Sunburst', badge: '高精光影' },
  { model: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare', badge: '需已部署' },
  { model: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst', badge: '需已部署' },
]

const RUBRIC_DIMS = [
  { key: 'adherence', label: '指令还原' },
  { key: 'aesthetics', label: '光影质感' },
  { key: 'details', label: '细节/文字' },
]

export default function CompareArenaModal({
  savedDraft, onDraft, remotePending = false,
  projectId = '',
  profiles = [],
  activeProfileId = '',
  initialPrompt = '',
  size = '1024x1024',
  quality = 'auto',
  background = 'auto',
  activeImage = null,
  activeMask = null,
  pricing = null,
  onGenerationSettled,
  onSyncArenaBatch,
  onAdoptWinner,
  onClose,
}) {
  const platform = pricing?.billingSource === 'platform' && !pricing.localModelId
  const localEngine = Boolean(pricing?.localModelId)
  const [rateOverrides, setRateOverrides] = useState({})
  const [canEditRates, setCanEditRates] = useState(false)
  const [showUsdPricing, setShowUsdPricing] = useState(false)
  const [rateModalOpen, setRateModalOpen] = useState(false)
  const [customModels, setCustomModels] = useState([])

  useEffect(() => {
    const fetchLatestRates = () => {
      apiFetch('/api/finops/rates').then((r) => (r.ok ? r.json() : null)).then((d) => {
        if (!d) return
        // Strict Fail-Closed: ONLY Platform Founder / Local Desktop (`canViewUsd === true`) sees USD or rate edit button; all other roles strictly see Credits (`retailRates`)!
        const isFounderOrLocal = Boolean(d.canViewUsd)
        setCanEditRates(Boolean(isFounderOrLocal && d.canEdit))
        setShowUsdPricing(isFounderOrLocal && !pricing)
        setRateOverrides(isFounderOrLocal ? (d.effectiveRates || d.rateOverrides || {}) : (d.retailRates || d.effectiveRates || {}))
      }).catch(() => {})
    }
    fetchLatestRates()
    // Refresh the workspace retail snapshot too, not just the operator's rate editor.
    if (pricing && !localEngine) onGenerationSettled?.()
    apiFetch('/api/providers').then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (d?.customModels) setCustomModels(d.customModels)
    }).catch(() => {})
    window.addEventListener('studio:rates-updated', fetchLatestRates)
    return () => window.removeEventListener('studio:rates-updated', fetchLatestRates)
  }, [])

  // Build unified schedulable drawing model matrix from saved environments + current gateway's available models!
  const candidateTargets = useMemo(() => {
    const items = []
    const seenKeys = new Set()
    const primaryProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0] || null

    for (const prof of profiles) {
      const key = `${prof.id}::${prof.model}`
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      const knownMeta = GATEWAY_DRAWING_MODELS.find((g) => g.model === prof.model)
      items.push({
        id: `prof_${prof.id}`,
        profileId: prof.id,
        model: prof.model,
        capabilityModel: prof.capabilityModel || prof.model,
        provider: prof.provider || 'azure-openai',
        label: knownMeta?.label || prof.model,
        subLabel: showUsdPricing ? (prof.name || '当前默认模型') : (knownMeta?.badge || '当前默认模型'),
      })
    }

    if (primaryProfile) {
      for (const gm of GATEWAY_DRAWING_MODELS) {
        if ([...items].some((x) => x.profileId === primaryProfile.id && x.model === gm.model)) continue
        items.push({
          id: `gw_${gm.model}`,
          profileId: primaryProfile.id,
          model: gm.model,
          capabilityModel: gm.model,
          provider: primaryProfile.provider || 'azure-openai',
          label: gm.label,
          subLabel: showUsdPricing ? `${gm.badge} · 复用当前网关` : gm.badge,
        })
      }
      for (const cm of customModels) {
        if ([...items].some((x) => x.model === cm.id)) continue
        items.push({
          id: `cm_${cm.id}`,
          profileId: primaryProfile.id,
          model: cm.id,
          capabilityModel: cm.id,
          provider: cm.provider || 'custom-openai',
          label: cm.label || cm.id,
          subLabel: '扩展模型',
        })
      }
    }
    return items
  }, [activeProfileId, customModels, profiles, showUsdPricing])

  const [selectedIds, setSelectedIds] = useState(() => savedDraft?.selectedIds || candidateTargets.slice(0, 2).map(t => t.id))
  useEffect(() => {
    setSelectedIds((prev) => {
      const valid = prev.filter((id) => candidateTargets.some((t) => t.id === id))
      if (valid.length || !prev.length) return valid.length === prev.length ? prev : valid
      return candidateTargets.slice(0, Math.min(2, candidateTargets.length)).map((t) => t.id)
    })
  }, [candidateTargets])

  const [prompt, setPrompt] = useState(savedDraft?.prompt ?? initialPrompt)
  const [useInputImage, setUseInputImage] = useState(Boolean(activeImage?.preview))
  const [blindMode, setBlindMode] = useState(savedDraft?.blindMode ?? true)
  function close() {
    // Carry only text and model choices through a deferred editor remount.
    onDraft?.(remotePending ? { projectId, prompt, selectedIds, blindMode } : null)
    onClose?.()
  }
  const [revealed, setRevealed] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState([])
  const [activeBatchId, setActiveBatchId] = useState('')
  const [scoresMap, setScoresMap] = useState({})
  const [winnerSlotId, setWinnerSlotId] = useState('')

  const toggleTarget = (id) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id)
      if (prev.length >= 4) return prev
      return [...prev, id]
    })
  }

  const chosenTargets = useMemo(
    () => candidateTargets.filter((t) => selectedIds.includes(t.id)),
    [candidateTargets, selectedIds],
  )

  const slotRequest = t => ({
    model: t.model, capabilityModel: t.capabilityModel, n: 1,
    ...resolveComparisonOptions(t.capabilityModel || t.model, { size, quality, background }, customModels),
  })
  const requests = chosenTargets.map(slotRequest)
  const preflight = quoteReady(pricing) ? estimateGeneration(pricing, requests, rateOverrides) : null
  const revision = platform && preflight ? pricing.ratesRevision : null
  const [seenRevision, setSeenRevision] = useState(revision)
  useEffect(() => { if (seenRevision == null && revision != null) setSeenRevision(revision) }, [revision, seenRevision])
  const quoteChanged = revision != null && seenRevision != null && revision !== seenRevision
  const completed = results.filter(r => r.status === 'succeeded' && r.image?.dataUrl)
  const billed = completed.filter(r => r.cost?.billingSource === 'platform')
  const charged = billed.every(r => Number.isSafeInteger(r.cost.chargedMicros)) ? billed.reduce((sum, r) => sum + r.cost.chargedMicros, 0) : null

  function setDimScore(slotId, dimKey, val) {
    setScoresMap((curr) => {
      const next = {
        ...curr,
        [slotId]: {
          adherence: 4,
          aesthetics: 4,
          details: 4,
          ...(curr[slotId] || {}),
          [dimKey]: val,
        },
      }
      if (activeBatchId && results.length > 0) {
        onSyncArenaBatch?.({
          batchId: activeBatchId,
          prompt: prompt.trim(),
          usedInputImage: Boolean(useInputImage && activeImage?.preview),
          results,
          scoresMap: next,
          winnerSlotId,
          primarySlotId: '',
          focusOnStage: false,
        })
      }
      return next
    })
  }

  function totalScoreFor(slotId) {
    const s = scoresMap[slotId]
    if (!s) return null
    return (s.adherence || 0) + (s.aesthetics || 0) + (s.details || 0)
  }

  async function runArena() {
    if (localEngine || remotePending || running || quoteChanged) return
    if (!preflight) {
      onGenerationSettled?.()
      setError('尚未获取报价，请核对算力后再提交。')
      return
    }
    if (chosenTargets.length < 2) {
      setError('请勾选 2 至 4 个画图模型参与横向对比。')
      return
    }
    if (!prompt.trim()) {
      setError('请输入用于对比测试的提示词。')
      return
    }
    setRunning(true)
    setError('')
    setWinnerSlotId('')
    setScoresMap({})
    setRevealed(!blindMode)
    try {
      const response = await apiFetch('/api/images/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId, idempotencyKey: crypto.randomUUID(),
          ...(pricing ? { expectedRatesRevision: pricing.ratesRevision, expectedMaxTotalMicros: preflight.max } : {}),
          targets: chosenTargets.map((t, index) => ({
            ...requestQuote(pricing, requests[index]),
            id: t.id,
            profileId: t.profileId,
            model: t.model,
            capabilityModel: t.capabilityModel,
            provider: t.provider,
            label: t.label,
          })),
          prompt: prompt.trim(),
          size,
          quality,
          background,
          ...(useInputImage && activeImage?.preview
            ? {
                image: { name: activeImage.name || 'input.png', type: activeImage.type || 'image/png', dataUrl: activeImage.preview },
                ...(activeMask?.touched && activeMask?.maskDataUrl ? { mask: { name: 'mask.png', type: 'image/png', dataUrl: activeMask.maskDataUrl } } : {}),
              }
            : {}),
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || '并行对比请求失败')
      const list = Array.isArray(data.results) ? data.results : []
      const ordered = blindMode
        ? [...list].sort((a, b) => String(a.slotId || a.model).localeCompare(String(b.slotId || b.model)))
        : list
      const newBatchId = `arena_${data.traceId || Date.now().toString(36)}`
      setActiveBatchId(newBatchId)
      setResults(ordered)
      if (ordered.some((r) => r.status === 'succeeded' && r.image?.dataUrl)) {
        await onSyncArenaBatch?.({
          batchId: newBatchId,
          prompt: prompt.trim(),
          usedInputImage: Boolean(useInputImage && activeImage?.preview),
          results: ordered,
          scoresMap: {},
          winnerSlotId: '',
          primarySlotId: '',
          focusOnStage: false,
        })
      }
    } catch (err) {
      setError(err.message || '并行对比执行失败')
    } finally {
      onGenerationSettled?.()
      setRunning(false)
    }
  }

  return (
    <WorkflowModal label="多模型并行对比评测台" busy={running} onClose={close}>
      <section className="workflow-dialog arena-v2-dialog">
        <header className="td-modal-header">
          <div>
            <h2>多模型并行对比</h2>
            <p>勾选 2～4 个模型同题盲测优选</p>
          </div>
          <div className="workflow-toolbar">
            {canEditRates && (
              <button type="button" className="secondary-btn slim arena-rate-btn" onClick={() => setRateModalOpen(true)}>
                单价
              </button>
            )}
            <button type="button" className="td-close-btn" aria-label="关闭" disabled={running} onClick={close}>×</button>
          </div>
        </header>

        <div className="arena-v2-setup">
          {remotePending && <div className="td-alert" role="alert">其他窗口已保存新版。关闭后核对项目，重新打开横评可继续本次草稿。</div>}
          {quoteChanged && <div className="td-alert" role="alert">单价已更新，请核对各模型的最新报价。 <button type="button" onClick={() => setSeenRevision(revision)}>确认最新报价</button></div>}
          {!preflight && !localEngine && <button type="button" onClick={onGenerationSettled}>重新获取报价</button>}
          {!candidateTargets.length && !localEngine && <p role="status">还没有可对比的模型，请先检查连接设置。</p>}
          <div className="arena-model-matrix" role="group" aria-label="可调度画图模型列表">
            {candidateTargets.map((item) => {
              const checked = selectedIds.includes(item.id)
              const request = slotRequest(item)
              const inputs = {
                ...request,
                rateOverrides: pricing?.retailRates || rateOverrides,
                customPricingMicros: pricing?.defaultRetailMicros,
              }
              const { base, qBps, rBps } = imagePriceFactors(inputs)
              const estUnit = platform && preflight ? requestQuote(pricing, request).expectedMaxTotalMicros : singleImageEstimateMicros(inputs)
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={running}
                  aria-pressed={checked}
                  className={`arena-model-card ${checked ? 'selected' : ''}`}
                  onClick={() => toggleTarget(item.id)}
                >
                  <div className="arena-model-card-top">
                    <span className="arena-check-indicator">{checked ? '✓' : '+'}</span>
                    <strong>{item.label}</strong>
                  </div>
                  <div className="arena-model-card-meta">
                    <small>{item.subLabel}</small>
                    <span className="arena-price-tag">
                      {localEngine ? '本机引擎不可横评' : !preflight ? '等待报价' : pricing?.billingSource === 'byok' ? '自备密钥'
                        : showUsdPricing ? `${formatUsdFromMicros(estUnit)}/张` : `${formatCreditsFromMicros(estUnit, '算力点')}/张`}
                    </span>
                  </div>
                  {platform && preflight && (
                    <small className="arena-quote-detail">
                      {request.size.replace('x', '×')} · {request.quality}{(request.size !== size || request.quality !== quality || request.background !== background) && ` · 已适配${request.background !== background ? '不透明背景' : ''}`} · {formatCreditsFromMicros(base, '点')} × {qBps / 10000} × {rBps / 10000}
                    </small>
                  )}
                </button>
              )
            })}
          </div>

          {platform && preflight && <small className="arena-quote-detail">
            单价按基础点数 × 质量倍率 × 尺寸倍率计算。每个模型出 1 张，按实际交付扣点，失败不扣。参数不支持时以卡片所示规格为准。
          </small>}
          {!localEngine && pricing?.billingSource === 'byok' && <small className="arena-quote-detail">使用自备密钥，不扣平台算力点。供应商可能按实际用量收费。</small>}
          {localEngine && <div role="alert">本机引擎不支持多模型对比，请先切换到云端模型。</div>}
          <div className="arena-prompt-box">
            <textarea
              rows={2}
              aria-label="对比提示词"
              value={prompt}
              disabled={running}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="输入统一的评测提示词（支持检验光影材质、复杂构图或文字拼写能力）…"
            />
            <div className="arena-action-bar">
              <div className="workflow-toolbar">
                <label className="td-checkbox-inline">
                  <input
                    type="checkbox"
                    checked={blindMode}
                    disabled={running}
                    onChange={(e) => { setBlindMode(e.target.checked); setRevealed(!e.target.checked) }}
                  />
                  双盲评图（打分后再揭晓模型名）
                </label>
                {activeImage?.preview && (
                  <label className="td-checkbox-inline">
                    <input
                      type="checkbox"
                      checked={useInputImage}
                      disabled={running}
                      onChange={(e) => setUseInputImage(e.target.checked)}
                    />
                    带入当前工作台主图{activeMask?.touched ? '与选区' : ''}
                  </label>
                )}
                {blindMode && results.length > 0 && !revealed && (
                  <button type="button" className="secondary-btn slim" onClick={() => setRevealed(true)}>
                    揭晓模型身份
                  </button>
                )}
              </div>

              <div className="arena-run-cluster">
                <span className="arena-estimate-pill">
                  共 {chosenTargets.length} 路 · {chosenTargets.length < 2 ? '请选择至少两个模型' : !preflight ? '等待报价' : preflight.label || `预估 ${showUsdPricing ? preflight.totalFormatted : formatCreditsFromMicros(preflight.totalMicros)}`}
                </span>
                <button
                  type="button"
                  className={results.length > 0 ? 'secondary-btn' : 'primary-btn'}
                  disabled={quoteChanged || remotePending || running || localEngine || !preflight || chosenTargets.length < 2}
                  onClick={runArena}
                >
                  {running ? '并行生成中…' : `开始 ${chosenTargets.length} 模型横评`}
                </button>
              </div>
            </div>
          </div>
        </div>

        {error && <div className="td-alert error" role="alert">{error}</div>}

        {completed.length > 0 && (
          <div className="td-alert ok" role="status" style={{ marginBottom: 8 }}>
            {completed.length < results.length ? '部分完成' : '✓ 对比完成'} · 已交付 {completed.length}/{results.length} 张
            {billed.length > 0 && (charged == null ? ' · 扣点待核对' : ` · 实扣 ${formatCreditsFromMicros(charged, '点')}`)}
            {' · '}可在版本历史查看成功项。
          </div>
        )}

        {results.length > 0 && (
          <div className="arena-results-grid">
            {results.map((item, idx) => {
              const sid = item.slotId || `${item.profileId}_${idx}`
              const slotTitle = revealed
                ? `${item.model}`
                : `盲测候选 ${String.fromCharCode(65 + idx)}`
              const isWinner = winnerSlotId === sid
              const totalScore = totalScoreFor(sid)

              return (
                <article key={sid} className={`arena-result-card ${isWinner ? 'winner' : ''}`}>
                  <div className="arena-result-head">
                    <div>
                      <strong>{slotTitle}</strong>
                      {revealed && <small>{item.profileName}</small>}
                    </div>
                    <div className="arena-metrics-badges">
                      <span>{(item.latencyMs / 1000).toFixed(1)}s</span>
                      {item.cost && (
                        <span>
                          {item.cost.billingSource === 'byok' ? '不扣平台算力' : item.cost.billingSource === 'platform' ? (Number.isSafeInteger(item.cost.chargedMicros) ? `实扣 ${formatCreditsFromMicros(item.cost.chargedMicros)}` : '扣点待核对') : showUsdPricing ? formatUsdFromMicros(item.cost.micros) : formatCreditsFromMicros(item.cost.micros)}
                          {showUsdPricing && item.cost.costSource === 'verified_usage' ? ' 实测' : ''}
                        </span>
                      )}
                      {totalScore !== null && <span className="score-badge">{totalScore}/15 分</span>}
                    </div>
                  </div>

                  <div className="arena-result-stage">
                    {item.status === 'succeeded' && item.image?.dataUrl ? (
                      <img src={item.image.dataUrl} alt={slotTitle} />
                    ) : (
                      <p className="td-error-note">{item.error || '该模型在此网关未部署或调用失败'}</p>
                    )}
                  </div>

                  {item.status === 'succeeded' && item.image?.dataUrl && (
                    <>
                      <div className="arena-rubric-box" aria-label="三维评测打分">
                        {RUBRIC_DIMS.map((dim) => {
                          const currentVal = scoresMap[sid]?.[dim.key] || 0
                          return (
                            <div key={dim.key} className="arena-rubric-row">
                              <span>{dim.label}</span>
                              <div className="rubric-dots">
                                {[1, 2, 3, 4, 5].map((n) => (
                                  <button
                                    key={n}
                                    type="button"
                                    className={`rubric-dot-btn ${currentVal >= n ? 'lit' : ''}`}
                                    onClick={() => setDimScore(sid, dim.key, n)}
                                    aria-label={`${dim.label} ${n} 分`}
                                  >
                                    {n}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )
                        })}
                      </div>

                      <div className="arena-card-foot">
                        <button
                          type="button"
                          className="secondary-btn slim"
                          aria-pressed={isWinner}
                          onClick={() => {
                            setWinnerSlotId(sid)
                            if (blindMode) setRevealed(true)
                            if (activeBatchId) {
                              onSyncArenaBatch?.({
                                batchId: activeBatchId,
                                prompt: prompt.trim(),
                                usedInputImage: Boolean(useInputImage && activeImage?.preview),
                                results,
                                scoresMap,
                                winnerSlotId: sid,
                                primarySlotId: '',
                                focusOnStage: false,
                              })
                            }
                          }}
                        >
                          {isWinner ? '★ 已标最佳' : '标为最佳'}
                        </button>
                        <button
                          type="button"
                          className={isWinner ? 'primary-btn slim' : 'secondary-btn slim'}
                          onClick={() => {
                            const finalWinner = winnerSlotId || sid
                            setWinnerSlotId(finalWinner)
                            if (onSyncArenaBatch && activeBatchId) {
                              onSyncArenaBatch({
                                batchId: activeBatchId,
                                prompt: prompt.trim(),
                                usedInputImage: Boolean(useInputImage && activeImage?.preview),
                                results,
                                scoresMap,
                                winnerSlotId: finalWinner,
                                primarySlotId: sid,
                                focusOnStage: true,
                              })
                            } else {
                              onAdoptWinner?.({
                                dataUrl: item.image.dataUrl,
                                prompt,
                                model: item.model,
                                profileName: item.profileName,
                                size: item.size,
                              })
                            }
                            close()
                          }}
                        >
                          选为主图回工作台
                        </button>
                      </div>
                    </>
                  )}
                </article>
              )
            })}
          </div>
        )}

        {rateModalOpen && (
          <RateCardModal
            onClose={() => setRateModalOpen(false)}
            onSaved={(retailOrEffective, fullData) => {
              onGenerationSettled?.()
              if (showUsdPricing) {
                setRateOverrides(fullData?.effectiveRates || retailOrEffective || {})
              } else {
                setRateOverrides(fullData?.retailRates || retailOrEffective || {})
              }
            }}
          />
        )}
      </section>
    </WorkflowModal>
  )
}
