import React, { useCallback, useEffect, useRef, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { copyTextSafely } from '../../clipboard.mjs'
import { formatUsdFromMicros, usdToMicros } from '../../../shared/finops-estimator.mjs'

// Owner-Exclusive Admin Console (Phase 3):
// 1) Releases & Self-Healing Guardian Sidecar Upgrade/Rollback (bounded <5s + async job polling + Clean-Slate Lock)
// 2) Minimal Source Bundle & Multi-Platform Build Commands/Scripts
// 3) Custom Model Registration, Orthogonal BYOK Switch, FinOps Budgets & Orphan Asset GC
// 4) Team RBAC (Owner/Admin/Creator/Viewer), Quotas, Instant Freeze & 4-Layer Telemetry Ledger
export default function OwnerAdminConsole({ onClose, onSettingsChanged }) {
  const [tab, setTab] = useState('releases')
  const [overview, setOverview] = useState(null)
  const [releases, setReleases] = useState([])
  const [telemetry, setTelemetry] = useState(null)
  const [users, setUsers] = useState([])
  const [gcReport, setGcReport] = useState(null)
  const [customModels, setCustomModels] = useState([])
  const [activeJob, setActiveJob] = useState(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copyId, setCopyId] = useState('')
  const pollTimer = useRef(null)

  const [targetImageDraft, setTargetImageDraft] = useState('')
  const [newUser, setNewUser] = useState({ username: '', displayName: '', password: '', role: 'creator', quotaUsd: '10' })
  const [newModel, setNewModel] = useState({ id: '', label: '', provider: 'custom-openai', customSize: true, transparent: false, priceUsd: '0.03', authHeader: 'bearer' })
  const [budgetDraft, setBudgetDraft] = useState({ peakUsd: '0.30', dailyUsd: '0', monthlyUsd: '0', allowByok: true })

  const loadOverview = useCallback(async () => {
    setError('')
    try {
      const [ovRes, provRes] = await Promise.all([
        apiFetch('/api/admin/overview'),
        apiFetch('/api/providers'),
      ])
      const ov = await ovRes.json()
      if (!ovRes.ok) throw new Error(ov.error || '无权访问管理控制台')
      setOverview(ov)
      if (ov.settings) {
        setBudgetDraft({
          peakUsd: ((ov.settings.singlePeakWarnMicros || 0) / 1_000_000).toFixed(2),
          dailyUsd: ((ov.settings.dailyBudgetMicros || 0) / 1_000_000).toFixed(2),
          monthlyUsd: ((ov.settings.monthlyBudgetMicros || 0) / 1_000_000).toFixed(2),
          allowByok: ov.settings.allowByok !== false,
        })
      }
      if (ov.guardian?.activeJob) setActiveJob(ov.guardian.activeJob)
      if (provRes.ok) {
        const pd = await provRes.json()
        setCustomModels(pd.customModels || [])
      }
    } catch (err) {
      setError(err.message || '读取管理状态失败')
    }
  }, [])

  useEffect(() => {
    loadOverview()
    return () => clearInterval(pollTimer.current)
  }, [loadOverview])

  useEffect(() => {
    if (tab === 'releases' && !releases.length) {
      apiFetch('/api/admin/releases').then((r) => r.json()).then((d) => setReleases(d.releases || [])).catch(() => {})
    }
    if (tab === 'team') {
      apiFetch('/api/admin/users').then((r) => r.json()).then((d) => setUsers(d.users || [])).catch(() => {})
    }
    if (tab === 'telemetry') {
      apiFetch('/api/admin/telemetry?hours=24').then((r) => r.json()).then(setTelemetry).catch(() => {})
    }
  }, [releases.length, tab])

  function pollGuardianJob(jobId) {
    clearInterval(pollTimer.current)
    pollTimer.current = setInterval(async () => {
      try {
        const res = await apiFetch(`/api/admin/jobs/${encodeURIComponent(jobId)}`)
        const job = await res.json()
        if (res.ok) {
          setActiveJob(job)
          if (job.status !== 'running') {
            clearInterval(pollTimer.current)
            await loadOverview()
          }
        }
      } catch {
        clearInterval(pollTimer.current)
      }
    }, 1200)
  }

  async function triggerUpgrade(targetDigest) {
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/admin/upgrade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetDigest }),
      })
      const job = await res.json()
      if (!res.ok && res.status !== 202) throw new Error(job.error || '启动升级失败')
      setActiveJob(job)
      setNotice('已启动异步自愈升级，正在轮询探活确认结果…')
      pollGuardianJob(job.id)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function triggerRollback() {
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/admin/rollback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const job = await res.json()
      if (!res.ok && res.status !== 202) throw new Error(job.error || '启动回滚失败')
      setActiveJob(job)
      setNotice('已启动异步回滚，正在验证服务恢复…')
      pollGuardianJob(job.id)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleCleanSlate() {
    if (!window.confirm('执行正式环境净库？系统将先备份数据库快照，清除演示数据并写入持久化防回流锁。')) return
    setBusy(true); setError('')
    try {
      const res = await apiFetch('/api/admin/clean-slate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '净库失败')
      setNotice(`✓ 已完成备份 (${data.backupFilename}) 并锁定净库，已清理 ${data.removedDemoProjects} 个演示项目。`)
      await loadOverview()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function saveGovernanceSettings() {
    setBusy(true); setError('')
    try {
      const res = await apiFetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          allowByok: budgetDraft.allowByok,
          singlePeakWarnMicros: usdToMicros(budgetDraft.peakUsd),
          dailyBudgetMicros: usdToMicros(budgetDraft.dailyUsd),
          monthlyBudgetMicros: usdToMicros(budgetDraft.monthlyUsd),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '保存失败')
      setNotice('✓ 已更新双轨密钥开关与 FinOps 预算阈值')
      onSettingsChanged?.(data.settings)
      await loadOverview()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function addCustomModel(e) {
    e.preventDefault()
    if (!newModel.id.trim()) return
    setBusy(true); setError('')
    try {
      const res = await apiFetch('/api/models/custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: newModel.id.trim(),
          label: newModel.label.trim() || newModel.id.trim(),
          provider: newModel.provider,
          customSize: newModel.customSize,
          transparent: newModel.transparent,
          basePriceMicros: usdToMicros(newModel.priceUsd),
          authHeader: newModel.authHeader,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '注册模型失败')
      setCustomModels(data.customModels || [])
      setNewModel({ id: '', label: '', provider: 'custom-openai', customSize: true, transparent: false, priceUsd: '0.03', authHeader: 'bearer' })
      setNotice('✓ 已注册自定义模型，可在连接设置中直接选用')
      onSettingsChanged?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function removeCustomModel(id) {
    const res = await apiFetch('/api/models/custom', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    if (res.ok) {
      const data = await res.json()
      setCustomModels(data.customModels || [])
      onSettingsChanged?.()
    }
  }

  async function scanGc() {
    setBusy(true); setError('')
    try {
      const data = window.desktopBridge?.assetsGc
        ? await window.desktopBridge.assetsGc.scan()
        : await (await apiFetch('/api/assets/gc-scan')).json()
      setGcReport(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function sweepGc() {
    setBusy(true); setError('')
    try {
      const data = window.desktopBridge?.assetsGc
        ? await window.desktopBridge.assetsGc.sweep()
        : await (await apiFetch('/api/assets/gc-sweep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json()
      setNotice(`✓ 已安全清理 ${data.deletedCount} 个孤儿资产，释放 ${(data.freedBytes / 1024).toFixed(1)} KB（已保护近期新文件 ${data.protectedRecentCount} 个）。`)
      await scanGc()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function createMember(e) {
    e.preventDefault()
    if (!newUser.username.trim() || newUser.password.length < 8) return
    setBusy(true); setError('')
    try {
      const res = await apiFetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUser.username.trim(),
          displayName: newUser.displayName.trim(),
          password: newUser.password,
          role: newUser.role,
          monthlyQuotaMicros: usdToMicros(newUser.quotaUsd),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '创建成员失败')
      setNewUser({ username: '', displayName: '', password: '', role: 'creator', quotaUsd: '10' })
      const list = await (await apiFetch('/api/admin/users')).json()
      setUsers(list.users || [])
      setNotice(`✓ 已创建成员 ${data.user.username}`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function mutateMember(action, user, extra = {}) {
    setBusy(true); setError('')
    try {
      const endpoint = action === 'delete' ? '/api/admin/users/delete' : '/api/admin/users/update'
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, ...extra }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '操作失败')
      const list = await (await apiFetch('/api/admin/users')).json()
      setUsers(list.users || [])
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function copyCmd(id, text) {
    const res = await copyTextSafely(text)
    if (res.ok) {
      setCopyId(id)
      setTimeout(() => setCopyId((curr) => (curr === id ? '' : curr)), 2200)
    } else {
      setError(res.error || '请手动复制命令')
    }
  }

  async function downloadBuildScript(targetId) {
    const res = await apiFetch(`/api/admin/build-script?target=${encodeURIComponent(targetId)}`)
    if (!res.ok) return
    const blob = await res.blob()
    const disp = res.headers.get('content-disposition') || ''
    const match = /filename="([^"]+)"/.exec(disp)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = match ? match[1] : `build-${targetId}.sh`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 400)
  }

  const vInfo = overview?.versionInfo

  return (
    <WorkflowModal label="Owner 管理控制台" onClose={onClose}>
      <section className="workflow-dialog admin-console-dialog">
        <header>
          <div>
            <h2>Owner 管理控制台</h2>
            <p>版本自愈升级、最小源码包与多平台编译脚本、双轨密钥与自定义模型、成员 RBAC 及四层 FinOps 遥测。</p>
          </div>
          <button type="button" onClick={onClose}>关闭</button>
        </header>

        <div className="workflow-toolbar" role="tablist" aria-label="管理端分区">
          {[
            ['releases', '版本与自愈发布'],
            ['source', '源码包与编译命令'],
            ['governance', '模型扩展 · 预算 · 资产GC'],
            ['team', '成员 RBAC 与配额'],
            ['telemetry', 'FinOps 四层账本'],
          ].map(([key, label]) => (
            <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
        </div>

        {error && <p className="project-save-error" role="alert">{error}</p>}
        {notice && <p className="completion-notice" role="status">{notice}</p>}

        {tab === 'releases' && vInfo && (
          <div className="admin-section">
            <div className="build-meta-grid">
              <div><span>当前版本</span><strong>v{vInfo.version} ({vInfo.gitShortSha || 'local'})</strong></div>
              <div><span>运行模式 / 存储</span><strong>{vInfo.studioMode} · {vInfo.topology?.dbDriver}</strong></div>
              <div><span>Guardian 当前镜像</span><strong>{overview?.guardian?.currentDigest || '本地单机运行'}</strong></div>
              <div><span>净库锁状态</span><strong>{overview?.settings?.productionCleanSlate ? '已锁定（防回灌）' : '开发态'}</strong></div>
            </div>

            {overview?.guardianConfigured && (
              <div className="admin-upgrade-box">
                <input
                  type="text"
                  value={targetImageDraft}
                  onChange={(e) => setTargetImageDraft(e.target.value)}
                  placeholder="输入目标镜像，如 ghcr.io/wanggaoxiong/image-studio:v1.5.1"
                />
                <button type="button" className="primary-btn" disabled={busy || !targetImageDraft.trim()} onClick={() => triggerUpgrade(targetImageDraft)}>
                  一键自愈升级
                </button>
                <button type="button" disabled={busy || !overview?.guardian?.prevDigest} onClick={triggerRollback}>
                  回滚至上一健康版
                </button>
              </div>
            )}

            {activeJob && (
              <div className="admin-job-log">
                <strong>异步部署任务 ({activeJob.status}) · 阶段：{activeJob.stage}</strong>
                <pre>{(activeJob.logs || []).join('\n')}</pre>
              </div>
            )}

            {overview?.guardian?.badDigests && Object.keys(overview.guardian.badDigests).length > 0 && (
              <small className="project-save-error">
                已隔离故障镜像（bad_digest）：{Object.keys(overview.guardian.badDigests).join(', ')}
              </small>
            )}

            <div className="workflow-toolbar">
              <button type="button" disabled={busy || overview?.settings?.productionCleanSlate} onClick={handleCleanSlate}>
                {overview?.settings?.productionCleanSlate ? '✓ 生产净库已锁定' : '执行生产净库（先备份后加锁）'}
              </button>
            </div>

            {releases.length > 0 && (
              <div className="build-command-list">
                {releases.map((rel) => (
                  <div key={rel.tag} className="share-history-row">
                    <span><strong>{rel.tag}</strong> · {rel.name}</span>
                    {overview?.guardianConfigured && (
                      <button type="button" disabled={busy || rel.quarantined} onClick={() => triggerUpgrade(rel.suggestedImage)}>
                        {rel.quarantined ? '已隔离' : '升级到此版'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'source' && vInfo && (
          <div className="admin-section">
            <div className="build-release-bar">
              <div>
                <strong>最小可编译源码包：{vInfo.releases?.sourceBundleFilename}</strong>
                <small>不含 node_modules / .git / 密钥；配套 SHA256SUMS.txt 与各平台一键编译部署脚本。</small>
              </div>
              <div className="workflow-toolbar">
                <button type="button" className="primary-btn" onClick={() => window.open(vInfo.releases?.latestReleaseUrl, '_blank', 'noopener,noreferrer')}>
                  前往 GitHub Release 下载源码包
                </button>
              </div>
            </div>

            <div className="build-command-list">
              {(vInfo.buildCommands || []).map((cmd) => (
                <article key={cmd.id} className="build-command-card">
                  <div className="build-command-card-head">
                    <strong>{cmd.label}</strong>
                    <div className="workflow-toolbar">
                      <button type="button" onClick={() => copyCmd(cmd.id, cmd.gitCommand)}>
                        {copyId === cmd.id ? '✓ 已复制' : '复制命令'}
                      </button>
                      <button type="button" onClick={() => downloadBuildScript(cmd.id)}>
                        下载脚本
                      </button>
                    </div>
                  </div>
                  <pre><code>{cmd.gitCommand}</code></pre>
                  {cmd.notes && <small>{cmd.notes}</small>}
                </article>
              ))}
            </div>
          </div>
        )}

        {tab === 'governance' && (
          <div className="admin-section">
            <div className="admin-grid-2">
              <label>
                单笔阶梯峰值确认阈值 (USD)
                <input type="number" step="0.05" min="0" value={budgetDraft.peakUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, peakUsd: e.target.value }))} />
              </label>
              <label>
                全站日预算硬上限 (USD，0 为不限)
                <input type="number" step="1" min="0" value={budgetDraft.dailyUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, dailyUsd: e.target.value }))} />
              </label>
              <label>
                全站月预算硬上限 (USD，0 为不限)
                <input type="number" step="5" min="0" value={budgetDraft.monthlyUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, monthlyUsd: e.target.value }))} />
              </label>
              <label className="logo-monogram-toggle">
                <input type="checkbox" checked={budgetDraft.allowByok} onChange={(e) => setBudgetDraft((d) => ({ ...d, allowByok: e.target.checked }))} />
                允许成员使用自定义密钥（正交 BYOK 开关）
              </label>
            </div>
            <div className="workflow-toolbar">
              <button type="button" className="primary-btn" disabled={busy} onClick={saveGovernanceSettings}>保存预算与密钥策略</button>
              <button type="button" disabled={busy} onClick={scanGc}>扫描未引用孤儿资产</button>
              {gcReport && gcReport.orphanCount > 0 && (
                <button type="button" className="danger" disabled={busy} onClick={sweepGc}>
                  清理 {gcReport.orphanCount} 项孤儿文件 ({(gcReport.reclaimableBytes / 1024).toFixed(1)} KB)
                </button>
              )}
            </div>
            {gcReport && (
              <small className="workflow-muted">
                已扫描在用哈希 {gcReport.referencedCount} 项 · 可清理孤儿 {gcReport.orphanCount} 项 · 保护期内新文件 {gcReport.protectedRecentCount} 项
              </small>
            )}

            <form className="admin-subform" onSubmit={addCustomModel}>
              <strong>动态注册自定义 / 私有图像模型</strong>
              <div className="admin-grid-2">
                <input placeholder="模型 ID（如 sdxl-lighting 或 company-img-v1）" value={newModel.id} onChange={(e) => setNewModel((m) => ({ ...m, id: e.target.value }))} />
                <input placeholder="界面显示名称" value={newModel.label} onChange={(e) => setNewModel((m) => ({ ...m, label: e.target.value }))} />
                <select value={newModel.authHeader} onChange={(e) => setNewModel((m) => ({ ...m, authHeader: e.target.value }))}>
                  <option value="bearer">Authorization: Bearer</option>
                  <option value="api-key">api-key 请求头</option>
                  <option value="x-key">x-key 请求头</option>
                </select>
                <input type="number" step="0.01" min="0" placeholder="单张基准估价 USD" value={newModel.priceUsd} onChange={(e) => setNewModel((m) => ({ ...m, priceUsd: e.target.value }))} />
              </div>
              <div className="workflow-toolbar">
                <label><input type="checkbox" checked={newModel.customSize} onChange={(e) => setNewModel((m) => ({ ...m, customSize: e.target.checked }))} /> 支持自定义尺寸</label>
                <label><input type="checkbox" checked={newModel.transparent} onChange={(e) => setNewModel((m) => ({ ...m, transparent: e.target.checked }))} /> 支持透明 PNG</label>
                <button type="submit" disabled={busy || !newModel.id.trim()}>添加自定义模型</button>
              </div>
            </form>

            {customModels.length > 0 && (
              <div className="share-history-list">
                {customModels.map((cm) => (
                  <div key={cm.id} className="share-history-row">
                    <span><strong>{cm.label}</strong> ({cm.id}) · {formatUsdFromMicros(cm.basePriceMicros)}/张</span>
                    <button type="button" onClick={() => removeCustomModel(cm.id)}>移除</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'team' && (
          <div className="admin-section">
            <form className="admin-subform" onSubmit={createMember}>
              <strong>新增团队成员（RBAC 四级权限隔离）</strong>
              <div className="admin-grid-2">
                <input placeholder="登录用户名（3~40位）" value={newUser.username} onChange={(e) => setNewUser((u) => ({ ...u, username: e.target.value }))} />
                <input type="text" autoComplete="off" className="masked-secret-input" placeholder="初始口令（至少8位）" value={newUser.password} onChange={(e) => setNewUser((u) => ({ ...u, password: e.target.value }))} />
                <select value={newUser.role} onChange={(e) => setNewUser((u) => ({ ...u, role: e.target.value }))}>
                  <option value="creator">Creator（创作与精修，不可见平台密钥）</option>
                  <option value="viewer">Viewer（只读审阅与下载，零算力消耗）</option>
                  <option value="admin">Admin（成员与配额协管）</option>
                </select>
                <input type="number" step="1" min="0" placeholder="月度平台配额 USD" value={newUser.quotaUsd} onChange={(e) => setNewUser((u) => ({ ...u, quotaUsd: e.target.value }))} />
              </div>
              <button type="submit" className="primary-btn slim-btn" disabled={busy || !newUser.username.trim() || newUser.password.length < 8}>创建成员</button>
            </form>

            <div className="share-history-list">
              {users.map((u) => (
                <div key={u.id} className="share-history-row">
                  <span>
                    <strong>{u.username}</strong> · {u.role} · {u.status === 'frozen' ? '已冻结' : '正常'} · 本月已用 {formatUsdFromMicros(u.monthlyUsedMicros)} / {u.monthlyQuotaMicros > 0 ? formatUsdFromMicros(u.monthlyQuotaMicros) : '不限'}
                  </span>
                  {u.role !== 'owner' && (
                    <div className="workflow-toolbar">
                      <button type="button" onClick={() => mutateMember('update', u, { status: u.status === 'frozen' ? 'active' : 'frozen' })}>
                        {u.status === 'frozen' ? '解冻' : '冻结（秒断会话）'}
                      </button>
                      <button type="button" className="danger" onClick={() => mutateMember('delete', u)}>删除</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'telemetry' && telemetry && (
          <div className="admin-section">
            <div className="build-meta-grid">
              <div><span>近 24h 结算总额</span><strong>{formatUsdFromMicros(telemetry.layer4FinOps?.summary?.totalSettledMicros)}</strong></div>
              <div><span>上游实测 vs 目录估价</span><strong>{formatUsdFromMicros(telemetry.layer4FinOps?.summary?.verifiedUsageMicros)} / {formatUsdFromMicros(telemetry.layer4FinOps?.summary?.declaredEstimateMicros)}</strong></div>
              <div><span>单笔最高峰值 (Maximum)</span><strong>{formatUsdFromMicros(telemetry.layer4FinOps?.summary?.maxSinglePeakMicros)}</strong></div>
              <div><span>API 平均耗时 / 5xx</span><strong>{telemetry.layer3SystemHealth?.avgLatencyMs || 0}ms / {telemetry.layer3SystemHealth?.error5xx || 0}</strong></div>
            </div>

            {telemetry.layer4FinOps?.byModel?.length > 0 && (
              <div className="share-history-list">
                <strong>按模型消耗与单笔峰值排行</strong>
                {telemetry.layer4FinOps.byModel.map((row) => (
                  <div key={`${row.provider}-${row.model}`} className="share-history-row">
                    <span>{row.model} ({row.provider}) · {row.images} 张 / {row.calls} 次</span>
                    <span>合计 {formatUsdFromMicros(row.totalMicros)} · 峰值 {formatUsdFromMicros(row.peakMicros)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </WorkflowModal>
  )
}
