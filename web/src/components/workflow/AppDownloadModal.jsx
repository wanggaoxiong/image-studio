import React, { useEffect, useMemo, useState } from 'react'
import JSZip from 'jszip'
import { version as bundledVersion } from '../../../package.json'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { copyTextSafely } from '../../clipboard.mjs'
import { encodePngBuffersToIco, resolveEffectiveBrandAssets } from '../../../shared/brand-logo.mjs'
import { detectBrowserEnvironment, getBrowserInstallGuide } from '../../../shared/browser-install-guide.mjs'
import { renderQrCodeSvg } from '../../../shared/qr-svg.mjs'

const PWA_META_KEY = 'image-studio-pwa-install-meta'

export function readPwaInstallMeta() {
  try {
    return JSON.parse(localStorage.getItem(PWA_META_KEY) || 'null')
  } catch {
    return null
  }
}

export function writePwaInstallMeta(meta) {
  try {
    if (meta) localStorage.setItem(PWA_META_KEY, JSON.stringify(meta))
    else localStorage.removeItem(PWA_META_KEY)
  } catch {}
}

export { detectBrowserEnvironment, getBrowserInstallGuide }

async function logoUrlToPngBytes(srcUrl, size) {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = srcUrl
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  canvas.getContext('2d').drawImage(img, 0, 0, size, size)
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'))
  return new Uint8Array(await blob.arrayBuffer())
}

