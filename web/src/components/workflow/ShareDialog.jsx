import { deliveryDataUrl } from '../../imageDelivery.js'
import { visibleLayers } from '../../artwork.mjs'
import React, { useEffect, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { copyTextSafely } from '../../clipboard.mjs'
import { renderQrCodeSvg } from '../../../shared/qr-svg.mjs'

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
  workflowLabel = '视觉审稿',
  beforeUrl = '',
  afterUrl = '',
  promptExcerpt = '',
  overlayLayers = [],
  width = 1024,
  height = 1024,
  onClose,
}) {
  const [activeTarget, setActiveTarget] = useState('after')
  const [shareMode, setShareMode] = useState('proof')
  const [ttlHours, setTtlHours] = useState(168)
  const [busy, setBusy] = useState(false)
  const [copyImgState, setCopyImgState] = useState('')
  const [copiedChannel, setCopiedChannel] = useState('')
  const [showQr, setShowQr] = useState(false)
  const [error, setError] = useState('')
  const [createdShare, setCreatedShare] = useState(null)
  const [shares, setShares] = useState([])

  const [proof, setProof] = useState(null)
  const layerJson = JSON.stringify(visibleLayers(overlayLayers))
  const needsRender = layerJson !== '[]' || !afterUrl.startsWith('data:image/png;base64,')
  useEffect(() => {
    if (!needsRender || !afterUrl) return
    let alive = true
    deliveryDataUrl(afterUrl, {}, { overlayLayers: JSON.parse(layerJson), format: 'png' })
      .then(url => { if (alive) setProof({ source: afterUrl, layerJson, url }) })
      .catch(err => { if (alive) setError(`无法合成审稿成片：${err.message}`) })
    return () => { alive = false }
  }, [afterUrl, layerJson, needsRender])
  useEffect(() => { setCreatedShare(null); setShowQr(false) }, [afterUrl, beforeUrl, layerJson, ttlHours, shareMode])
  const proofUrl = !needsRender ? afterUrl : proof?.source === afterUrl && proof.layerJson === layerJson ? proof.url : ''
  const targetUrl = activeTarget === 'before' && beforeUrl ? beforeUrl : proofUrl
  const targetLabel = activeTarget === 'before' && beforeUrl ? '原图' : '结果图'
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const shareTitle = projectName || `${brandName} 定稿方案`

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

  function flashChannelCopied(id) {
    setCopiedChannel(id)
    setTimeout(() => setCopiedChannel((curr) => (curr === id ? '' : curr)), 2400)
  }

  async function handleCopyImageToClipboard() {
    if (!targetUrl) return
    setError('')
    setCopyImgState('copying')
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        throw new Error('当前非 HTTPS 环境不支持直接写入图片剪贴板，请点击「下载 PNG」或使用右侧审稿链接。')
      }
      const pngBlob = await sourceToPngBlob(targetUrl)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
      apiFetch('/api/telemetry/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'wechat_direct', actionName: 'copy_image_clipboard', savedSecondsEst: 30 }),
      }).catch(() => {})
      setCopyImgState('copied')
      setTimeout(() => setCopyImgState(''), 2600)
    } catch (err) {
      setCopyImgState('')
      setError(err.message || '复制图片未成功，请点击下载 PNG。')
    }
  }

  async function handleNativeShare() {
    if (!targetUrl || !canNativeShare) return
    setError('')
    try {
      const pngBlob = await sourceToPngBlob(targetUrl)
      const file = new File([pngBlob], `${shareTitle}-${activeTarget}.png`, { type: 'image/png' })
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: shareTitle, files: [file] })
      } else {
        const active = createdShare || await ensureShareLink()
        if (active?.shareUrl) await navigator.share({ title: shareTitle, url: active.shareUrl })
      }
    } catch (err) {
      if (err?.name !== 'AbortError') setError('调用系统分享未完成')
    }
  }

  async function handleDownloadCleanImage() {
    if (!targetUrl) return
    const a = document.createElement('a')
    try { a.href = activeTarget === 'before' ? await deliveryDataUrl(targetUrl, {}, { format: 'png' }) : targetUrl }
    catch (err) { setError(err.message); return }
    a.download = `${shareTitle}-${targetLabel}.png`
    a.click()
  }

  async function ensureShareLink(forceNew = false) {
    if (!forceNew && createdShare?.shareUrl && createdShare.shareMode === shareMode) {
      return createdShare
    }
    if (!proofUrl) return null
    setBusy(true)
    setError('')
    try {
      const res = await apiFetch('/api/shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          title: shareTitle,
          workflowLabel,
          promptExcerpt,
          beforeDataUrl: beforeUrl,
          afterDataUrl: shareMode === 'live_copy' ? afterUrl : proofUrl,
          width,
          height,
          ttlHours: Number(ttlHours),
          shareMode,
          overlayLayers: shareMode === 'live_copy' ? overlayLayers : [],
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '生成分享链接失败')
      setCreatedShare(data)
      await loadShares()
      return data
    } catch (err) {
      setError(err.message || '生成链接失败')
      return null
    } finally {
      setBusy(false)
    }
  }

  async function handleQuickChannelShare(channel) {
    const share = await ensureShareLink(false)
    if (!share?.shareUrl) return
    const modeTag = share.shareMode === 'live_copy' ? '（支持在线改字导出）' : ''
    if (channel === 'url') {
      const r = await copyTextSafely(share.shareUrl)
      if (r.ok) flashChannelCopied('url')
      else setError(r.error)
      return
    }
    if (channel === 'wechat') {
      const text = `【视觉审稿】${shareTitle}${modeTag}\n高清预览：${share.shareUrl}`
      const r = await copyTextSafely(text)
      if (r.ok) flashChannelCopied('wechat')
      else setError(r.error)
      return
    }
    if (channel === 'feishu') {
      const text = `📋 [定稿审阅] ${shareTitle} (${width}×${height})${modeTag}\n🔗 审稿链接：${share.shareUrl}\n请直接回复确认或修改意见。`
      const r = await copyTextSafely(text)
      if (r.ok) flashChannelCopied('feishu')
      else setError(r.error)
      return
    }
    if (channel === 'mail') {
      const subject = encodeURIComponent(`[审稿确认] ${shareTitle}`)
      const body = encodeURIComponent(`您好，\n\n请审阅视觉方案「${shareTitle}」(${width}×${height})${modeTag}：\n${share.shareUrl}\n`)
      window.location.href = `mailto:?subject=${subject}&body=${body}`
      flashChannelCopied('mail')
      return
    }
    if (channel === 'qr') {
      setShowQr((v) => !v)
    }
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
          note: '已确认定稿',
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
      if (createdShare?.token === token) {
        setCreatedShare(null)
        setShowQr(false)
      }
      await loadShares()
    } finally {
      setBusy(false)
    }
  }

  const qrSvg = showQr && createdShare?.shareUrl ? renderQrCodeSvg(createdShare.shareUrl, { pixelSize: 132 }) : ''

  return (
    <WorkflowModal label="分享与审稿" onClose={onClose}>
      <section className="workflow-dialog share-clean-dialog">
        <header className="td-modal-header">
          <h2>分享与审稿</h2>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onClose}>×</button>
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
                    结果图
                  </button>
                  <button
                    type="button"
                    className={`mode-pill ${activeTarget === 'before' ? 'active' : ''}`}
                    onClick={() => setActiveTarget('before')}
                  >
                    原图
                  </button>
                </div>
              ) : (
                <strong>成图预览</strong>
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
                  ? '复制中…'
                  : copyImgState === 'copied'
                    ? '✓ 已复制大图（可直接粘贴）'
                    : `复制${targetLabel}`}
              </button>
              <button type="button" className="secondary-btn" disabled={!targetUrl} onClick={handleDownloadCleanImage}>
                下载 PNG
              </button>
              {canNativeShare && (
                <button type="button" className="secondary-btn" onClick={handleNativeShare}>
                  系统转发
                </button>
              )}
            </div>
          </div>

          <div className="share-clean-link-card">
            <div className="share-clean-head">
              <strong>审稿链接</strong>
              <div className="mode-switch-bar" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className={`mode-pill ${shareMode === 'proof' ? 'active' : ''}`}
                  onClick={() => setShareMode('proof')}
                >
                  审稿预览
                </button>
                <button
                  type="button"
                  className={`mode-pill ${shareMode === 'live_copy' ? 'active' : ''}`}
                  disabled={layerJson === '[]'}
                  onClick={() => setShareMode('live_copy')}
                >
                  活字改稿
                </button>
              </div>
            </div>

            <div className="share-create-row">
              <select aria-label="链接有效期" value={ttlHours} onChange={(e) => setTtlHours(Number(e.target.value))}>
                <option value={24}>24 小时有效</option>
                <option value={168}>7 天有效</option>
                <option value={720}>30 天有效</option>
              </select>
              <button type="button" className="secondary-btn" disabled={busy || !proofUrl} onClick={() => ensureShareLink(true)}>
                {busy ? '生成中…' : '生成链接'}
              </button>
            </div>

            <div className="share-im-strip" role="group" aria-label="快捷发送到沟通工具">
              <button type="button" disabled={busy || !proofUrl} onClick={() => handleQuickChannelShare('wechat')}>
                {copiedChannel === 'wechat' ? '✓ 已复制微信卡片' : '微信 / 企微'}
              </button>
              <button type="button" disabled={busy || !proofUrl} onClick={() => handleQuickChannelShare('feishu')}>
                {copiedChannel === 'feishu' ? '✓ 已复制飞书·钉钉' : '飞书 / 钉钉'}
              </button>
              <button type="button" disabled={busy || !proofUrl} onClick={() => handleQuickChannelShare('mail')}>
                {copiedChannel === 'mail' ? '✓ 已唤起邮件' : '邮件'}
              </button>
              <button type="button" disabled={busy || !proofUrl} aria-pressed={showQr} onClick={() => handleQuickChannelShare('qr')}>
                手机扫码
              </button>
            </div>

            {createdShare && (
              <div className="share-active-box">
                <code>{createdShare.shareUrl}</code>
                <div className="workflow-toolbar">
                  <button type="button" onClick={() => handleQuickChannelShare('url')}>
                    {copiedChannel === 'url' ? '✓ 已复制' : '复制链接'}
                  </button>
                  <button type="button" className="danger" onClick={() => handleRevoke(createdShare.token)}>
                    撤回
                  </button>
                </div>
                {showQr && qrSvg && (
                  <div className="share-qr-inline" dangerouslySetInnerHTML={{ __html: qrSvg }} />
                )}
              </div>
            )}

            {shares.filter((s) => !s.revoked_at).length > 0 && (
              <div className="td-list" style={{ marginTop: 4 }}>
                <small className="workflow-muted">生效中链接</small>
                {shares.filter((s) => !s.revoked_at).slice(0, 5).map((item) => (
                  <div key={item.token} className="td-list-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <span>
                      {item.title}
                      {item.share_mode === 'live_copy' ? ' · 改稿' : ''}
                      {' · '}{item.view_count || 0} 读
                      {item.client_locked_at ? ' · ✓已定稿' : ''}
                    </span>
                    <div className="workflow-toolbar">
                      <button type="button" onClick={() => handleToggleClientLock(item)}>
                        {item.client_locked_at ? '取消定稿' : '标为定稿'}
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
