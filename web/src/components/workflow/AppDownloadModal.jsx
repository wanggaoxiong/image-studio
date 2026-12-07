import React, { useEffect, useMemo, useState } from 'react'
import JSZip from 'jszip'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { copyTextSafely } from '../../clipboard.mjs'
import { encodePngBuffersToIco, getDefaultBrandLogoUrl } from '../../../shared/brand-logo.mjs'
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

function detectClientPlatform() {
  if (typeof navigator === 'undefined') return { os: 'desktop', label: '桌面设备' }
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod/i.test(ua)) return { os: 'ios', label: 'iPhone / iPad (iOS)' }
  if (/Android/i.test(ua)) return { os: 'android', label: 'Android 手机/平板' }
  if (/Mac OS X|Macintosh/i.test(ua)) return { os: 'mac', label: 'macOS (Mac 电脑)' }
  if (/Windows/i.test(ua)) return { os: 'win', label: 'Windows 电脑' }
  return { os: 'linux', label: 'Linux / Ubuntu 桌面' }
}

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
  onTriggerPwaInstall,
  onOpenBrandStudio,
  onClose,
}) {
  const platform = useMemo(detectClientPlatform, [])
  const [tab, setTab] = useState(() => (platform.os === 'ios' || platform.os === 'android' ? 'mobile' : 'webapp'))
  const [versionInfo, setVersionInfo] = useState(null)
  const [relatedInstalled, setRelatedInstalled] = useState(false)
  const [savedInstallMeta, setSavedInstallMeta] = useState(readPwaInstallMeta)
  const [showUpgradeGuide, setShowUpgradeGuide] = useState(false)
  const [mobileUrlDraft, setMobileUrlDraft] = useState('')
  const [copyId, setCopyId] = useState('')
  const [busyZip, setBusyZip] = useState(false)
  const [notice, setNotice] = useState('')

  const brandName = brandLogo?.brandName?.trim() || 'Image Studio'
  const appIconUrl = brandLogo?.darkSvgDataUrl || brandLogo?.svgDataUrl || getDefaultBrandLogoUrl(brandLogo?.accentColor || '#4B7BF5', 'dark')
  const isChromiumBrowser = typeof window !== 'undefined' && /Chrome|Chromium|Edg\//i.test(navigator.userAgent || '') && !/OPR\//i.test(navigator.userAgent || '')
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
  const currentVersion = versionInfo?.version || '1.5.0'

  // Detect whether Web App is already installed on this machine (eliminates "vanished install button" confusion!)
  const likelyAlreadyInstalledOnBrowser =
    !isElectronDesktop &&
    !isStandalonePwa &&
    !pwaPrompt &&
    (relatedInstalled || Boolean(savedInstallMeta) || (isChromiumBrowser && platform.os !== 'ios'))

  const hasConflictOrUpdate = Boolean(
    savedInstallMeta && (
      savedInstallMeta.version !== currentVersion ||
      savedInstallMeta.brandHash !== currentBrandHash ||
      savedInstallMeta.brandName !== brandName
    ),
  )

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
      setNotice(`✓ 已将「${brandName}」安装到系统应用列表，桌面与启动台已同步当前自定义图标！`)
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
      zip.file('README.txt', `${brandName} 全平台应用图标资产包\n- icon-192.png / icon-512.png: Web App / Android / Linux 图标\n- apple-touch-icon.png: iOS / iPadOS 主屏幕图标\n- brand-logo.ico: Windows 原生安装包多尺寸图标\n`)
      const blob = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${brandName.replace(/\s+/g, '-')}-app-icons.zip`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 500)
      setNotice('✓ 已导出当前自定义品牌全端应用图标包 (.zip)')
    } finally {
      setBusyZip(false)
    }
  }

  const qrSvg = useMemo(() => {
    const target = mobileUrlDraft.trim() || (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8798')
    try {
      return renderQrCodeSvg(target, { pixelSize: 164 })
    } catch {
      return ''
    }
  }, [mobileUrlDraft])

  return (
    <WorkflowModal label="下载与多端应用安装中心" onClose={onClose}>
      <section className="workflow-dialog app-hub-dialog">
        <header className="td-modal-header">
          <div>
            <h2>应用下载与多端安装中心</h2>
            <p>支持将当前 Web 工作台一键安装为桌面/手机独立应用（自动继承您设定的自定义品牌 Logo 与名称），或下载 Mac / Windows 原生安装包。</p>
          </div>
          <button type="button" className="td-close-btn" onClick={onClose}>关闭</button>
        </header>

        <div className="mode-switch-bar app-hub-tabs" role="tablist" aria-label="终端安装类型">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'webapp'}
            className={`mode-pill ${tab === 'webapp' ? 'active' : ''}`}
            onClick={() => setTab('webapp')}
          >
            当前设备直装应用 (Web App)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'native'}
            className={`mode-pill ${tab === 'native' ? 'active' : ''}`}
            onClick={() => setTab('native')}
          >
            Mac / Windows 原生客户端
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'mobile'}
            className={`mode-pill ${tab === 'mobile' ? 'active' : ''}`}
            onClick={() => setTab('mobile')}
          >
            手机与平板端 (iOS / Android)
          </button>
        </div>

        {notice && <div className="td-alert ok" role="status">{notice}</div>}

        {tab === 'webapp' && (
          <div className="app-hub-pane">
            {/* Live Custom App Icon Preview Card */}
            <div className="app-icon-showcase">
              <img src={appIconUrl} alt={brandName} className="app-icon-dock-preview" />
              <div className="app-icon-meta">
                <div className="app-icon-title-row">
                  <strong>{brandName}</strong>
                  <span className="td-role-tag">v{currentVersion}</span>
                  <span className="workflow-muted">当前识别设备：{platform.label}</span>
                </div>
                <p>
                  安装后将在 <strong>{platform.os === 'mac' ? 'macOS 启动台 (Launchpad) 与程序坞' : platform.os === 'win' ? 'Windows 开始菜单与桌面' : '系统桌面'}</strong> 生成无浏览器地址栏的独立应用窗口，图标与名称自动采用左侧您自定义的品牌样式。
                </p>
              </div>
              {onOpenBrandStudio && (
                <button
                  type="button"
                  className="secondary-btn slim"
                  onClick={() => { onClose?.(); onOpenBrandStudio() }}
                >
                  修改 App 图标/名称
                </button>
              )}
            </div>

            {/* Smart Conflict / Already-Installed / Ready-to-Install State Machine */}
            {isElectronDesktop ? (
              <div className="td-card">
                <strong>✓ 当前已运行于原生独立桌面客户端（Electron）</strong>
                <p className="workflow-muted">您正在使用完整的本机独立客户端，无需重复安装网页版应用。如需更新客户端安装包，请切换至上方「Mac / Windows 原生客户端」标签。</p>
              </div>
            ) : isStandalonePwa ? (
              <div className="td-card">
                <div className="td-card-head">
                  <div>
                    <strong>✓ 当前已在独立桌面应用（Web App）窗口中运行</strong>
                    <p>
                      {hasConflictOrUpdate
                        ? `检测到品牌图标或版本已更新（当前 ${brandName} · v${currentVersion}）。若系统任务栏/启动台仍缓存旧图标，可按下方步骤刷新注册。`
                        : '功能、项目数据与服务端实时同步，自动热更新无需重新下载安装包。'}
                    </p>
                  </div>
                  <button type="button" className="secondary-btn slim" onClick={() => setShowUpgradeGuide((v) => !v)}>
                    {showUpgradeGuide ? '收起图标刷新说明' : '图标未更新？查看同步方法'}
                  </button>
                </div>
              </div>
            ) : pwaPrompt ? (
              <div className="td-card td-highlight-card">
                {savedInstallMeta ? (
                  <>
                    <div className="conflict-banner">
                      <strong>检测到本机曾安装过应用记录（{savedInstallMeta.brandName || '旧版'} · v{savedInstallMeta.version || '旧版'}）</strong>
                      <p>您可以选择使用最新品牌图标（<strong>{brandName}</strong>）重新安装覆盖，或取消以保留当前环境。</p>
                    </div>
                    <div className="workflow-toolbar">
                      <button type="button" className="primary-btn" onClick={handleInstallClick}>
                        升级 / 使用新图标重新安装
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="td-card-head">
                    <div>
                      <strong>准备就绪 · 支持一键直装到本机桌面</strong>
                      <p>体积不足 1MB，秒装秒开，项目与浏览器本地存储同源互通。</p>
                    </div>
                    <button type="button" className="primary-btn" onClick={handleInstallClick}>
                      立即安装「{brandName}」应用
                    </button>
                  </div>
                )}
              </div>
            ) : likelyAlreadyInstalledOnBrowser ? (
              <div className="td-card conflict-card">
                <div className="td-card-head">
                  <div>
                    <strong>检测到本机已安装桌面应用（冲突与升级检测）</strong>
                    <p>
                      浏览器检测到您的电脑（如 macOS 启动台或 Chrome 应用列表）<strong>已存在已安装的同源应用实例</strong>，因此默认隐藏了重复安装弹窗以防图标冲突。
                    </p>
                  </div>
                  <div className="workflow-toolbar">
                    <button type="button" className="primary-btn slim" onClick={() => setShowUpgradeGuide((v) => !v)}>
                      {showUpgradeGuide ? '收起换标步骤' : '换标升级步骤'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="td-card">
                <strong>当前浏览器手动添加到桌面方法</strong>
                <p className="workflow-muted">
                  {platform.os === 'mac'
                    ? 'macOS Safari：点击浏览器顶栏「文件 → 添加到程序坞 (Add to Dock…)」，即可生成带当前自定义 Logo 的独立桌面应用。'
                    : '点击浏览器右上角菜单「⋯ → 应用 / 保存并分享 → 安装此站点为应用」，即可生成独立桌面图标。'}
                </p>
              </div>
            )}

            {showUpgradeGuide && (
              <div className="td-card upgrade-steps-card">
                <strong>如何将已安装的旧桌面应用（如旧粉色相机图标）升级为最新自定义 Logo？</strong>
                <ol className="upgrade-steps-list">
                  <li>
                    <strong>第 1 步 · 移除旧图标缓存</strong>：在 Chrome / Edge 地址栏右侧点击「在应用中打开」图标打开旧窗口，点击窗口右上角 <code>⋮</code> → 选择 <strong>「卸载 {brandName}…」</strong>（或复制下方管理地址在浏览器新标签页打开，右键旧图标点卸载，<em>注：不要勾选清除浏览数据，您的项目作品 100% 安全保留</em>）。
                  </li>
                  <li>
                    <strong>第 2 步 · 一键安装新图标版</strong>：卸载后回到当前页面刷新，上方即会出现蓝色的 <strong>「立即安装『{brandName}』应用」</strong> 按钮，点击后启动台与桌面即刻换上最新自定义品牌 Logo！
                  </li>
                </ol>
                <div className="workflow-toolbar">
                  <button type="button" className="secondary-btn slim" onClick={() => handleCopyText('chrome-apps', 'chrome://apps')}>
                    {copyId === 'chrome-apps' ? '✓ 已复制 chrome://apps' : '复制 chrome://apps'}
                  </button>
                  <button type="button" className="secondary-btn slim" onClick={() => handleCopyText('edge-apps', 'edge://apps')}>
                    {copyId === 'edge-apps' ? '✓ 已复制 edge://apps' : '复制 edge://apps'}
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
                  <strong>独立桌面原生安装包（macOS .dmg / Windows .exe）</strong>
                  <p>内置离线 Node + Electron 运行时与系统级 Keychain/DPAPI 密钥保险箱，与网页版应用物理隔离、互不冲突。</p>
                </div>
                <div className="workflow-toolbar">
                  {versionInfo?.releases?.latestReleaseUrl && (
                    <button
                      type="button"
                      className="primary-btn"
                      onClick={() => window.open(versionInfo.releases.latestReleaseUrl, '_blank', 'noopener,noreferrer')}
                    >
                      前往 GitHub Releases 下载安装包
                    </button>
                  )}
                  {versionInfo?.canViewSourceBuild === true && (
                    <button type="button" className="secondary-btn" disabled={busyZip} onClick={handleExportBrandIconBundle}>
                      {busyZip ? '打包中…' : '下载自定义品牌打包图标集 (.zip)'}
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
                  recommended: platform.os === 'mac',
                  canBuildFromSource: versionInfo?.canViewSourceBuild === true,
                  cmd: versionInfo?.buildCommands?.find((c) => c.id === 'mac-arm64')?.gitCommand || '',
                },
                {
                  id: 'mac-x64',
                  title: 'macOS · Intel 处理器 (x64)',
                  ext: '.dmg / .zip 安装包',
                  recommended: false,
                  canBuildFromSource: versionInfo?.canViewSourceBuild === true,
                  cmd: versionInfo?.buildCommands?.find((c) => c.id === 'mac-x64')?.gitCommand || '',
                },
                {
                  id: 'win-x64',
                  title: 'Windows 10/11 · 标准 x64',
                  ext: 'NSIS .exe 安装程序',
                  recommended: platform.os === 'win',
                  canBuildFromSource: versionInfo?.canViewSourceBuild === true,
                  cmd: versionInfo?.buildCommands?.find((c) => c.id === 'win-x64')?.gitCommand || '',
                },
                {
                  id: 'win-arm64',
                  title: 'Windows · Surface / ARM64',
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
                    {item.recommended && <span className="td-role-tag">当前设备匹配</span>}
                  </div>
                  {item.canBuildFromSource && item.cmd && (
                    <>
                      <pre className="td-code-block"><code>{item.cmd}</code></pre>
                      <div className="workflow-toolbar">
                        <button type="button" className="secondary-btn slim" onClick={() => handleCopyText(item.id, item.cmd)}>
                          {copyId === item.id ? '✓ 已复制本机编译命令' : '复制本机一键编译命令'}
                        </button>
                      </div>
                    </>
                  )}
                </article>
              ))}
            </div>
          </div>
        )}

        {tab === 'mobile' && (
          <div className="app-hub-pane">
            <div className="mobile-install-grid">
              <div className="td-card mobile-qr-card">
                <strong>扫码在手机 / iPad 打开并安装</strong>
                {qrSvg ? (
                  <div className="qr-frame" dangerouslySetInnerHTML={{ __html: qrSvg }} />
                ) : (
                  <small className="workflow-muted">请输入有效访问地址</small>
                )}
                <label className="td-field" style={{ width: '100%' }}>
                  <span>手机扫码访问地址（可切换局域网 IP 或公网域名）</span>
                  <input
                    type="text"
                    value={mobileUrlDraft}
                    onChange={(e) => setMobileUrlDraft(e.target.value)}
                    placeholder="https://studio.example.com 或 http://192.168.1.x:8798"
                  />
                </label>
                {versionInfo?.studioMode === 'desktop' && versionInfo?.listenHost === '127.0.0.1' && /192\.168\.|10\.|172\./.test(mobileUrlDraft) && (
                  <small className="workflow-muted">
                    提示：当前本机模式仅监听 <code>127.0.0.1</code>；若需手机同 Wi-Fi 扫码直连，可在终端运行 <code>npm run start:lan</code>。
                  </small>
                )}
              </div>

              <div className="mobile-steps-stack">
                <div className="td-card">
                  <strong>iPhone / iPad (iOS Safari) 安装步骤</strong>
                  <ol className="upgrade-steps-list">
                    <li>使用相机或 Safari 扫码打开上方工作台网址；</li>
                    <li>点击 Safari 底部中央的 <strong>「分享 (向上箭头图标)」</strong>；</li>
                    <li>上滑找到并点击 <strong>「添加到主屏幕 (Add to Home Screen)」</strong> → 点击右上角「添加」，手机桌面即刻生成带您自定义 Logo 的全屏应用！</li>
                  </ol>
                </div>

                <div className="td-card">
                  <strong>Android 手机 / 平板 (Chrome / Edge) 安装步骤</strong>
                  <ol className="upgrade-steps-list">
                    <li>使用 Chrome 或系统浏览器扫码打开网址；</li>
                    <li>点击页面弹出的「安装应用」横幅，或点击右上角菜单 <code>⋮</code> → <strong>「安装应用 / 添加到主屏幕」</strong>；</li>
                    <li>安装后拥有底部三栏单手原生交互壳层与 16px 防缩放输入体验。</li>
                  </ol>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </WorkflowModal>
  )
}
