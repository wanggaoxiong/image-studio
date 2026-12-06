import React, { useMemo, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { estimateTaskCost, formatUsdFromMicros } from '../../../shared/finops-estimator.mjs'

// Multi-Model Parallel Compare Arena (2-4 profiles, Blind Mode, isolated failures, 1-click send to Workbench).
export default function CompareArenaModal({
  profiles = [],
  initialPrompt = '',
  size = '1024x1024',
  quality = 'auto',
  background = 'auto',
  activeImage = null,
  activeMask = null,
  onAdoptWinner,
  onClose,
}) {
  const [selectedIds, setSelectedIds] = useState(() => profiles.slice(0, Math.min(3, profiles.length)).map((p) => p.id))
  const [prompt, setPrompt] = useState(initialPrompt)
  const [useInputImage, setUseInputImage] = useState(Boolean(activeImage?.preview))
  const [blindMode, setBlindMode] = useState(true)
  const [revealed, setRevealed] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState([])
  const [winnerId, setWinnerId] = useState('')

  const toggleProfile = (id) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id)
      if (prev.length >= 4) return prev
      return [...prev, id]
    })
  }

  const preflight = useMemo(() => {
    const chosen = profiles.filter((p) => selectedIds.includes(p.id))
    return estimateTaskCost({
      requests: chosen.map((p) => ({
        model: p.capabilityModel || p.model,
        size,
        quality,
        count: 1,
      })),
    })
  }, [profiles, quality, selectedIds, size])

  async function runArena() {
    if (selectedIds.length < 2) {
      setError('请至少勾选 2 个已配置模型环境（最多 4 个）。')
      return
    }
    if (!prompt.trim()) {
      setError('请输入对比提示词。')
      return
    }
    setRunning(true)
    setError('')
    setWinnerId('')
    setRevealed(!blindMode)
    try {
      const response = await apiFetch('/api/images/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileIds: selectedIds,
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
      if (!response.ok) throw new Error(data.error || '对比请求失败')
      // Deterministic shuffle in Blind Mode so order doesn't leak profile list position
      const list = Array.isArray(data.results) ? data.results : []
      const ordered = blindMode
        ? [...list].sort((a, b) => String(a.profileId).localeCompare(String(b.profileId)))
        : list
      setResults(ordered)
    } catch (err) {
      setError(err.message || '并行对比执行失败')
    } finally {
      setRunning(false)
    }
  }

  return (
    <WorkflowModal label="多模型并行对比竞技场" busy={running} onClose={onClose}>
      <section className="workflow-dialog arena-dialog">
        <header>
          <div>
            <h2>多模型并行对比（Compare Arena）</h2>
            <p>同一提示词与参考底图并行分发至 2～4 个模型，独立计时、成本精算与盲测评审，胜出结果一键送回工作台精修。</p>
          </div>
          <button type="button" disabled={running} onClick={onClose}>关闭</button>
        </header>

        <div className="arena-setup">
          <div className="arena-profiles" role="group" aria-label="选择对比模型">
            {profiles.map((prof) => (
              <label key={prof.id} className={`arena-profile-pill ${selectedIds.includes(prof.id) ? 'selected' : ''}`}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(prof.id)}
                  disabled={running}
                  onChange={() => toggleProfile(prof.id)}
                />
                <span>{prof.name} · {prof.model}</span>
              </label>
            ))}
            {profiles.length < 2 && (
              <small className="workflow-muted">当前仅 1 个环境；可在「连接设置 → 另存为新环境」添加 GPT-Image 2.6 / MAI / FLUX / 自定义模型后并行横评。</small>
            )}
          </div>

          <textarea
            rows={3}
            aria-label="对比提示词"
            value={prompt}
            disabled={running}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="输入用于横向评测的统一提示词…"
          />

          <div className="arena-toolbar">
            <div className="workflow-toolbar">
              <label>
                <input
                  type="checkbox"
                  checked={blindMode}
                  disabled={running}
                  onChange={(e) => { setBlindMode(e.target.checked); setRevealed(!e.target.checked) }}
                />
                盲测模式（先选图再揭晓模型）
              </label>
              {activeImage?.preview && (
                <label>
                  <input
                    type="checkbox"
                    checked={useInputImage}
                    disabled={running}
                    onChange={(e) => setUseInputImage(e.target.checked)}
                  />
                  附带当前工作台底图{activeMask?.touched ? '与蒙版' : ''}
                </label>
              )}
              {blindMode && results.length > 0 && !revealed && (
                <button type="button" onClick={() => setRevealed(true)}>👁️ 揭晓模型身份</button>
              )}
            </div>

            <div className="arena-submit-cluster">
              <small>预估 {preflight.callCount} 路共 {preflight.totalFormatted}（峰值 {preflight.singlePeakFormatted}）</small>
              <button
                type="button"
                className="primary-btn"
                disabled={running || selectedIds.length < 2}
                onClick={runArena}
              >
                {running ? '并行生成中…' : `开始 ${selectedIds.length} 模型对比`}
              </button>
            </div>
          </div>
        </div>

        {error && <p className="project-save-error" role="alert">{error}</p>}

        {results.length > 0 && (
          <div className="arena-grid">
            {results.map((item, idx) => {
              const slotTitle = revealed
                ? `${item.profileName} · ${item.model}`
                : `盲测方案 ${String.fromCharCode(65 + idx)}`
              const isWinner = winnerId === item.profileId
              return (
                <article key={item.profileId} className={`arena-card ${isWinner ? 'winner' : ''}`}>
                  <div className="arena-card-head">
                    <strong>{slotTitle}</strong>
                    <span>
                      {(item.latencyMs / 1000).toFixed(1)}s
                      {item.cost ? ` · ${formatUsdFromMicros(item.cost.micros)} (${item.cost.costSource === 'verified_usage' ? '实测' : '估价'})` : ''}
                    </span>
                  </div>

                  <div className="arena-card-stage">
                    {item.status === 'succeeded' && item.image?.dataUrl ? (
                      <img src={item.image.dataUrl} alt={slotTitle} />
                    ) : (
                      <p className="project-save-error">{item.error || '生成未返回结果'}</p>
                    )}
                  </div>

                  {item.status === 'succeeded' && item.image?.dataUrl && (
                    <div className="workflow-toolbar">
                      <button
                        type="button"
                        aria-pressed={isWinner}
                        onClick={() => { setWinnerId(item.profileId); if (blindMode) setRevealed(true) }}
                      >
                        {isWinner ? '★ 已选胜出' : '☆ 选为胜出'}
                      </button>
                      <button
                        type="button"
                        className="primary-btn slim-btn"
                        onClick={() => {
                          onAdoptWinner?.({
                            dataUrl: item.image.dataUrl,
                            prompt,
                            model: item.model,
                            profileName: item.profileName,
                            size: item.size,
                          })
                          onClose?.()
                        }}
                      >
                        送入工作台精修
                      </button>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>
    </WorkflowModal>
  )
}