export default function AppDownloadModal({
  brandLogo,
  pwaPrompt,
  isStandalonePwa = false,
  installedDevices = [],
  onMarkDeviceInstalled,
  onTriggerPwaInstall,
  onOpenBrandStudio,
  onClose,
}) {
  const env = useMemo(
    () => detectBrowserEnvironment(
      typeof navigator !== 'undefined' ? navigator.userAgent : '',
      typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
    ),
    [],
  )
  // Always open on Current Browser tab first regardless of mobile or desktop!
  const [tab, setTab] = useState('current')
  const [selectedGuideKey, setSelectedGuideKey] = useState(() => env.guideKey)
  const [versionInfo, setVersionInfo] = useState(null)
  const [relatedInstalled, setRelatedInstalled] = useState(false)
  const [savedInstallMeta, setSavedInstallMeta] = useState(readPwaInstallMeta)
  const [serverDevices, setServerDevices] = useState(() => Array.isArray(installedDevices) ? installedDevices : [])
  const [showManualStepsAnyway, setShowManualStepsAnyway] = useState(false)
  const [showUpgradeGuide, setShowUpgradeGuide] = useState(false)
  const [mobileUrlDraft, setMobileUrlDraft] = useState('')
  const [copyId, setCopyId] = useState('')
  const [busyZip, setBusyZip] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (Array.isArray(installedDevices)) setServerDevices(installedDevices)
  }, [installedDevices])

  const resolvedBrand = resolveEffectiveBrandAssets(brandLogo, 'dark')
  const brandName = resolvedBrand.brandName
  const appIconUrl = resolvedBrand.logoUrl
  const isChromiumDesktop = (env.browser === 'chrome' || env.browser === 'edge') && env.os !== 'ios' && env.os !== 'android'
  const isElectronDesktop = typeof window !== 'undefined' && Boolean(window.desktopBridge)

  useEffect(() => {
    apiFetch('/api/system/version')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return
        setVersionInfo(data)
        const currentOrigin = typeof window !== 'undefined' ? window.location.origin : ''
        if (/127\.0\.0\.1|localhost/i.test(currentOrigin) && data.lanUrls?.length) {
          setMobileUrlDraft(data.lanUrls[0])
        } else {
          setMobileUrlDraft(currentOrigin)
        }
      })
      .catch(() => {})

    if (typeof navigator !== 'undefined' && typeof navigator.getInstalledRelatedApps === 'function') {
      navigator.getInstalledRelatedApps()
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) setRelatedInstalled(true)
        })
        .catch(() => {})
    }
  }, [])

  const currentBrandHash = versionInfo?.brandHash || 'default'
  const currentVersion = versionInfo?.version || bundledVersion

  const installedOnThisOs =
    relatedInstalled ||
    Boolean(savedInstallMeta) ||
    serverDevices.includes(env.os)

  const likelyAlreadyInstalledOnBrowser =
    !isElectronDesktop &&
    !isStandalonePwa &&
    !pwaPrompt &&
    installedOnThisOs

  const hasConflictOrUpdate = Boolean(
    savedInstallMeta && (
      savedInstallMeta.version !== currentVersion ||
      savedInstallMeta.brandHash !== currentBrandHash ||
      savedInstallMeta.brandName !== brandName
    ),
  )

  const guideSwitcherOptions = useMemo(() => {
    const prefix = env.browser === 'wechat' ? [['wechat', '微信']] : []
    if (env.os === 'ios') {
      return [
        ...prefix,
        ['ios-safari-compact', 'Safari 新版'],
        ['ios-safari-classic', 'Safari 经典'],
        ['ios-edge', 'Edge'],
        ['ios-chrome', 'Chrome'],
      ]
    }
    if (env.os === 'android') {
      return [
        ...prefix,
        ['android-chrome', 'Chrome'],
        ['android-edge', 'Edge'],
      ]
    }
    return [
      ...prefix,
      ...(env.os === 'mac' ? [['mac-safari', 'Safari 17+'], ['mac-safari-legacy', '旧版 Safari']] : []),
      ['desktop-edge', 'Edge'],
      ['desktop-chrome', 'Chrome'],
    ]
  }, [env.browser, env.os])

  const activeGuide = getBrowserInstallGuide(selectedGuideKey)

  async function handleMarkInstalledManually() {
    const meta = {
      version: currentVersion,
      brandHash: currentBrandHash,
      brandName,
      installedAt: new Date().toISOString(),
    }
    writePwaInstallMeta(meta)
    setSavedInstallMeta(meta)
    try {
      const res = await apiFetch('/api/user/installed-device', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ os: env.os }),
      })
      if (res.ok) {
        const d = await res.json()
        if (Array.isArray(d.installedDevices)) {
          setServerDevices(d.installedDevices)
          onMarkDeviceInstalled?.(d.installedDevices)
        }
      }
    } catch {}
    setShowManualStepsAnyway(false)
    setNotice(`✓ 已记录您的 ${env.osLabel} 已添加桌面图标，后续直接从主屏幕打开即可`)
  }

  async function handleInstallClick() {
    if (!pwaPrompt) return
    const accepted = await onTriggerPwaInstall?.({
      version: currentVersion,
      brandHash: currentBrandHash,
      brandName,
      installedAt: new Date().toISOString(),
    })
    if (accepted) {
      const nextMeta = readPwaInstallMeta()
      setSavedInstallMeta(nextMeta)
      setNotice(`✓ 已将「${brandName}」安装到桌面，图标已同步！`)
    }
  }

  async function handleCopyText(id, text) {
    const res = await copyTextSafely(text)
    if (res.ok) {
      setCopyId(id)
      setTimeout(() => setCopyId((c) => (c === id ? '' : c)), 2200)
    }
  }

  async function handleExportBrandIconBundle() {
    setBusyZip(true)
    setNotice('')
    try {
      const [png180, png192, png512, png16, png32, png48, png256] = await Promise.all([
        logoUrlToPngBytes(appIconUrl, 180),
        logoUrlToPngBytes(appIconUrl, 192),
        logoUrlToPngBytes(appIconUrl, 512),
        logoUrlToPngBytes(appIconUrl, 16),
        logoUrlToPngBytes(appIconUrl, 32),
        logoUrlToPngBytes(appIconUrl, 48),
        logoUrlToPngBytes(appIconUrl, 256),
      ])
      const icoBytes = encodePngBuffersToIco([
        { size: 16, bytes: png16 },
        { size: 32, bytes: png32 },
        { size: 48, bytes: png48 },
        { size: 256, bytes: png256 },
      ])
      const zip = new JSZip()
      zip.file('icon-192.png', png192)
      zip.file('icon-512.png', png512)
      zip.file('apple-touch-icon.png', png180)
      zip.file('brand-logo.ico', icoBytes)
      zip.file('README.txt', `${brandName} 应用图标包\n`)
      const blob = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${brandName.replace(/\s+/g, '-')}-app-icons.zip`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 500)
      setNotice('✓ 已导出应用图标包 (.zip)')
    } finally {
      setBusyZip(false)
    }
  }

  const qrSvg = useMemo(() => {
    const target = mobileUrlDraft.trim() || (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8798')
    try {
      return renderQrCodeSvg(target, { pixelSize: 156 })
    } catch {
      return ''
    }
  }, [mobileUrlDraft])

  return (
    <WorkflowModal label="应用安装与多端下载" onClose={onClose}>
      <section className="workflow-dialog app-hub-dialog">
        <header className="td-modal-header">
          <div>
            <h2>安装到桌面 / 主屏幕</h2>
            <p>已识别当前环境：{env.osLabel} · {env.browserLabel}</p>
          </div>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        <div className="mode-switch-bar auth-mode-tabs" role="tablist" aria-label="终端安装类型">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'current'}
            className={`mode-pill ${tab === 'current' ? 'active' : ''}`}
            onClick={() => setTab('current')}
          >
            当前浏览器
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'native'}
            className={`mode-pill ${tab === 'native' ? 'active' : ''}`}
            onClick={() => setTab('native')}
          >
            电脑安装包
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'qrcode'}
            className={`mode-pill ${tab === 'qrcode' ? 'active' : ''}`}
            onClick={() => setTab('qrcode')}
          >
            跨设备扫码
          </button>
        </div>

        {notice && <div className="td-alert ok" role="status">{notice}</div>}

        {tab === 'current' && (
          <div className="app-hub-pane">
            <div className="app-icon-showcase">
              <img src={appIconUrl} alt={brandName} className="app-icon-dock-preview" />
              <div className="app-icon-meta">
                <div className="app-icon-title-row">
                  <strong>{brandName}</strong>
                  <span className="td-role-tag">v{currentVersion}</span>
                </div>
                <p>添加后生成无地址栏的全屏独立图标，作品与算力实时同步。</p>
              </div>
              {onOpenBrandStudio && (
                <button
                  type="button"
                  className="secondary-btn slim"
                  onClick={() => { onClose?.(); onOpenBrandStudio() }}
                >
                  换图标
                </button>
              )}
            </div>

            {isElectronDesktop ? (
              <div className="td-card">
                <strong>✓ 当前已在原生桌面客户端中运行</strong>
                <p className="workflow-muted">如需下载新版安装包，请切换至「电脑安装包」标签。</p>
              </div>
            ) : isStandalonePwa ? (
              <div className="td-card">
                <div className="td-card-head">
                  <div>
                    <strong>✓ 当前已在独立桌面应用窗口中运行</strong>
                    <p>
                      {hasConflictOrUpdate
                        ? `检测到品牌图标或版本已更新（v${currentVersion}），可重装刷新桌面图标缓存。`
                        : '功能与云端实时同步，自动热更新无需重装。'}
                    </p>
                  </div>
                  {isChromiumDesktop && (
                    <button type="button" className="secondary-btn slim" onClick={() => setShowUpgradeGuide((v) => !v)}>
                      {showUpgradeGuide ? '收起' : '刷新图标'}
                    </button>
                  )}
                </div>
              </div>
            ) : pwaPrompt ? (
              <div className="td-card td-highlight-card">
                <div className="td-card-head">
                  <div>
                    <strong>{savedInstallMeta ? `检测到新图标/版本（v${currentVersion}）` : '当前浏览器支持一键直装'}</strong>
                    <p>免下载大体积安装包，秒装秒开。</p>
                  </div>
                  <button type="button" className="primary-btn" onClick={handleInstallClick}>
                    {savedInstallMeta ? '重新安装更新图标' : `一键安装「${brandName}」`}
                  </button>
                </div>
              </div>
            ) : likelyAlreadyInstalledOnBrowser && !showManualStepsAnyway ? (
              <div className="td-card td-highlight-card">
                <div className="td-card-head" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong>✓ 检测到您的 {env.osLabel} 已安装过「{brandName}」</strong>
                    <p>
                      请直接返回桌面点击已有图标打开，无需再次「添加到主屏幕」以免产生重复图标。
                      {env.os === 'ios' ? '若主屏幕已有重复图标，长按删除多余一个即可，云端作品与算力不受影响。' : ''}
                    </p>
                  </div>
                  <button type="button" className="secondary-btn slim" onClick={() => setShowManualStepsAnyway(true)}>
                    重新查看步骤
                  </button>
                </div>
              </div>
            ) : (
              <div className="td-card">
                <div className="td-card-head" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <strong>{activeGuide.title}</strong>
                  <div className="workflow-toolbar">
                    {guideSwitcherOptions.map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={selectedGuideKey === key ? 'secondary-btn slim active-pill-outline' : 'secondary-btn slim'}
                        onClick={() => setSelectedGuideKey(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <ol className="upgrade-steps-list" style={{ marginTop: 8 }}>
                  {activeGuide.steps.map((stepText, idx) => (
                    <li key={idx}>{stepText}</li>
                  ))}
                </ol>
                <div className="workflow-toolbar" style={{ marginTop: 8, justifyContent: 'space-between' }}>
                  {!likelyAlreadyInstalledOnBrowser ? (
                    <button type="button" className="secondary-btn slim" onClick={handleMarkInstalledManually}>
                      我已添加到桌面（防重复提示）
                    </button>
                  ) : (
                    <button type="button" className="secondary-btn slim" onClick={() => setShowManualStepsAnyway(false)}>
                      返回已安装提示
                    </button>
                  )}
                  {likelyAlreadyInstalledOnBrowser && isChromiumDesktop && (
                    <button type="button" className="secondary-btn slim" onClick={() => setShowUpgradeGuide((v) => !v)}>
                      {showUpgradeGuide ? '收起换标说明' : '查看换标步骤'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {showUpgradeGuide && isChromiumDesktop && (
              <div className="td-card upgrade-steps-card">
                <strong>更换已安装桌面图标步骤</strong>
                <ol className="upgrade-steps-list">
                  <li>在已安装的应用窗口右上角点 <code>⋮ / ⋯</code> → 选择「卸载 {brandName}」（不勾选清除数据）；</li>
                  <li>回到本页刷新后点击一键安装即可换上新图标。</li>
                </ol>
                <div className="workflow-toolbar">
                  <button type="button" className="secondary-btn slim" onClick={() => handleCopyText('chrome-apps', 'chrome://apps')}>
                    {copyId === 'chrome-apps' ? '✓ 已复制' : '复制 chrome://apps'}
                  </button>
                  <button type="button" className="secondary-btn slim" onClick={() => handleCopyText('edge-apps', 'edge://apps')}>
                    {copyId === 'edge-apps' ? '✓ 已复制' : '复制 edge://apps'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'native' && (
          <div className="app-hub-pane">
            <div className="td-card td-highlight-card">
              <div className="td-card-head">
                <div>
                  <strong>独立桌面客户端（macOS .dmg / Windows .exe）</strong>
                  <p>内置离线运行时与系统级密钥保险箱，与网页版互不冲突。</p>
                </div>
                <div className="workflow-toolbar">
                  {versionInfo?.releases?.latestReleaseUrl && (
                    <button
                      type="button"
                      className="primary-btn"
                      onClick={() => window.open(versionInfo.releases.latestReleaseUrl, '_blank', 'noopener,noreferrer')}
                    >
                      下载客户端安装包
                    </button>
                  )}
                  {versionInfo?.canViewSourceBuild === true && (
                    <button type="button" className="secondary-btn" disabled={busyZip} onClick={handleExportBrandIconBundle}>
                      {busyZip ? '打包中…' : '导出图标包 (.zip)'}
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="native-platform-grid">
              {[
                {
                  id: 'mac-arm64',
                  title: 'macOS · Apple Silicon (M1–M4)',
                  ext: '.dmg / .zip 安装包',
                  recommended: env.os === 'mac',
                  canBuildFromSource: versionInfo?.canViewSourceBuild === true,
                  cmd: versionInfo?.buildCommands?.find((c) => c.id === 'mac-arm64')?.gitCommand || '',
                },
                {
                  id: 'mac-x64',
                  title: 'macOS · Intel (x64)',
                  ext: '.dmg / .zip 安装包',
                  recommended: false,
                  canBuildFromSource: versionInfo?.canViewSourceBuild === true,
                  cmd: versionInfo?.buildCommands?.find((c) => c.id === 'mac-x64')?.gitCommand || '',
                },
                {
                  id: 'win-x64',
                  title: 'Windows 10/11 · 标准 x64',
                  ext: 'NSIS .exe 安装程序',
                  recommended: env.os === 'win',
                  canBuildFromSource: versionInfo?.canViewSourceBuild === true,
                  cmd: versionInfo?.buildCommands?.find((c) => c.id === 'win-x64')?.gitCommand || '',
                },
                {
                  id: 'win-arm64',
                  title: 'Windows · ARM64',
                  ext: 'NSIS .exe 安装程序',
                  recommended: false,
                  canBuildFromSource: versionInfo?.canViewSourceBuild === true,
                  cmd: versionInfo?.buildCommands?.find((c) => c.id === 'win-arm64')?.gitCommand || '',
                },
              ].map((item) => (
                <article key={item.id} className={`td-card native-pkg-card ${item.recommended ? 'recommended' : ''}`}>
                  <div className="td-card-head">
                    <div>
                      <strong>{item.title}</strong>
                      <small className="workflow-muted" style={{ display: 'block' }}>{item.ext}</small>
                    </div>
                    {item.recommended && <span className="td-role-tag">当前系统</span>}
                  </div>
                  {item.canBuildFromSource && item.cmd && (
                    <>
                      <pre className="td-code-block"><code>{item.cmd}</code></pre>
                      <div className="workflow-toolbar">
                        <button type="button" className="secondary-btn slim" onClick={() => handleCopyText(item.id, item.cmd)}>
                          {copyId === item.id ? '✓ 已复制' : '复制编译命令'}
                        </button>
                      </div>
                    </>
                  )}
                </article>
              ))}
            </div>
          </div>
        )}

        {tab === 'qrcode' && (
          <div className="app-hub-pane">
            <div className="td-card mobile-qr-card" style={{ justifyItems: 'center', textAlign: 'center' }}>
              <strong>用手机或平板扫码打开工作台</strong>
              {qrSvg ? (
                <div className="qr-frame" dangerouslySetInnerHTML={{ __html: qrSvg }} />
              ) : (
                <small className="workflow-muted">请输入有效访问地址</small>
              )}
              <label className="td-field" style={{ width: '100%', maxWidth: 360, textAlign: 'left' }}>
                <span>扫码目标地址</span>
                <input
                  type="text"
                  value={mobileUrlDraft}
                  onChange={(e) => setMobileUrlDraft(e.target.value)}
                  placeholder="https://studio.example.com 或 http://192.168.x.x:8798"
                />
              </label>
              <small className="workflow-muted">手机浏览器打开后，在「系统 ⌄ → 应用下载与多端安装」即可按当前浏览器步骤添加到主屏幕。</small>
            </div>
          </div>
        )}
      </section>
    </WorkflowModal>
  )
}
