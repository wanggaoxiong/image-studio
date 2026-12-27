import React, { useEffect, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { copyTextSafely } from '../../clipboard.mjs'

function formatBuildTime(value) {
  if (!value) return '未记录'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return value
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date)
}

function openExternalUrl(url) {
  if (!url) return
  if (window.desktopBridge?.openExternal) {
    window.desktopBridge.openExternal(url).catch(() => {})
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

export default function BuildVersionDialog({ onClose }) {
  const [info, setInfo] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [sourceMode, setSourceMode] = useState('source')
  const [copyState, setCopyState] = useState({})

  useEffect(() => {
    let ignore = false
    async function load() {
      setLoading(true)
      setError('')
      try {
        const response = await apiFetch('/api/system/version')
        const data = await response.json()
        if (!response.ok) throw new Error(data?.error || `加载失败（${response.status}）`)
        if (!ignore) setInfo(data)
      } catch (cause) {
        if (!ignore) setError(cause.message || '无法读取关于与更新信息。')
      } finally {
        if (!ignore) setLoading(false)
      }
    }
    load()
    return () => { ignore = true }
  }, [])

  async function handleCopy(id, command) {
    const result = await copyTextSafely(command)
    setCopyState((prev) => ({
      ...prev,
      [id]: result.ok
        ? { status: 'copied', message: '✓ 已复制' }
        : { status: 'failed', message: result.error || '复制失败，请手动选中复制' },
    }))
    if (result.ok) {
      window.setTimeout(() => {
        setCopyState((prev) => (prev[id]?.status === 'copied' ? { ...prev, [id]: null } : prev))
      }, 2400)
    }
  }

  const commands = info?.buildCommands || []

  return (
    <WorkflowModal label="关于与更新" onClose={onClose}>
      <section className="workflow-dialog build-version-dialog">
        <header>
          <div>
            <h2>{info?.productName || 'Image Studio'} · 关于与更新</h2>
            <p>查看当前版本与可用安装包。</p>
          </div>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        {loading && <p className="workflow-muted" role="status">正在读取当前实例版本信息…</p>}
        {error && <p className="project-save-error" role="alert">{error}</p>}

        {info && !info.canViewSourceBuild && <div className="build-release-bar">
          <strong>v{info.version} · {info.channel}</strong>
          {info.offline ? <span>纯本地模式，不联网检查更新</span> :
            <button onClick={() => openExternalUrl(info.releases.latestReleaseUrl)}>查看官方发布版本</button>}
        </div>}
        {info?.canViewSourceBuild && (
          <>
            <section className="build-meta-grid" aria-label="当前版本元数据">
              <div>
                <span>版本号</span>
                <strong>v{info.version}</strong>
              </div>
              <div>
                <span>发布标签 / 通道</span>
                <strong>{info.gitTag || '开发构建'} · {info.channel || 'dev'}</strong>
              </div>
              <div>
                <span>Commit</span>
                <strong>{info.gitShortSha || '无 Git 元数据'}{info.branch ? ` (${info.branch})` : ''}</strong>
              </div>
              <div>
                <span>构建时间</span>
                <strong>{formatBuildTime(info.buildTime)}</strong>
              </div>
              <div>
                <span>运行环境</span>
                <strong>{info.runtime?.platform} / {info.runtime?.arch} · Node {info.runtime?.node}</strong>
              </div>
              <div>
                <span>GitHub 仓库</span>
                <strong>{info.repository}</strong>
              </div>
            </section>

            <section className="build-release-bar" aria-label="源码包与安装包发布入口">
              <div>
                <strong>GitHub Releases（四平台安装包 + 源码包）</strong>
                <small>
                  源码包：{info.releases?.sourceBundleFilename || 'Image-Studio-source.zip'} · 含 {info.releases?.checksumsFilename || 'SHA256SUMS.txt'}；解压后可运行 <code>node scripts/verify-source.mjs</code> 校验完整性。
                </small>
              </div>
              <div className="workflow-toolbar">
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => openExternalUrl(info.releases?.latestReleaseUrl)}
                >
                  打开最新 Release / 下载源码包
                </button>
                <button
                  type="button"
                  onClick={() => openExternalUrl(info.releases?.repositoryUrl)}
                >
                  GitHub 源码仓库
                </button>
              </div>
            </section>

            <section className="build-commands-section" aria-label="多平台编译与部署命令">
              <div className="build-commands-head">
                <div>
                  <h3>跨平台编译与部署命令</h3>
                  <small>不包含任何 API Key 或个人配置；可直接复制到目标主机终端执行。</small>
                </div>
                <div className="workflow-toolbar" role="group" aria-label="命令来源模式">
                  <button
                    type="button"
                    aria-pressed={sourceMode === 'source'}
                    onClick={() => setSourceMode('source')}
                  >
                    最小源码包解压编译
                  </button>
                  <button
                    type="button"
                    aria-pressed={sourceMode === 'git'}
                    onClick={() => setSourceMode('git')}
                  >
                    GitHub 克隆编译
                  </button>
                </div>
              </div>

              <div className="build-command-list">
                {commands.map((item) => {
                  const commandText = sourceMode === 'git' ? item.gitCommand : item.sourceCommand
                  const feedback = copyState[item.id]
                  return (
                    <article key={item.id} className="build-command-card">
                      <div className="build-command-card-head">
                        <strong>{item.label}</strong>
                        <button
                          type="button"
                          onClick={() => handleCopy(item.id, commandText)}
                        >
                          {feedback?.status === 'copied' ? feedback.message : '复制命令'}
                        </button>
                      </div>
                      <pre><code>{commandText}</code></pre>
                      {feedback?.status === 'failed' && (
                        <small className="build-copy-error" role="alert">{feedback.message}</small>
                      )}
                      {item.notes && <small>{item.notes}</small>}
                    </article>
                  )
                })}
              </div>
            </section>
          </>
        )}
      </section>
    </WorkflowModal>
  )
}
