import React, { useEffect, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { copyTextSafely } from '../../clipboard.mjs'
import { renderComparisonPosterDataUrl } from '../../sharePoster.mjs'

export default function ShareDialog({
  projectId = '',
  projectName = 'Image Studio',
  brandName = 'Image Studio',
  accentColor = '#2563EB',
  workflowLabel = 'AI 视觉创作',
  beforeUrl = '',
  afterUrl = '',
  promptExcerpt = '',
  modelLabel = '',
  width = 1024,
  height = 1024,
  onClose,
}) {
  const [ttlHours, setTtlHours] = useState(168)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [createdShare, setCreatedShare] = useState(null)
  const [shares, setShares] = useState([])
  const [posterUrl, setPosterUrl] = useState('')
  const [copyMsg, setCopyMsg] = useState('')

  async function loadShares() {
    try {
      const res = await apiFetch('/api/shares')
      if (res.ok) {
        const data = await res.json()
        setShares(data.shares || [])
      }
    } catch {}
  }

  useEffect(() => {
    loadShares()
    if (afterUrl) {
      renderComparisonPosterDataUrl({
        title: projectName || `${brandName} 作品对比`,
        brandName,
        accentColor,
        workflowLabel,
        beforeUrl,
        afterUrl,
        modelLabel,
      }).then(setPosterUrl).catch(() => {})
    }
  }, [accentColor, afterUrl, beforeUrl, brandName, modelLabel, projectName, workflowLabel])

  async function handleCreateLink() {
    if (!afterUrl) return
    setBusy(true)
    setError('')
    try {
      const res = await apiFetch('/api/shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          title: projectName || 'Image Studio 作品',
          workflowLabel,
          promptExcerpt,
          beforeDataUrl: beforeUrl,
          afterDataUrl: afterUrl,
          width,
          height,
          ttlHours: Number(ttlHours),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '生成分享短链失败')
      setCreatedShare(data)
      await loadShares()
    } catch (err) {
      setError(err.message || '分享失败')
    } finally {
      setBusy(false)
    }
  }

  async function handleCopy(url) {
    const result = await copyTextSafely(url)
    setCopyMsg(result.ok ? '✓ 已复制链接' : (result.error || '请手动复制'))
    if (result.ok) setTimeout(() => setCopyMsg(''), 2400)
  }

  async function handleRevoke(token) {
    setBusy(true)
    try {
      await apiFetch('/api/shares/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      if (createdShare?.token === token) setCreatedShare(null)
      await loadShares()
    } finally {
      setBusy(false)
    }
  }

  function downloadPoster() {
    if (!posterUrl) return
    apiFetch('/api/telemetry/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'wechat_poster', actionName: 'download_poster', savedSecondsEst: 45 }),
    }).catch(() => {})
    const a = document.createElement('a')
    a.href = posterUrl
    a.download = `${projectName || 'Image-Studio'}-对比海报.png`
    a.click()
  }

  return (
    <WorkflowModal label="微信分享与对比海报" onClose={onClose}>
      <section className="workflow-dialog share-dialog">
        <header>
          <div>
            <h2>只读短链与长按对比海报</h2>
            <p>生成高熵只读分享页（附微信 OG 卡片，可随时撤回），或保存竖版前后对比海报发至微信。</p>
          </div>
          <button type="button" onClick={onClose}>关闭</button>
        </header>

        <div className="share-body-grid">
          <div className="share-poster-pane">
            <strong>竖版对比长图海报（手机端可直接长按图片保存）</strong>
            {posterUrl ? (
              <>
                <img src={posterUrl} alt="前后对比分享海报" className="share-poster-img" />
                <button type="button" className="primary-btn slim-btn" onClick={downloadPoster}>
                  下载高清对比海报 PNG
                </button>
              </>
            ) : (
              <small className="workflow-muted">正在合成对比海报…</small>
            )}
          </div>

          <div className="share-link-pane">
            <div className="share-create-row">
              <label>
                有效期
                <select value={ttlHours} onChange={(e) => setTtlHours(Number(e.target.value))}>
                  <option value={24}>24 小时</option>
                  <option value={168}>7 天</option>
                  <option value={720}>30 天</option>
                </select>
              </label>
              <button type="button" className="primary-btn" disabled={busy || !afterUrl} onClick={handleCreateLink}>
                {busy ? '生成中…' : '生成只读分享短链'}
              </button>
            </div>

            {error && <p className="project-save-error" role="alert">{error}</p>}

            {createdShare && (
              <div className="share-active-box">
                <code>{createdShare.shareUrl}</code>
                <div className="workflow-toolbar">
                  <button type="button" onClick={() => handleCopy(createdShare.shareUrl)}>
                    {copyMsg || '复制链接'}
                  </button>
                  <button type="button" className="danger" onClick={() => handleRevoke(createdShare.token)}>
                    立即撤回
                  </button>
                </div>
              </div>
            )}

            {shares.filter((s) => !s.revoked_at).length > 0 && (
              <div className="share-history-list">
                <small className="workflow-muted">有效分享链接（公开页零后台死链、零配置泄露）</small>
                {shares.filter((s) => !s.revoked_at).slice(0, 6).map((item) => (
                  <div key={item.token} className="share-history-row">
                    <span>{item.title} · 浏览 {item.view_count || 0} 次</span>
                    <button type="button" onClick={() => handleRevoke(item.token)}>撤回</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </WorkflowModal>
  )
}
