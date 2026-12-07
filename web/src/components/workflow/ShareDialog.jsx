import React, { useEffect, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { copyTextSafely } from '../../clipboard.mjs'

async function sourceToPngBlob(src) {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = src
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth || 1024
  canvas.height = img.naturalHeight || 1024
  canvas.getContext('2d').drawImage(img, 0, 0)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图片编码失败'))), 'image/png')
  })
}

export default function ShareDialog({
  projectId = '',
  projectName = 'Image Studio',
  brandName = 'Image Studio',
  workflowLabel = 'AI 视觉创作',
  beforeUrl = '',
  afterUrl = '',
  promptExcerpt = '',
  overlayLayers = [],
  width = 1024,
  height = 1024,
  onClose,
}) {
  const [activeTarget, setActiveTarget] = useState('after') // 'after' | 'before'
  const [shareMode, setShareMode] = useState('proof') // 'proof' | 'live_copy'
  const [ttlHours, setTtlHours] = useState(168)
  const [busy, setBusy] = useState(false)
  const [copyImgState, setCopyImgState] = useState('')
  const [copyLinkMsg, setCopyLinkMsg] = useState('')
  const [error, setError] = useState('')
  const [createdShare, setCreatedShare] = useState(null)
  const [shares, setShares] = useState([])

  const targetUrl = activeTarget === 'before' && beforeUrl ? beforeUrl : afterUrl
  const targetLabel = activeTarget === 'before' && beforeUrl ? '原始图片' : '生成作品'
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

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
  }, [])

  async function handleCopyImageToClipboard() {
    if (!targetUrl) return
    setError('')
    setCopyImgState('copying')
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        throw new Error('当前非 HTTPS 浏览器限制写入图片剪贴板，请直接右键/长按左侧大图复制或点击下载。')
      }
      const pngBlob = await sourceToPngBlob(targetUrl)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
      apiFetch('/api/telemetry/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'wechat_direct', actionName: 'copy_image_clipboard', savedSecondsEst: 30 }),
      }).catch(() => {})
      setCopyImgState('copied')
      setTimeout(() => setCopyImgState(''), 2800)
    } catch (err) {
      setCopyImgState('')
      setError(err.message || '复制图片未成功，请点击下载高清原图后发送。')
    }
  }

  async function handleNativeShare() {
    if (!targetUrl || !canNativeShare) return
    setError('')
    try {
      const pngBlob = await sourceToPngBlob(targetUrl)
      const file = new File([pngBlob], `${projectName || brandName}-${activeTarget}.png`, { type: 'image/png' })
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: projectName || brandName, files: [file] })
      } else if (createdShare?.shareUrl) {
        await navigator.share({ title: projectName || brandName, url: createdShare.shareUrl })
      }
    } catch (err) {
      if (err?.name !== 'AbortError') setError('调用系统分享面板未完成')
    }
  }

  function handleDownloadCleanImage() {
    if (!targetUrl) return
    const a = document.createElement('a')
    a.href = targetUrl
    a.download = `${projectName || brandName}-${activeTarget === 'before' ? '原图' : '结果'}.png`
    a.click()
  }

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
          title: projectName || `${brandName} 作品`,
          workflowLabel,
          promptExcerpt,
          beforeDataUrl: beforeUrl,
          afterDataUrl: afterUrl,
          width,
          height,
          ttlHours: Number(ttlHours),
          shareMode,
          overlayLayers,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '生成分享短链失败')
      setCreatedShare(data)
      await loadShares()
    } catch (err) {
      setError(err.message || '生成链接失败')
    } finally {
      setBusy(false)
    }
  }

  async function handleCopyLink(url) {
    const result = await copyTextSafely(url)
    setCopyLinkMsg(result.ok ? '✓ 已复制链接' : (result.error || '请手动复制'))
    if (result.ok) setTimeout(() => setCopyLinkMsg(''), 2400)
  }

  async function handleToggleClientLock(item) {
    setBusy(true)
    try {
      await apiFetch('/api/shares/lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: item.token,
          locked: !item.client_locked_at,
          note: '微信私聊已确认定稿',
        }),
      })
      await loadShares()
    } finally {
      setBusy(false)
    }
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

  return (
    <WorkflowModal label="快速发送微信与只读分享" onClose={onClose}>
      <section className="workflow-dialog share-clean-dialog">
        <header className="td-modal-header">
          <div>
            <h2>发送高清图片与微信审阅短链</h2>
            <p>支持一键复制纯净原尺寸大图（切到微信直接 ⌘V 粘贴发送）、手机系统原生转发，或生成可随时撤回的只读审稿链接。</p>
          </div>
          <button type="button" className="td-close-btn" onClick={onClose}>关闭</button>
        </header>

        <div className="share-clean-grid">
          <div className="share-clean-preview-card">
            <div className="share-clean-head">
              {beforeUrl ? (
                <div className="mode-switch-bar" style={{ marginBottom: 0 }}>
                  <button
                    type="button"
                    className={`mode-pill ${activeTarget === 'after' ? 'active' : ''}`}
                    onClick={() => setActiveTarget('after')}
                  >
                    生成结果图
                  </button>
                  <button
                    type="button"
                    className={`mode-pill ${activeTarget === 'before' ? 'active' : ''}`}
                    onClick={() => setActiveTarget('before')}
                  >
                    原始底图
                  </button>
                </div>
              ) : (
                <strong>当前生成作品（手机端可直接长按图片保存转发）</strong>
              )}
              <small className="workflow-muted">{width} × {height}</small>
            </div>

            <div className="share-clean-img-well">
              {targetUrl && <img src={targetUrl} alt={targetLabel} />}
            </div>

            <div className="share-direct-actions">
              <button
                type="button"
                className={`primary-btn ${copyImgState === 'copied' ? 'btn-success-state' : ''}`}
                disabled={!targetUrl || copyImgState === 'copying'}
                onClick={handleCopyImageToClipboard}
              >
                {copyImgState === 'copying'
                  ? '正在复制…'
                  : copyImgState === 'copied'
                    ? `✓ 已复制${targetLabel}！去微信 ⌘V 粘贴`
                    : `复制${targetLabel}（去微信直接粘贴）`}
              </button>
              <button type="button" className="secondary-btn" disabled={!targetUrl} onClick={handleDownloadCleanImage}>
                下载{targetLabel}
              </button>
              {canNativeShare && (
                <button type="button" className="secondary-btn" onClick={handleNativeShare}>
                  手机系统转发…
                </button>
              )}
            </div>
          </div>

          <div className="share-clean-link-card">
            <strong>商业交付与微信审稿短链（保面子零 AI 水印）</strong>
            <p className="workflow-muted">支持「高清防伪审稿页」或「锁死底图 · 开放客户自助改促销字活卡（零算力消耗）」，随时可撤回。</p>

            <div className="mode-switch-bar" style={{ marginBottom: 4 }}>
              <button
                type="button"
                className={`mode-pill ${shareMode === 'proof' ? 'active' : ''}`}
                onClick={() => setShareMode('proof')}
              >
                🛡️ 白标审稿页
              </button>
              <button
                type="button"
                className={`mode-pill ${shareMode === 'live_copy' ? 'active' : ''}`}
                onClick={() => setShareMode('live_copy')}
              >
                ✨ 免PS客户改字活卡
              </button>
            </div>

            <div className="share-create-row">
              <label className="td-field">
                <span>链接有效期</span>
                <select value={ttlHours} onChange={(e) => setTtlHours(Number(e.target.value))}>
                  <option value={24}>24 小时自动失效</option>
                  <option value={168}>7 天有效</option>
                  <option value={720}>30 天有效</option>
                </select>
              </label>
              <button type="button" className="secondary-btn" disabled={busy || !afterUrl} onClick={handleCreateLink}>
                {busy ? '生成中…' : (shareMode === 'live_copy' ? '生成改字活卡链接' : '生成审稿短链')}
              </button>
            </div>

            {createdShare && (
              <div className="share-active-box">
                <code>{createdShare.shareUrl}</code>
                <div className="workflow-toolbar">
                  <button type="button" className="primary-btn" onClick={() => handleCopyLink(createdShare.shareUrl)}>
                    {copyLinkMsg || '复制短链'}
                  </button>
                  <button type="button" className="danger" onClick={() => handleRevoke(createdShare.token)}>
                    立即撤回
                  </button>
                </div>
              </div>
            )}

            {shares.filter((s) => !s.revoked_at).length > 0 && (
              <div className="td-list" style={{ marginTop: 8 }}>
                <small className="workflow-muted">生效中的交付链接（支持微信私聊确认后一键代锁版）</small>
                {shares.filter((s) => !s.revoked_at).slice(0, 5).map((item) => (
                  <div key={item.token} className="td-list-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <span>
                      {item.title}
                      {item.share_mode === 'live_copy' ? ' · 改字活卡' : ''}
                      {' · '}已读 {item.view_count || 0} 次
                      {item.client_locked_at ? ' · ✓已定稿' : ''}
                    </span>
                    <div className="workflow-toolbar">
                      <button type="button" onClick={() => handleToggleClientLock(item)}>
                        {item.client_locked_at ? '取消定稿标' : '微信已拍板'}
                      </button>
                      <button type="button" className="danger" onClick={() => handleRevoke(item.token)}>撤回</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {error && <div className="td-alert error" role="alert" style={{ marginTop: 10, marginBottom: 0 }}>{error}</div>}
      </section>
    </WorkflowModal>
  )
}
