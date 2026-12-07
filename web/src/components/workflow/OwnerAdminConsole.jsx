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
export default function OwnerAdminConsole({ standalonePage = false, onClose, onSettingsChanged }) {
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
  const [newUser, setNewUser] = useState({ username: '', displayName: '', password: '', autoTempPass: true, role: 'creator', quotaUsd: '10' })
  const [newModel, setNewModel] = useState({ id: '', label: '', provider: 'custom-openai', customSize: true, transparent: false, priceUsd: '0.03', authHeader: 'bearer' })
  const [budgetDraft, setBudgetDraft] = useState({
    peakUsd: '0.30',
    dailyUsd: '0',
    monthlyUsd: '0',
    allowByok: true,
    retailMultiplier: '1.25',
    seedCreditsUsd: '0.30',
  })
  const [tenants, setTenants] = useState([])
  const [redemptionCodes, setRedemptionCodes] = useState([])
  const [flaggedShares, setFlaggedShares] = useState([])
  const [codeDraft, setCodeDraft] = useState({ planTier: 'pro', creditsUsd: '10', count: '1', note: '' })
  const [hasBlindCodes, setHasBlindCodes] = useState(0)
  const blindCodesRef = useRef('')
  const [latestInviteUrl, setLatestInviteUrl] = useState('')
  const [latestFirstLoginInfo, setLatestFirstLoginInfo] = useState(null)
  const [hasBlindTempPassFor, setHasBlindTempPassFor] = useState('')
  const blindTempPassRef = useRef('')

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
          retailMultiplier: Number(ov.settings.platformRetailMultiplier || 1.25).toFixed(2),
          seedCreditsUsd: ((ov.settings.seedTrialCreditsMicros ?? 300000) / 1_000_000).toFixed(2),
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
    if (tab === 'tenants') {
      apiFetch('/api/admin/tenants').then((r) => r.json()).then((d) => setTenants(d.tenants || [])).catch(() => {})
      apiFetch('/api/admin/redemption-codes').then((r) => r.json()).then((d) => setRedemptionCodes(d.codes || [])).catch(() => {})
      apiFetch('/api/admin/moderation/shares').then((r) => r.json()).then((d) => setFlaggedShares(d.shares || [])).catch(() => {})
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
          platformRetailMultiplier: Number(budgetDraft.retailMultiplier) || 1.25,
          seedTrialCreditsMicros: usdToMicros(budgetDraft.seedCreditsUsd),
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
    if (!newUser.username.trim()) return
    if (!newUser.autoTempPass && newUser.password.length < 8) return
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUser.username.trim(),
          displayName: newUser.displayName.trim(),
          generateTempPassword: Boolean(newUser.autoTempPass),
          password: newUser.autoTempPass ? '' : newUser.password,
          role: newUser.role,
          monthlyQuotaMicros: usdToMicros(newUser.quotaUsd),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '创建成员失败')
      setNewUser((prev) => ({ ...prev, username: '', displayName: '', password: '' }))
      const list = await (await apiFetch('/api/admin/users')).json()
      setUsers(list.users || [])
      if (data.firstLoginUrl) {
        setLatestFirstLoginInfo({ username: data.user.username, url: data.firstLoginUrl })
        const shareText = `【账号开通】您的账号 ${data.user.username} 已就绪，请点击链接设置个人口令并登录：\n${data.firstLoginUrl}`
        const copied = await copyTextSafely(shareText)
        if (data.oneTimePasscode) {
          blindTempPassRef.current = data.oneTimePasscode
          setHasBlindTempPassFor(data.user.username)
        }
        setNotice(copied.ok
          ? `✓ 已创建成员 ${data.user.username}，首次登录激活链接已自动复制，可直接粘贴发给对方！`
          : `✓ 已创建成员 ${data.user.username}，请复制下方首次登录链接发送给对方。`)
      } else if (data.oneTimePasscode) {
        blindTempPassRef.current = data.oneTimePasscode
        setHasBlindTempPassFor(data.user.username)
        const copied = await copyTextSafely(data.oneTimePasscode)
        setNotice(copied.ok
          ? `✓ 已创建成员 ${data.user.username}，一次性临时口令已盲复制`
          : `✓ 已创建成员 ${data.user.username}`)
      } else {
        setNotice(`✓ 已创建成员 ${data.user.username}`)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function issueMemberFirstLoginLink(user) {
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/admin/users/first-login-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, ttlHours: 24 }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '生成首次登录链接失败')
      setLatestFirstLoginInfo({ username: user.username, url: data.firstLoginUrl })
      const shareText = `【账号开通】您的账号 ${user.username} 已就绪，请点击首次登录链接设置个人口令（24小时内单次有效）：\n${data.firstLoginUrl}`
      const copied = await copyTextSafely(shareText)
      setCopyId(`fl_${user.id}`)
      setTimeout(() => setCopyId((c) => (c === `fl_${user.id}` ? '' : c)), 2400)
      setNotice(copied.ok
        ? `✓ 已复制 ${user.username} 的首次登录链接，可直接粘贴到微信 / 企微 / 飞书发送！`
        : `✓ 已生成 ${user.username} 的首次登录链接，请复制发送。`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function generateQuickInviteLink() {
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/workspaces/current/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: newUser.role,
          memberMonthlyLimitMicros: usdToMicros(newUser.quotaUsd),
          ttlHours: 24,
          maxUses: 1,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '生成邀请链接失败')
      setLatestInviteUrl(data.inviteUrl)
      const copied = await copyTextSafely(data.inviteUrl)
      setNotice(copied.ok ? '✓ 已生成 24h 单次邀请短链并复制到剪贴板，发微信即可免密入驻！' : '✓ 已生成邀请短链，请复制发送。')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function mutateTenant(workspaceId, patch) {
    setBusy(true); setError('')
    try {
      const res = await apiFetch('/api/admin/tenants/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, ...patch }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '更新租户策略失败')
      const list = await (await apiFetch('/api/admin/tenants')).json()
      setTenants(list.tenants || [])
      setNotice('✓ 已更新租户套餐与正交算力开关')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleIssueCodes(e) {
    e.preventDefault()
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/admin/redemption-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planTier: codeDraft.planTier,
          creditsMicros: usdToMicros(codeDraft.creditsUsd),
          count: Number(codeDraft.count) || 1,
          note: codeDraft.note,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '签发激活码失败')
      setRedemptionCodes(data.codes || [])
      if (Array.isArray(data.rawCodes) && data.rawCodes.length > 0) {
        blindCodesRef.current = data.rawCodes.join('\n')
        setHasBlindCodes(data.rawCodes.length)
        const copied = await copyTextSafely(blindCodesRef.current)
        setNotice(copied.ok
          ? `✓ 已签发 ${data.rawCodes.length} 张激活码并自动盲复制到剪贴板（库内仅存哈希，页面掩码防截屏）`
          : `✓ 已签发 ${data.rawCodes.length} 张激活码，请点击「盲复制本批卡密」`)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleToggleShareQuarantine(item) {
    setBusy(true); setError('')
    try {
      const res = await apiFetch('/api/admin/moderation/quarantine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: item.token,
          quarantined: !item.quarantinedAt,
          reason: '平台风控人工复核',
        }),
      })
      if (res.ok) {
        const list = await (await apiFetch('/api/admin/moderation/shares')).json()
        setFlaggedShares(list.shares || [])
      }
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

  async function handleExportLedgerCsv() {
    setError('')
    try {
      const res = await apiFetch('/api/admin/ledger.csv?hours=720')
      if (!res.ok) throw new Error('导出账单失败')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `finops-ledger-${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 400)
      setNotice('✓ 已导出近 30 天财务对账明细表（UTF-8 CSV，可直接用 Excel 打开）')
    } catch (err) {
      setError(err.message || '导出对账单失败')
    }
  }

  const consoleInner = (
      <section className={`workflow-dialog admin-console-dialog ${standalonePage ? 'ops-standalone-console' : 'td-fixed-console'}`}>
        <header className="td-modal-header">
          <div>
            <h2>{standalonePage ? 'Image Studio · 平台超管运营中心 (/ops)' : '系统治理与管理控制台'}</h2>
            <p>面向平台运营（SaaS 租户/卡密/风控）、SRE 自愈发布与财务对账（FinOps）的独立控制平面。</p>
          </div>
          {onClose && (
            <button type="button" className="td-close-btn" onClick={onClose}>
              {standalonePage ? '← 返回创作工作台' : '关闭'}
            </button>
          )}
        </header>

        <div className="td-console-shell">
          <nav className="td-console-nav" role="tablist" aria-label="管理端分区">
            {[
              ['releases', '运维 · 自愈发布', '版本 / 回滚 / 净库锁'],
              ['source', '编译 · 部署中心', '最小源码包 / 各端脚本'],
              ['governance', '安全 · 模型与预算', 'SSRF / 零售倍率 / GC'],
              ['team', '权限 · 邀请与配额', '邀请短链 / 临时口令'],
              ['tenants', 'SaaS · 租户与算力', '多空间套餐 / 充值 / 白标'],
              ['telemetry', '财务 · 对账与遥测', '实测账单 / CSV 导出'],
            ].map(([key, title, sub]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`td-nav-item ${tab === key ? 'active' : ''}`}
                onClick={() => { setTab(key); setError(''); setNotice('') }}
              >
                <strong>{title}</strong>
                <small>{sub}</small>
              </button>
            ))}
          </nav>

          <div className="td-console-main">
            {error && <div className="td-alert error" role="alert">{error}</div>}
            {notice && <div className="td-alert ok" role="status">{notice}</div>}

            {tab === 'releases' && vInfo && (
              <div className="td-section-stack">
                <div className="td-kpi-row">
                  <div className="td-kpi-box"><span>运行版本</span><strong>v{vInfo.version} ({vInfo.gitShortSha || 'local'})</strong></div>
                  <div className="td-kpi-box"><span>部署形态 / 存储</span><strong>{vInfo.studioMode === 'web' ? 'Web 团队版' : '桌面单机版'} · {vInfo.topology?.dbDriver}</strong></div>
                  <div className="td-kpi-box"><span>Guardian 自愈守护</span><strong>{overview?.guardianConfigured ? (overview?.guardian?.currentDigest || '已连接') : '单机免守护'}</strong></div>
                  <div className="td-kpi-box"><span>生产净库防回灌锁</span><strong>{overview?.settings?.productionCleanSlate ? '已锁定' : '未锁定（开发态）'}</strong></div>
                </div>

                <div className="td-card">
                  <div className="td-card-head">
                    <div>
                      <strong>数据安全与正式投产净库（Clean-Slate）</strong>
                      <p>执行前自动通过 SQLite VACUUM INTO 生成完整快照备份，清理演示数据并写入持久化防回流锁。</p>
                    </div>
                    <button type="button" className="secondary-btn" disabled={busy || overview?.settings?.productionCleanSlate} onClick={handleCleanSlate}>
                      {overview?.settings?.productionCleanSlate ? '✓ 净库锁已生效' : '备份并执行生产净库'}
                    </button>
                  </div>
                </div>

                {overview?.guardianConfigured ? (
                  <div className="td-card">
                    <strong>容器滚动升级与故障自愈回滚</strong>
                    <div className="td-inline-upgrade">
                      <input
                        type="text"
                        value={targetImageDraft}
                        onChange={(e) => setTargetImageDraft(e.target.value)}
                        placeholder="输入目标镜像，如 ghcr.io/wanggaoxiong/image-studio:v1.5.1"
                      />
                      <button type="button" className="primary-btn" disabled={busy || !targetImageDraft.trim()} onClick={() => triggerUpgrade(targetImageDraft)}>
                        一键自愈升级
                      </button>
                      <button type="button" className="secondary-btn" disabled={busy || !overview?.guardian?.prevDigest} onClick={triggerRollback}>
                        回滚上一健康版
                      </button>
                    </div>
                    {overview?.guardian?.badDigests && Object.keys(overview.guardian.badDigests).length > 0 && (
                      <p className="td-error-note">
                        已自动拉黑隔离故障镜像（bad_digest）：{Object.keys(overview.guardian.badDigests).join(', ')}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="td-subtle-note">
                    提示：在 Ubuntu VM 使用 <code>deploy/ubuntu-install.sh</code> 或 <code>docker compose up -d</code> 启动后，此处将自动激活在线滚动升级与探活失败秒级回滚控制。
                  </div>
                )}

                {activeJob && (
                  <div className="td-terminal-log">
                    <strong>异步升级任务 ({activeJob.status}) · {activeJob.stage}</strong>
                    <pre>{(activeJob.logs || []).join('\n')}</pre>
                  </div>
                )}

                {releases.length > 0 && (
                  <div className="td-card">
                    <strong>GitHub 最新正式发布版本</strong>
                    <div className="td-list">
                      {releases.map((rel) => (
                        <div key={rel.tag} className="td-list-row">
                          <span><strong>{rel.tag}</strong> · {rel.name}</span>
                          {overview?.guardianConfigured && (
                            <button type="button" className="secondary-btn slim" disabled={busy || rel.quarantined} onClick={() => triggerUpgrade(rel.suggestedImage)}>
                              {rel.quarantined ? '已隔离' : '升级到此版'}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'source' && vInfo && (
              <div className="td-section-stack">
                <div className="td-card td-highlight-card">
                  <div className="td-card-head">
                    <div>
                      <strong>最小可编译源码包：{vInfo.releases?.sourceBundleFilename}</strong>
                      <p>剔除 node_modules / .git / 本机配置与任何密钥；附带 SHA256SUMS.txt 完整性清单与跨平台脚本。</p>
                    </div>
                    <button type="button" className="primary-btn" onClick={() => window.open(vInfo.releases?.latestReleaseUrl, '_blank', 'noopener,noreferrer')}>
                      打开 GitHub Release
                    </button>
                  </div>
                </div>

                <div className="td-cmd-stack">
                  {(vInfo.buildCommands || []).map((cmd) => (
                    <article key={cmd.id} className="td-cmd-card">
                      <div className="td-cmd-head">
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
                      <pre className="td-code-block"><code>{cmd.gitCommand}</code></pre>
                      {cmd.notes && <small>{cmd.notes}</small>}
                    </article>
                  ))}
                </div>
              </div>
            )}

            {tab === 'governance' && (
              <div className="td-section-stack">
                <div className="td-security-strip">
                  <span>✓ 密钥 AES-256-GCM / Keychain 加密落盘</span>
                  <span>✓ SSRF 与云元数据 169.254.169.254 刚性阻断</span>
                  <span>✓ 真实连接探针反假 200</span>
                </div>

                <div className="td-card">
                  <strong>FinOps 预算闸门与双轨密钥策略</strong>
                  <div className="td-form-grid-3">
                    <label className="td-field">
                      <span>单笔峰值确认阈值 (USD)</span>
                      <input type="number" step="0.05" min="0" value={budgetDraft.peakUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, peakUsd: e.target.value }))} />
                    </label>
                    <label className="td-field">
                      <span>日预算硬上限 (USD，0 不限)</span>
                      <input type="number" step="1" min="0" value={budgetDraft.dailyUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, dailyUsd: e.target.value }))} />
                    </label>
                    <label className="td-field">
                      <span>月预算硬上限 (USD，0 不限)</span>
                      <input type="number" step="5" min="0" value={budgetDraft.monthlyUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, monthlyUsd: e.target.value }))} />
                    </label>
                    <label className="td-field">
                      <span>SaaS 平台模型池零售倍率 (≥1.0)</span>
                      <input type="number" step="0.05" min="1" max="5" value={budgetDraft.retailMultiplier} onChange={(e) => setBudgetDraft((d) => ({ ...d, retailMultiplier: e.target.value }))} />
                    </label>
                    <label className="td-field">
                      <span>新户创世种子体验礼金 (USD，30天有效)</span>
                      <input type="number" step="0.1" min="0" value={budgetDraft.seedCreditsUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, seedCreditsUsd: e.target.value }))} />
                    </label>
                  </div>
                  <div className="td-card-foot">
                    <label className="td-checkbox-inline">
                      <input type="checkbox" checked={budgetDraft.allowByok} onChange={(e) => setBudgetDraft((d) => ({ ...d, allowByok: e.target.checked }))} />
                      允许成员使用自备密钥 BYOK（自备 Key 计费独立、不扣团队公池额度）
                    </label>
                    <button type="button" className="primary-btn" disabled={busy} onClick={saveGovernanceSettings}>保存策略</button>
                  </div>
                </div>

                <div className="td-card">
                  <div className="td-card-head">
                    <div>
                      <strong>孤儿图片资产垃圾回收（Asset GC）</strong>
                      <p>扫描所有项目与回收站未引用的哈希文件，默认保留 1 小时保护期防误删在途资产。</p>
                    </div>
                    <div className="workflow-toolbar">
                      <button type="button" disabled={busy} onClick={scanGc}>扫描可释放空间</button>
                      {gcReport && gcReport.orphanCount > 0 && (
                        <button type="button" className="danger" disabled={busy} onClick={sweepGc}>
                          立即清理 {gcReport.orphanCount} 项 ({(gcReport.reclaimableBytes / 1024).toFixed(1)} KB)
                        </button>
                      )}
                    </div>
                  </div>
                  {gcReport && (
                    <small className="workflow-muted">
                      在用哈希资产：{gcReport.referencedCount} 项 · 可清理孤儿：{gcReport.orphanCount} 项 · 保护期豁免：{gcReport.protectedRecentCount} 项
                    </small>
                  )}
                </div>

                <form className="td-card" onSubmit={addCustomModel}>
                  <strong>注册企业私有 / OpenAI 兼容图像模型</strong>
                  <div className="td-form-grid-2">
                    <label className="td-field">
                      <span>模型标识 ID</span>
                      <input placeholder="如 sdxl-turbo 或 internal-v1" value={newModel.id} onChange={(e) => setNewModel((m) => ({ ...m, id: e.target.value }))} />
                    </label>
                    <label className="td-field">
                      <span>界面显示名称</span>
                      <input placeholder="如 企业内网精绘模型" value={newModel.label} onChange={(e) => setNewModel((m) => ({ ...m, label: e.target.value }))} />
                    </label>
                    <label className="td-field">
                      <span>鉴权请求头格式</span>
                      <select value={newModel.authHeader} onChange={(e) => setNewModel((m) => ({ ...m, authHeader: e.target.value }))}>
                        <option value="bearer">Authorization: Bearer</option>
                        <option value="api-key">api-key 请求头</option>
                        <option value="x-key">x-key 请求头</option>
                      </select>
                    </label>
                    <label className="td-field">
                      <span>单张基准核算价 (USD)</span>
                      <input type="number" step="0.01" min="0" value={newModel.priceUsd} onChange={(e) => setNewModel((m) => ({ ...m, priceUsd: e.target.value }))} />
                    </label>
                  </div>
                  <div className="td-card-foot">
                    <div className="workflow-toolbar">
                      <label className="td-checkbox-inline"><input type="checkbox" checked={newModel.customSize} onChange={(e) => setNewModel((m) => ({ ...m, customSize: e.target.checked }))} /> 支持自定义尺寸</label>
                      <label className="td-checkbox-inline"><input type="checkbox" checked={newModel.transparent} onChange={(e) => setNewModel((m) => ({ ...m, transparent: e.target.checked }))} /> 支持透明 PNG</label>
                    </div>
                    <button type="submit" className="secondary-btn" disabled={busy || !newModel.id.trim()}>+ 注册模型</button>
                  </div>
                  {customModels.length > 0 && (
                    <div className="td-list">
                      {customModels.map((cm) => (
                        <div key={cm.id} className="td-list-row">
                          <span><strong>{cm.label}</strong> (<code>{cm.id}</code>) · {formatUsdFromMicros(cm.basePriceMicros)}/张</span>
                          <button type="button" className="danger" onClick={() => removeCustomModel(cm.id)}>移除</button>
                        </div>
                      ))}
                    </div>
                  )}
                </form>
              </div>
            )}

            {tab === 'team' && (
              <div className="td-section-stack">
                {vInfo?.studioMode === 'desktop' && (
                  <div className="td-subtle-note">
                    当前运行于 <strong>桌面单机免登录模式</strong>；当在服务器通过 <code>STUDIO_MODE=web</code>（团队私有版）或 <code>STUDIO_MODE=saas</code>（多租户商业版）启动时，下方创建的邀请链接与权限配额将自动接管访问控制。
                  </div>
                )}

                <form className="td-card" onSubmit={createMember}>
                  <div className="td-card-head">
                    <div>
                      <strong>成员免密邀请与一次性口令入驻（四级 RBAC 隔离）</strong>
                      <p>推荐使用「单次邀请链接」让成员自助设密/验证码入驻；内网环境可勾选自动生成一次性临时口令（首次登录强制改密）。</p>
                    </div>
                    {vInfo?.studioMode !== 'desktop' && (
                      <button type="button" className="secondary-btn" disabled={busy} onClick={generateQuickInviteLink}>
                        生成 24h 单次邀请短链
                      </button>
                    )}
                  </div>

                  {latestInviteUrl && (
                    <div className="share-active-box">
                      <code>{latestInviteUrl}</code>
                      <div className="workflow-toolbar">
                        <button type="button" onClick={() => copyCmd('inv', latestInviteUrl)}>
                          {copyId === 'inv' ? '✓ 已复制邀请链接' : '复制邀请链接'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="td-form-grid-2">
                    <label className="td-field">
                      <span>登录用户名（3~40位）</span>
                      <input placeholder="例如：jay 或 designer_chen" value={newUser.username} onChange={(e) => setNewUser((u) => ({ ...u, username: e.target.value }))} />
                    </label>
                    <label className="td-field">
                      <span>
                        口令交付方式
                        {!newUser.autoTempPass && newUser.password.length > 0 && newUser.password.length < 8
                          ? ` · 还差 ${8 - newUser.password.length} 位满 8 位`
                          : ''}
                      </span>
                      {newUser.autoTempPass ? (
                        <div className="td-subtle-note" style={{ padding: '7px 10px' }}>
                          系统自动生成 12 位高强度一次性口令并盲复制（成员首次登录强制改密）
                        </div>
                      ) : (
                        <input
                          type="text"
                          autoComplete="off"
                          className="masked-secret-input"
                          placeholder="输入至少 8 位初始口令"
                          value={newUser.password}
                          onChange={(e) => setNewUser((u) => ({ ...u, password: e.target.value }))}
                        />
                      )}
                    </label>
                    <label className="td-field">
                      <span>岗位权限角色</span>
                      <select value={newUser.role} onChange={(e) => setNewUser((u) => ({ ...u, role: e.target.value }))}>
                        <option value="creator">Creator · 设计师/运营（可出图精修，不可见平台密钥）</option>
                        <option value="viewer">Viewer · 审稿/客户（纯只读查看下载，零算力扣费）</option>
                        <option value="admin">Admin · 部门主管（可管理成员配额，不可改系统架构）</option>
                      </select>
                    </label>
                    <label className="td-field">
                      <span>月度平台统付配额 (USD，0 不限)</span>
                      <input type="number" step="1" min="0" value={newUser.quotaUsd} onChange={(e) => setNewUser((u) => ({ ...u, quotaUsd: e.target.value }))} />
                    </label>
                  </div>

                  <div className="td-card-foot">
                    <label className="td-checkbox-inline">
                      <input
                        type="checkbox"
                        checked={newUser.autoTempPass}
                        onChange={(e) => setNewUser((u) => ({ ...u, autoTempPass: e.target.checked }))}
                      />
                      自动生成一次性临时口令（免手敲密码 · 首次登录强制改密）
                    </label>
                    <button
                      type="submit"
                      className="primary-btn"
                      disabled={busy || !newUser.username.trim() || (!newUser.autoTempPass && newUser.password.length < 8)}
                    >
                      {newUser.autoTempPass ? '创建成员并盲复制临时口令' : '创建成员'}
                    </button>
                  </div>

                  {latestFirstLoginInfo && (
                    <div className="share-active-box" style={{ marginTop: 6 }}>
                      <small className="workflow-muted">成员 <strong>{latestFirstLoginInfo.username}</strong> 的 24h 首次登录激活链接（对方点开自行设密即进工作台）：</small>
                      <code style={{ overflowWrap: 'anywhere', wordBreak: 'break-all' }}>{latestFirstLoginInfo.url}</code>
                      <div className="workflow-toolbar">
                        <button type="button" onClick={() => copyCmd('fllink', `【账号开通】您的账号 ${latestFirstLoginInfo.username} 已就绪，请点击链接设置个人口令并登录：\n${latestFirstLoginInfo.url}`)}>
                          {copyId === 'fllink' ? '✓ 已复制首登邀请卡片' : '复制微信/飞书发送文案'}
                        </button>
                        <button type="button" onClick={() => copyCmd('flraw', latestFirstLoginInfo.url)}>
                          {copyId === 'flraw' ? '✓ 已复制纯链接' : '仅复制链接'}
                        </button>
                        {hasBlindTempPassFor === latestFirstLoginInfo.username && (
                          <button type="button" onClick={() => copyCmd('tmppass', blindTempPassRef.current)}>
                            {copyId === 'tmppass' ? '✓ 已盲复制临时口令' : '备用：盲复制临时口令'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </form>

                <div className="td-card">
                  <strong>成员与月度配额台账（{users.length} 人）</strong>
                  {users.length === 0 ? (
                    <p className="workflow-muted">暂无团队成员记录。</p>
                  ) : (
                    <div className="td-list">
                      {users.map((u) => (
                        <div key={u.id} className="td-list-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                          <span>
                            <strong>{u.username}</strong>
                            {u.email ? <small className="workflow-muted"> ({u.email})</small> : null}
                            {' · '}<span className="td-role-tag">{u.role}</span>
                            {u.mustChangePassword ? ' · 待首登激活' : ''}
                            {' · '}{u.status === 'frozen' ? '已冻结' : '正常'}
                            {' · '}本月已用 {formatUsdFromMicros(u.monthlyUsedMicros)} / {u.monthlyQuotaMicros > 0 ? formatUsdFromMicros(u.monthlyQuotaMicros) : '不限'}
                          </span>
                          {u.role !== 'owner' && (
                            <div className="workflow-toolbar">
                              <button type="button" onClick={() => issueMemberFirstLoginLink(u)}>
                                {copyId === `fl_${u.id}` ? '✓ 已复制首登链接' : (u.mustChangePassword ? '复制首登链接' : '重置首登链接')}
                              </button>
                              <button type="button" onClick={() => mutateMember('update', u, { status: u.status === 'frozen' ? 'active' : 'frozen' })}>
                                {u.status === 'frozen' ? '解冻恢复' : '冻结账号'}
                              </button>
                              <button type="button" className="danger" onClick={() => mutateMember('delete', u)}>删除</button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'tenants' && (
              <div className="td-section-stack">
                <div className="td-subtle-note">
                  <strong>SaaS 多租户正交变现总控：</strong>在此管理所有客户空间（<code>Workspace</code>）的套餐档位、充值平台算力点（单向消费不可提现）、独立切换「平台模型池 / 企业加密 BYOK / 个人 BYOK / 白标审稿门面」四大正交开关。
                </div>
                <form className="td-card" onSubmit={handleIssueCodes}>
                  <strong>批量签发套餐兑换码 / 算力充值卡密（零二清合规收款配套）</strong>
                  <div className="td-form-grid-3">
                    <label className="td-field">
                      <span>解锁套餐档位</span>
                      <select value={codeDraft.planTier} onChange={(e) => setCodeDraft((d) => ({ ...d, planTier: e.target.value }))}>
                        <option value="">纯算力充值卡（不改档位）</option>
                        <option value="pro">升级 Pro 个人专业版</option>
                        <option value="team">升级 Team 企业团队版</option>
                        <option value="enterprise">升级 Enterprise 旗舰版</option>
                      </select>
                    </label>
                    <label className="td-field">
                      <span>附赠/充值算力金额 (USD)</span>
                      <input type="number" min="0" step="1" value={codeDraft.creditsUsd} onChange={(e) => setCodeDraft((d) => ({ ...d, creditsUsd: e.target.value }))} />
                    </label>
                    <label className="td-field">
                      <span>生成张数 (1~50)</span>
                      <input type="number" min="1" max="50" value={codeDraft.count} onChange={(e) => setCodeDraft((d) => ({ ...d, count: e.target.value }))} />
                    </label>
                  </div>
                  <div className="td-card-foot">
                    <small className="workflow-muted">生成后仅存 SHA-256 哈希，页面仅展示掩码 <code>PRO-••••-XXXX</code>。</small>
                    <div className="workflow-toolbar">
                      {hasBlindCodes > 0 && (
                        <button type="button" onClick={() => copyCmd('rcodes', blindCodesRef.current)}>
                          {copyId === 'rcodes' ? '✓ 已盲复制卡密' : `盲复制刚签发的 ${hasBlindCodes} 张卡密`}
                        </button>
                      )}
                      <button type="submit" className="primary-btn" disabled={busy}>签发并盲复制卡密</button>
                    </div>
                  </div>
                  {redemptionCodes.length > 0 && (
                    <div className="td-list">
                      {redemptionCodes.slice(0, 6).map((c, idx) => (
                        <div key={`${c.codeHint}-${idx}`} className="td-list-row">
                          <span><code>{c.codeHint}</code> · {c.planTier || '算力卡'} · +{formatUsdFromMicros(c.creditsMicros)} · 已兑 {c.usedCount}/{c.maxUses}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </form>

                <div className="td-card">
                  <strong>全站租户空间台账（{tenants.length} 个空间）</strong>
                  {tenants.length === 0 ? (
                    <p className="workflow-muted">暂无租户空间，首次初始化或新用户验证码登录时将自动创建。</p>
                  ) : (
                    <div className="td-list">
                      {tenants.map((t) => (
                        <div key={t.id} className="td-list-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                          <span>
                            <strong>{t.name}</strong> · <span className="td-role-tag">{t.planTier}</span>
                            {' · '}成员 {t.memberCount} 人
                            {' · '}算力余额 <strong>{formatUsdFromMicros(t.creditBalanceMicros)}</strong>
                            {' · '}{t.allowTenantByok ? '企业BYOK✓' : '企业BYOK关'} / {t.whiteLabelEnabled ? '白标✓' : '白标关'}
                          </span>
                          <div className="workflow-toolbar">
                            <select
                              aria-label={`${t.name} 套餐档位`}
                              value={t.planTier}
                              onChange={(e) => mutateTenant(t.id, { planTier: e.target.value })}
                            >
                              <option value="seed">Seed 体验版</option>
                              <option value="pro">Pro 专业版</option>
                              <option value="team">Team 团队版</option>
                              <option value="enterprise">Enterprise 旗舰</option>
                            </select>
                            <button type="button" onClick={() => mutateTenant(t.id, { topupCreditsMicros: 5_000_000 })}>
                              充值 +$5.00
                            </button>
                            <button type="button" onClick={() => mutateTenant(t.id, { allowTenantByok: !t.allowTenantByok })}>
                              {t.allowTenantByok ? '关企业BYOK' : '开企业BYOK'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="td-card">
                  <strong>公网分享链接违规举报与风控熔断（保护主域名防微信连坐）</strong>
                  {flaggedShares.length === 0 ? (
                    <p className="workflow-muted">当前无被举报或隔离的分享短链（满 3 次举报将自动触发风控隔离）。</p>
                  ) : (
                    <div className="td-list">
                      {flaggedShares.map((s) => (
                        <div key={s.token} className="td-list-row">
                          <span>
                            <strong>{s.title}</strong> (<code>/s/{s.token.slice(0, 6)}…</code>)
                            {' · '}被举报 {s.reportedCount} 次 · {s.quarantinedAt ? '已熔断下架' : '在线'}
                          </span>
                          <button type="button" className={s.quarantinedAt ? '' : 'danger'} onClick={() => handleToggleShareQuarantine(s)}>
                            {s.quarantinedAt ? '解封恢复' : '立即熔断'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'telemetry' && telemetry && (
              <div className="td-section-stack">
                <div className="td-card-head">
                  <div>
                    <strong>财务成本核算与四层运行遥测（近 24 小时汇总）</strong>
                    <p className="workflow-muted">严格区分「平台统付池 vs 个人 BYOK」以及「上游官方 Token 实测账单 vs 目录单价估价」。</p>
                  </div>
                  <button type="button" className="primary-btn" onClick={handleExportLedgerCsv}>
                    导出 CSV 对账明细表 (30天)
                  </button>
                </div>

                <div className="td-kpi-row">
                  <div className="td-kpi-box"><span>近 24h 结算总额</span><strong>{formatUsdFromMicros(telemetry.layer4FinOps?.summary?.totalSettledMicros)}</strong></div>
                  <div className="td-kpi-box"><span>实测入账 / 目录估价</span><strong>{formatUsdFromMicros(telemetry.layer4FinOps?.summary?.verifiedUsageMicros)} / {formatUsdFromMicros(telemetry.layer4FinOps?.summary?.declaredEstimateMicros)}</strong></div>
                  <div className="td-kpi-box"><span>BYOK 免扣公池额</span><strong>{formatUsdFromMicros(telemetry.layer4FinOps?.summary?.byokSettledMicros)}</strong></div>
                  <div className="td-kpi-box"><span>单笔峰值 / 5xx 错误</span><strong>{formatUsdFromMicros(telemetry.layer4FinOps?.summary?.maxSinglePeakMicros)} / {telemetry.layer3SystemHealth?.error5xx || 0}</strong></div>
                </div>

                <div className="td-card">
                  <strong>按模型消耗与单笔峰值排行</strong>
                  {telemetry.layer4FinOps?.byModel?.length > 0 ? (
                    <table className="admin-table">
                      <thead>
                        <tr><th>模型</th><th>Provider</th><th>出图张数</th><th>调用次数</th><th>单笔峰值</th><th>累计金额</th></tr>
                      </thead>
                      <tbody>
                        {telemetry.layer4FinOps.byModel.map((row) => (
                          <tr key={`${row.provider}-${row.model}`}>
                            <td><strong>{row.model}</strong></td>
                            <td>{row.provider}</td>
                            <td>{row.images} 张</td>
                            <td>{row.calls} 次</td>
                            <td>{formatUsdFromMicros(row.peakMicros)}</td>
                            <td><strong>{formatUsdFromMicros(row.totalMicros)}</strong></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="workflow-muted">当前统计窗口暂无模型调用记录。</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
  )

  if (standalonePage) {
    return <div className="ops-standalone-page">{consoleInner}</div>
  }
  return (
    <WorkflowModal label="Owner 管理控制台" onClose={onClose}>
      {consoleInner}
    </WorkflowModal>
  )
}
