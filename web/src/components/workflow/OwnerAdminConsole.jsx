import React, { useCallback, useEffect, useRef, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { copyTextSafely } from '../../clipboard.mjs'
import { creditsToMicros, formatCreditsFromMicros, formatUsdFromMicros, usdToMicros } from '../../../shared/finops-estimator.mjs'

const TIER_LABELS = {
  seed: 'Starter 体验版',
  pro: 'Pro 个人专业版',
  team: 'Team 团队版',
  enterprise: 'Enterprise 企业版',
}

const TRACE_CATEGORY_LABELS = {
  ok: '✓ 成功',
  rate_limit_429: '429 限流',
  content_filter: '内容合规拦截',
  upstream_error: '上游异常',
  client_or_config_error: '参数/配置错误',
}

function formatBytesHuman(bytes) {
  const safe = Math.max(0, Number(bytes) || 0)
  if (safe >= 1024 ** 3) return `${(safe / (1024 ** 3)).toFixed(1)} GB`
  if (safe >= 1024 ** 2) return `${(safe / (1024 ** 2)).toFixed(1)} MB`
  if (safe >= 1024) return `${(safe / 1024).toFixed(1)} KB`
  return `${safe} B`
}

// Solo-Founder Control Cockpit (`/ops`):
// 1) Single-Book Business Ledger (Cash In / Consumed / Liability / My Upstream Cost / Net Margin + Renewal Radar + Codes)
// 2) Foundry Guard & Multi-Source 429 Auto-Failover Pool + Rate/Budget Governance
// 3) VM Capacity & Scale Advisor + UX Experience Pulse + Full Request Trace & Azure ContentFilter Audit Explorer
// 4) Member Invites & Access Control
// 5) Smooth CI/CD Releases & Self-Healing Guardian Rollback + Clean-Slate Lock
// 6) SuperAdmin-Exclusive Minimal Source Bundle & Multi-Platform Build Scripts
export default function OwnerAdminConsole({ standalonePage = false, onClose, onSettingsChanged }) {
  const [tab, setTab] = useState('cockpit')
  const [overview, setOverview] = useState(null)
  const [cockpit, setCockpit] = useState(null)
  const [tracesData, setTracesData] = useState({ items: [], stats24h: {} })
  const [traceFilter, setTraceFilter] = useState({ category: '', q: '' })
  const [releases, setReleases] = useState([])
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
  const [redemptionCodes, setRedemptionCodes] = useState([])
  const [flaggedShares, setFlaggedShares] = useState([])
  const [codeDraft, setCodeDraft] = useState({ planTier: 'pro', creditsPoints: '1000', creditBucket: 'topup', count: '1', note: '' })
  const [grantDraft, setGrantDraft] = useState({ workspaceId: '', points: '500', bucket: 'topup', planTier: '', note: '续费/充值入账' })
  const [gwDraft, setGwDraft] = useState({
    name: '',
    provider: 'azure-openai',
    baseUrl: '',
    apiKey: '',
    apiVersion: '',
    modelOverride: '',
    priority: '10',
    isFoundryGuard: true,
  })
  const [hasBlindCodes, setHasBlindCodes] = useState(0)
  const blindCodesRef = useRef('')
  const [latestInviteUrl, setLatestInviteUrl] = useState('')
  const [latestFirstLoginInfo, setLatestFirstLoginInfo] = useState(null)
  const [hasBlindTempPassFor, setHasBlindTempPassFor] = useState('')
  const blindTempPassRef = useRef('')

  const loadCockpitAndOverview = useCallback(async () => {
    setError('')
    try {
      const [ovRes, cpRes, provRes] = await Promise.all([
        apiFetch('/api/admin/overview'),
        apiFetch('/api/admin/cockpit'),
        apiFetch('/api/providers'),
      ])
      const ov = await ovRes.json()
      if (!ovRes.ok) throw new Error(ov.error || '无权访问管理控制台')
      setOverview(ov)
      if (cpRes.ok) {
        const cp = await cpRes.json()
        setCockpit(cp)
        if (cp.traces) setTracesData(cp.traces)
      }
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
    loadCockpitAndOverview()
    return () => clearInterval(pollTimer.current)
  }, [loadCockpitAndOverview])

  const loadTraces = useCallback(async (filter = traceFilter) => {
    const qs = new URLSearchParams()
    if (filter.category) qs.set('category', filter.category)
    if (filter.q.trim()) qs.set('q', filter.q.trim())
    qs.set('limit', '80')
    const res = await apiFetch(`/api/admin/traces?${qs.toString()}`).catch(() => null)
    if (res?.ok) {
      setTracesData(await res.json())
    }
  }, [traceFilter])

  useEffect(() => {
    if (tab === 'cockpit') {
      apiFetch('/api/admin/redemption-codes').then((r) => r.json()).then((d) => setRedemptionCodes(d.codes || [])).catch(() => {})
    }
    if (tab === 'sre') {
      loadTraces(traceFilter)
      apiFetch('/api/admin/moderation/shares').then((r) => r.json()).then((d) => setFlaggedShares(d.shares || [])).catch(() => {})
    }
    if (tab === 'releases' && !releases.length) {
      apiFetch('/api/admin/releases').then((r) => r.json()).then((d) => setReleases(d.releases || [])).catch(() => {})
    }
    if (tab === 'team') {
      apiFetch('/api/admin/users').then((r) => r.json()).then((d) => setUsers(d.users || [])).catch(() => {})
    }
  }, [loadTraces, releases.length, tab, traceFilter])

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
            await loadCockpitAndOverview()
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
      await loadCockpitAndOverview()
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
      setNotice('✓ 已更新平台零售倍率、双轨密钥开关与预算护栏')
      onSettingsChanged?.(data.settings)
      await loadCockpitAndOverview()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveUpstreamGateway(e) {
    e.preventDefault()
    if (!gwDraft.name.trim() || !gwDraft.baseUrl.trim() || !gwDraft.apiKey.trim()) return
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/admin/upstreams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: gwDraft.name.trim(),
          provider: gwDraft.provider,
          baseUrl: gwDraft.baseUrl.trim(),
          apiKey: gwDraft.apiKey.trim(),
          apiVersion: gwDraft.apiVersion.trim(),
          modelOverride: gwDraft.modelOverride.trim(),
          priority: Number(gwDraft.priority) || 10,
          isFoundryGuard: Boolean(gwDraft.isFoundryGuard),
          enabled: true,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '添加上游模型节点失败')
      setGwDraft((d) => ({ ...d, name: '', baseUrl: '', apiKey: '', modelOverride: '' }))
      setNotice(`✓ 已挂载上游模型节点「${data.gateway?.name}」（遇到 429 / 5xx 将按优先级自动故障接管）`)
      await loadCockpitAndOverview()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleProbeUpstream(gw) {
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/admin/upstreams/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: gw.id }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '节点探活未通过')
      setNotice(`✓ 节点「${gw.name}」真探活通过（HTTP ${data.status || 200}）`)
      await loadCockpitAndOverview()
    } catch (err) {
      setError(`节点「${gw.name}」探活异常：${err.message}`)
      await loadCockpitAndOverview()
    } finally {
      setBusy(false)
    }
  }

  async function handleToggleOrDeleteUpstream(gw, action = 'toggle') {
    setBusy(true); setError('')
    try {
      if (action === 'delete') {
        const res = await apiFetch('/api/admin/upstreams', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: gw.id }),
        })
        if (!res.ok) throw new Error('移除节点失败')
      } else {
        const res = await apiFetch('/api/admin/upstreams', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: gw.id,
            name: gw.name,
            provider: gw.provider,
            baseUrl: gw.baseUrl,
            apiVersion: gw.apiVersion,
            modelOverride: gw.modelOverride,
            priority: gw.priority,
            isFoundryGuard: gw.isFoundryGuard,
            enabled: !gw.enabled,
          }),
        })
        if (!res.ok) throw new Error('切换节点状态失败')
      }
      await loadCockpitAndOverview()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleGrantCustomerCredits(e) {
    e.preventDefault()
    if (!grantDraft.workspaceId) return
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/admin/tenants/grant-credits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: grantDraft.workspaceId,
          creditsMicros: creditsToMicros(grantDraft.points),
          bucket: grantDraft.bucket,
          planTier: grantDraft.planTier,
          note: grantDraft.note,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '划拨算力失败')
      setNotice(`✓ 已成功入账，客户当前总余量：${formatCreditsFromMicros(data.creditBalanceMicros)}`)
      onSettingsChanged?.()
      await loadCockpitAndOverview()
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
      setNotice('✓ 已更新客户套餐与正交权限开关')
      await loadCockpitAndOverview()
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
          creditsMicros: creditsToMicros(codeDraft.creditsPoints),
          creditBucket: codeDraft.creditBucket,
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
          ? `✓ 已签发 ${data.rawCodes.length} 张卡密并自动盲复制到剪贴板（库内仅存哈希，页面掩码防截屏）`
          : `✓ 已签发 ${data.rawCodes.length} 张卡密，请点击「盲复制刚签发的卡密」`)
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
  const ledgerSummary = cockpit?.business?.ledgerSummary || {}
  const customers = cockpit?.business?.customers || []
  const renewalRadar = cockpit?.business?.renewalRadar || []
  const vmCap = cockpit?.vmCapacity || null
  const upstreams = cockpit?.upstreams || []
  const stats24h = tracesData?.stats24h || {}
  const totalGen24h = Math.max(0, Number(stats24h.totalTraces || 0) - Number(stats24h.voiceCount || 0))
  const okGen24h = Math.max(0, Number(stats24h.okCount || 0) - Number(stats24h.voiceOkCount || 0))
  const genSuccessPct = totalGen24h > 0 ? Math.round((okGen24h / totalGen24h) * 100) : 100
  const mobilePct = Number(stats24h.totalTraces || 0) > 0
    ? Math.round((Number(stats24h.mobileCount || 0) / Number(stats24h.totalTraces)) * 100)
    : 0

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
          <h2>{standalonePage ? 'Image Studio · 创始人运营驾驶舱 (/ops)' : '平台总控与商业一本账'}</h2>
          <p>
            一人掌控商业收支总账、多源 <code>Foundry Guard</code> 抗 429 调度、服务器容量与全链路 Trace 合规审计。
            {vInfo ? ` · 当前运行 v${vInfo.version}${vInfo.gitShortSha ? ` (${vInfo.gitShortSha})` : ''}` : ''}
          </p>
        </div>
        <div className="workflow-toolbar">
          <button type="button" className="secondary-btn slim" disabled={busy} onClick={loadCockpitAndOverview}>
            刷新大盘
          </button>
          {onClose && (
            <button type="button" className="td-close-btn" onClick={onClose}>
              {standalonePage ? '← 返回创作工作台' : '关闭'}
            </button>
          )}
        </div>
      </header>

      <div className="td-console-shell">
        <nav className="td-console-nav" role="tablist" aria-label="管理端分区">
          {[
            ['cockpit', '商务 · 总账与客户', '充值 / 消耗 / 成本 / 续费雷达'],
            ['upstreams', '模型池 · 429 防线', 'Foundry Guard / 多源接管'],
            ['sre', 'SRE · 容量与审计', 'VM 承载 / Trace / 内容风控'],
            ['team', '组织 · 成员与邀请', '首登短链 / 角色配额'],
            ['releases', '发版 · 自愈与净库', `v${vInfo?.version || '1.5'} / 平滑升级回滚`],
            ...(vInfo?.canViewSourceBuild === true ? [['source', '源码 · 多端编译包', '仅超管可见 / 各平台脚本']] : []),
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

          {tab === 'cockpit' && (
            <div className="td-section-stack">
              <div className="td-card-head">
                <div>
                  <strong>平台商业一本账（100 算力点 = $1.00 USD）</strong>
                  <p className="workflow-muted">清晰区分客户付费充值、获客赠送消耗、账面待履约余量、我方真实上游 API 成本与净毛利。</p>
                </div>
                <button type="button" className="secondary-btn slim" onClick={handleExportLedgerCsv}>
                  导出 30 天财务对账单 (.csv)
                </button>
              </div>

              <div className="td-kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(168px, 1fr))' }}>
                <div className="td-kpi-box">
                  <span>累计付费充值 ({ledgerSummary.paidCustomers || 0}/{ledgerSummary.totalCustomers || 0} 户)</span>
                  <strong>{formatCreditsFromMicros(ledgerSummary.totalCashRechargedMicros)}</strong>
                  <small className="workflow-muted">{formatUsdFromMicros(ledgerSummary.totalCashRechargedMicros)} 实收</small>
                </div>
                <div className="td-kpi-box">
                  <span>客户累计已消耗</span>
                  <strong>{formatCreditsFromMicros(ledgerSummary.totalConsumedMicros)}</strong>
                  <small className="workflow-muted">
                    付费桶 {formatCreditsFromMicros(ledgerSummary.paidConsumedMicros, '点')} · 赠金 {formatCreditsFromMicros(ledgerSummary.promoConsumedMicros, '点')}
                  </small>
                </div>
                <div className="td-kpi-box">
                  <span>客户账户剩余总额</span>
                  <strong>{formatCreditsFromMicros(ledgerSummary.remainingLiabilityMicros)}</strong>
                  <small className="workflow-muted">
                    待履约付费桶 {formatCreditsFromMicros(ledgerSummary.paidRemainingLiabilityMicros, '点')}
                  </small>
                </div>
                <div className="td-kpi-box">
                  <span>我方真实上游成本</span>
                  <strong>{formatUsdFromMicros(ledgerSummary.totalUpstreamCostMicros)}</strong>
                  <small className="workflow-muted">约 {formatCreditsFromMicros(ledgerSummary.totalUpstreamCostMicros)}</small>
                </div>
                <div className="td-kpi-box">
                  <span>已实现净毛利 ({ledgerSummary.grossMarginPct ?? 0}%)</span>
                  <strong>{formatUsdFromMicros(ledgerSummary.realizedGrossProfitMicros)}</strong>
                  <small className="workflow-muted">付费消耗减全部上游成本</small>
                </div>
              </div>

              {renewalRadar.length > 0 && (
                <div className="td-card td-highlight-card">
                  <strong>续费提醒雷达（{renewalRadar.length} 个活跃客户算力不足 15% 或即将到期）</strong>
                  <div className="td-list">
                    {renewalRadar.map((r) => (
                      <div key={r.id} className="td-list-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                        <span>
                          <strong>{r.name}</strong> ({TIER_LABELS[r.planTier] || r.planTier})
                          {' · '}{r.ownerDisplay} {r.ownerContact ? `(${r.ownerContact})` : ''}
                          {' · '}剩余 <strong>{formatCreditsFromMicros(r.creditBalanceMicros)}</strong>
                          {' · '}<span className="td-role-tag">{r.renewalReason}</span>
                        </span>
                        <div className="workflow-toolbar">
                          {r.ownerContact && (
                            <button
                              type="button"
                              onClick={() => copyCmd(`ren_${r.id}`, `您好 ${r.ownerDisplay}，您在 Image Studio 的空间「${r.name}」当前剩余 ${formatCreditsFromMicros(r.creditBalanceMicros)}，如需续充算力包或升级套餐可随时使用兑换码秒级到账。`)}
                            >
                              {copyId === `ren_${r.id}` ? '✓ 已复制提醒话术' : '复制续费提醒'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="secondary-btn slim"
                            onClick={() => setGrantDraft({ workspaceId: r.id, points: '1000', bucket: 'topup', planTier: '', note: '人工续费入账' })}
                          >
                            一键选中代充
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="td-card">
                <strong>客户空间一本账明细（按个人 / 企业查看套餐、消耗、成本与三桶余量）</strong>
                {customers.length === 0 ? (
                  <p className="workflow-muted">暂无客户空间，新用户通过邮箱/短信验证码登录时自动建户。</p>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>客户空间 / 类型</th>
                          <th>套餐</th>
                          <th>累计充值 / 赠金</th>
                          <th>已消耗算力</th>
                          <th>我方成本 / 净利</th>
                          <th>剩余算力 (赠/月/永)</th>
                          <th>快捷治理</th>
                        </tr>
                      </thead>
                      <tbody>
                        {customers.map((c) => (
                          <tr key={c.id}>
                            <td>
                              <strong>{c.name}</strong>
                              <small className="workflow-muted" style={{ display: 'block' }}>
                                {c.kind === 'team' ? `企业/团队 (${c.memberCount}人)` : '个人用户'} · {c.ownerContact || c.ownerDisplay}
                              </small>
                            </td>
                            <td>
                              <select
                                aria-label={`${c.name} 套餐档位`}
                                value={c.planTier}
                                onChange={(e) => mutateTenant(c.id, { planTier: e.target.value })}
                              >
                                <option value="seed">Starter 体验</option>
                                <option value="pro">Pro 专业版</option>
                                <option value="team">Team 团队版</option>
                                <option value="enterprise">Enterprise</option>
                              </select>
                            </td>
                            <td>
                              <strong>{formatCreditsFromMicros(c.totalRechargedMicros, '点')}</strong>
                              <small className="workflow-muted" style={{ display: 'block' }}>
                                赠 {formatCreditsFromMicros(c.totalPromoGrantedMicros, '点')}
                              </small>
                            </td>
                            <td>
                              <strong>{formatCreditsFromMicros(c.totalConsumedMicros, '点')}</strong>
                              <small className="workflow-muted" style={{ display: 'block' }}>
                                {c.totalImages} 张 / {c.settledCalls} 次
                              </small>
                            </td>
                            <td>
                              <span>{formatUsdFromMicros(c.upstreamCostMicros)}</span>
                              <small className="workflow-muted" style={{ display: 'block' }}>
                                净 {formatUsdFromMicros(c.netMarginMicros)}
                              </small>
                            </td>
                            <td>
                              <strong>{formatCreditsFromMicros(c.creditBalanceMicros)}</strong>
                              <small className="workflow-muted" style={{ display: 'block' }}>
                                {formatCreditsFromMicros(c.promoCreditsMicros, '')}/{formatCreditsFromMicros(c.monthlyCreditsMicros, '')}/{formatCreditsFromMicros(c.topupCreditsMicros, '')}
                              </small>
                            </td>
                            <td>
                              <div className="workflow-toolbar">
                                <button
                                  type="button"
                                  className="secondary-btn slim"
                                  onClick={() => setGrantDraft((d) => ({ ...d, workspaceId: c.id }))}
                                >
                                  划拨算力
                                </button>
                                <button
                                  type="button"
                                  className="secondary-btn slim"
                                  onClick={() => mutateTenant(c.id, { allowTenantByok: !c.allowTenantByok })}
                                >
                                  {c.allowTenantByok ? '企业BYOK✓' : '开BYOK'}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {customers.length > 0 && (
                  <form onSubmit={handleGrantCustomerCredits} style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
                    <div className="td-form-grid-3">
                      <label className="td-field">
                        <span>目标客户空间</span>
                        <select value={grantDraft.workspaceId} onChange={(e) => setGrantDraft((d) => ({ ...d, workspaceId: e.target.value }))}>
                          <option value="">选择要划拨算力的空间…</option>
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}（余 {formatCreditsFromMicros(c.creditBalanceMicros)}）</option>
                          ))}
                        </select>
                      </label>
                      <label className="td-field">
                        <span>划拨算力点 (100 点 = $1)</span>
                        <input type="number" min="1" step="50" value={grantDraft.points} onChange={(e) => setGrantDraft((d) => ({ ...d, points: e.target.value }))} />
                      </label>
                      <label className="td-field">
                        <span>入账算力桶（扣费优先级：赠 → 月 → 永）</span>
                        <select value={grantDraft.bucket} onChange={(e) => setGrantDraft((d) => ({ ...d, bucket: e.target.value }))}>
                          <option value="topup">永久充值桶（付费入账 · 最后扣）</option>
                          <option value="monthly">月度套餐桶（订阅配额 · 次优先扣）</option>
                          <option value="promo">体验赠送桶（活动礼金 · 最优先扣）</option>
                        </select>
                      </label>
                    </div>
                    <div className="td-card-foot" style={{ marginTop: 8 }}>
                      <input
                        style={{ maxWidth: 280 }}
                        value={grantDraft.note}
                        onChange={(e) => setGrantDraft((d) => ({ ...d, note: e.target.value }))}
                        placeholder="账单备注（客户可见，如：Pro 年付续费）"
                      />
                      <button type="submit" className="primary-btn" disabled={busy || !grantDraft.workspaceId}>
                        立即入账并记入客户账单
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <form className="td-card" onSubmit={handleIssueCodes}>
                <strong>签发自助充值卡密 / 套餐激活码（客户输入即兑，页面零明文防截屏）</strong>
                <div className="td-form-grid-3">
                  <label className="td-field">
                    <span>解锁套餐档位</span>
                    <select value={codeDraft.planTier} onChange={(e) => setCodeDraft((d) => ({ ...d, planTier: e.target.value }))}>
                      <option value="">纯算力充值卡（不改档位）</option>
                      <option value="pro">升级 Pro 个人专业版</option>
                      <option value="team">升级 Team 团队版</option>
                      <option value="enterprise">升级 Enterprise 企业版</option>
                    </select>
                  </label>
                  <label className="td-field">
                    <span>内含算力点 (如 1000 点 = $10)</span>
                    <input type="number" min="0" step="100" value={codeDraft.creditsPoints} onChange={(e) => setCodeDraft((d) => ({ ...d, creditsPoints: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>入账桶类型 / 张数</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <select value={codeDraft.creditBucket} onChange={(e) => setCodeDraft((d) => ({ ...d, creditBucket: e.target.value }))}>
                        <option value="topup">永久充值桶</option>
                        <option value="monthly">月度配额桶</option>
                        <option value="promo">营销赠送桶</option>
                      </select>
                      <input type="number" min="1" max="50" style={{ width: 76 }} value={codeDraft.count} onChange={(e) => setCodeDraft((d) => ({ ...d, count: e.target.value }))} />
                    </div>
                  </label>
                </div>
                <div className="td-card-foot">
                  <input
                    style={{ maxWidth: 260 }}
                    value={codeDraft.note}
                    onChange={(e) => setCodeDraft((d) => ({ ...d, note: e.target.value }))}
                    placeholder="批次说明（如：小红书首月专业卡）"
                  />
                  <div className="workflow-toolbar">
                    {hasBlindCodes > 0 && (
                      <button type="button" onClick={() => copyCmd('rcodes', blindCodesRef.current)}>
                        {copyId === 'rcodes' ? '✓ 已盲复制卡密' : `盲复制刚签发的 ${hasBlindCodes} 张卡密`}
                      </button>
                    )}
                    <button type="submit" className="secondary-btn" disabled={busy}>签发并盲复制卡密</button>
                  </div>
                </div>
                {redemptionCodes.length > 0 && (
                  <div className="td-list">
                    {redemptionCodes.slice(0, 5).map((c, idx) => (
                      <div key={`${c.codeHint}-${idx}`} className="td-list-row">
                        <span>
                          <code>{c.codeHint}</code> · {TIER_LABELS[c.planTier] || '纯算力卡'}
                          {' · '}+{formatCreditsFromMicros(c.creditsMicros)} ({c.creditBucket || 'topup'})
                          {' · '}已兑 {c.usedCount}/{c.maxUses}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </form>
            </div>
          )}

          {tab === 'upstreams' && (
            <div className="td-section-stack">
              <div className="td-security-strip">
                <span>✓ 自动透传 <code>X-Trace-Id / X-Workspace-Id</code> 对接 Foundry Guard</span>
                <span>✓ 遇 HTTP 429 / 5xx 毫秒级切备用源并自动冷却故障节点</span>
                <span>✓ 密钥 AES-256-GCM 加密入库</span>
              </div>

              {cockpit?.defaultGateway && (
                <div className="td-card">
                  <div className="td-card-head">
                    <div>
                      <strong>默认兜底主网关：{cockpit.defaultGateway.name}</strong>
                      <p className="workflow-muted">
                        {cockpit.defaultGateway.provider} · 模型 <code>{cockpit.defaultGateway.model}</code>
                        {cockpit.defaultGateway.maskedApiKey ? ` · 密钥 ${cockpit.defaultGateway.maskedApiKey}` : ' · 尚未配置默认 Key'}
                      </p>
                    </div>
                    <span className="td-role-tag">
                      {cockpit.defaultGateway.isFoundryGuard ? 'Foundry Guard 网关' : '基础连接'}
                    </span>
                  </div>
                </div>
              )}

              <form className="td-card" onSubmit={handleSaveUpstreamGateway}>
                <strong>挂载多源模型节点 / Foundry Guard 并发防线（按优先级数字从小到大调度）</strong>
                <div className="td-form-grid-3">
                  <label className="td-field">
                    <span>节点名称</span>
                    <input placeholder="如 Foundry Guard 主池 / Azure 瑞典备源" value={gwDraft.name} onChange={(e) => setGwDraft((d) => ({ ...d, name: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>网关类型</span>
                    <select value={gwDraft.provider} onChange={(e) => setGwDraft((d) => ({ ...d, provider: e.target.value }))}>
                      <option value="azure-openai">Azure Foundry / Foundry Guard</option>
                      <option value="openai">OpenAI / 兼容网关</option>
                      <option value="bfl-flux">Black Forest Labs FLUX</option>
                      <option value="mai-image">Microsoft MAI Image</option>
                    </select>
                  </label>
                  <label className="td-field">
                    <span>调度优先级 (1 最高)</span>
                    <input type="number" min="1" max="999" value={gwDraft.priority} onChange={(e) => setGwDraft((d) => ({ ...d, priority: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>HTTPS Endpoint 地址</span>
                    <input placeholder="https://your-foundry-guard.example.com/openai/v1" value={gwDraft.baseUrl} onChange={(e) => setGwDraft((d) => ({ ...d, baseUrl: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>API Key（加密落盘零回显）</span>
                    <input type="text" autoComplete="off" className="masked-secret-input" placeholder="输入网关密钥" value={gwDraft.apiKey} onChange={(e) => setGwDraft((d) => ({ ...d, apiKey: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>指定模型部署名（留空跟随请求）</span>
                    <input placeholder="可选，如 gpt-image-2.5-flare" value={gwDraft.modelOverride} onChange={(e) => setGwDraft((d) => ({ ...d, modelOverride: e.target.value }))} />
                  </label>
                </div>
                <div className="td-card-foot">
                  <label className="td-checkbox-inline">
                    <input type="checkbox" checked={gwDraft.isFoundryGuard} onChange={(e) => setGwDraft((d) => ({ ...d, isFoundryGuard: e.target.checked }))} />
                    标记为 Foundry Guard 智能网关（透传租户与全链路 Trace 头协同限流）
                  </label>
                  <button type="submit" className="primary-btn" disabled={busy || !gwDraft.name.trim() || !gwDraft.baseUrl.trim() || !gwDraft.apiKey.trim()}>
                    + 挂载到高可用模型池
                  </button>
                </div>

                {upstreams.length > 0 && (
                  <div className="td-list" style={{ marginTop: 10 }}>
                    {upstreams.map((gw) => (
                      <div key={gw.id} className="td-list-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                        <span>
                          <strong>P{gw.priority} · {gw.name}</strong>
                          {gw.isFoundryGuard && <> · <span className="td-role-tag">Foundry Guard</span></>}
                          {' · '}调用 {gw.totalCalls} 次（成功 {gw.successCalls}）
                          {' · '}429 限流 <strong>{gw.error429Count}</strong> 次
                          {' · '}异地接管救援 <strong>{gw.failoverRescues}</strong> 次
                          {gw.lastLatencyMs > 0 ? ` · ${gw.lastLatencyMs}ms` : ''}
                          {gw.coolingDown ? ' · ⏳ 限流冷却中' : (gw.enabled ? ' · 在线就绪' : ' · 已停用')}
                        </span>
                        <div className="workflow-toolbar">
                          <button type="button" disabled={busy} onClick={() => handleProbeUpstream(gw)}>真探活</button>
                          <button type="button" disabled={busy} onClick={() => handleToggleOrDeleteUpstream(gw, 'toggle')}>
                            {gw.enabled ? '暂停' : '启用'}
                          </button>
                          <button type="button" className="danger" disabled={busy} onClick={() => handleToggleOrDeleteUpstream(gw, 'delete')}>移除</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </form>

              <div className="td-card">
                <strong>平台定价倍率、峰值护栏与 BYOK 全局开关</strong>
                <div className="td-form-grid-3">
                  <label className="td-field">
                    <span>平台池零售倍率 (≥1.0，如 1.25 = 20% 毛利)</span>
                    <input type="number" step="0.05" min="1" max="5" value={budgetDraft.retailMultiplier} onChange={(e) => setBudgetDraft((d) => ({ ...d, retailMultiplier: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>新用户注册赠送算力 (USD，$0.30 = 30 点)</span>
                    <input type="number" step="0.1" min="0" value={budgetDraft.seedCreditsUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, seedCreditsUsd: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>单笔高消耗提醒阈值 (USD)</span>
                    <input type="number" step="0.05" min="0" value={budgetDraft.peakUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, peakUsd: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>平台总池日预算硬顶 (USD，0 不限)</span>
                    <input type="number" step="1" min="0" value={budgetDraft.dailyUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, dailyUsd: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>平台总池月预算硬顶 (USD，0 不限)</span>
                    <input type="number" step="5" min="0" value={budgetDraft.monthlyUsd} onChange={(e) => setBudgetDraft((d) => ({ ...d, monthlyUsd: e.target.value }))} />
                  </label>
                </div>
                <div className="td-card-foot">
                  <label className="td-checkbox-inline">
                    <input type="checkbox" checked={budgetDraft.allowByok} onChange={(e) => setBudgetDraft((d) => ({ ...d, allowByok: e.target.checked }))} />
                    允许符合套餐条件的用户使用自备密钥 BYOK（BYOK 调用不扣平台算力池，上游成本为 $0）
                  </label>
                  <button type="button" className="secondary-btn" disabled={busy} onClick={saveGovernanceSettings}>保存定价与预算</button>
                </div>
              </div>

              <form className="td-card" onSubmit={addCustomModel}>
                <strong>注册私有 / OpenAI 兼容扩展模型</strong>
                <div className="td-form-grid-2">
                  <label className="td-field">
                    <span>模型标识 ID</span>
                    <input placeholder="如 sdxl-turbo 或 internal-v1" value={newModel.id} onChange={(e) => setNewModel((m) => ({ ...m, id: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>前台展示名称</span>
                    <input placeholder="如 高速电商精绘模型" value={newModel.label} onChange={(e) => setNewModel((m) => ({ ...m, label: e.target.value }))} />
                  </label>
                  <label className="td-field">
                    <span>鉴权头格式</span>
                    <select value={newModel.authHeader} onChange={(e) => setNewModel((m) => ({ ...m, authHeader: e.target.value }))}>
                      <option value="bearer">Authorization: Bearer</option>
                      <option value="api-key">api-key 请求头</option>
                      <option value="x-key">x-key 请求头</option>
                    </select>
                  </label>
                  <label className="td-field">
                    <span>批发成本基准价 (USD/张)</span>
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
                        <span><strong>{cm.label}</strong> (<code>{cm.id}</code>) · 批发基准 {formatUsdFromMicros(cm.basePriceMicros)}/张</span>
                        <button type="button" className="danger" onClick={() => removeCustomModel(cm.id)}>移除</button>
                      </div>
                    ))}
                  </div>
                )}
              </form>
            </div>
          )}

          {tab === 'sre' && (
            <div className="td-section-stack">
              {vmCap && (
                <>
                  <div className="td-kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))' }}>
                    <div className="td-kpi-box">
                      <span>宿主机 CPU 负载 ({vmCap.cpuCores} 核)</span>
                      <strong>{vmCap.cpuLoadPct}% · Load {vmCap.load1m}</strong>
                      <small className="workflow-muted">{vmCap.hostname} ({vmCap.platform})</small>
                    </div>
                    <div className="td-kpi-box">
                      <span>内存承载状态</span>
                      <strong>{vmCap.memUsedPct}% 已用</strong>
                      <small className="workflow-muted">Node RSS {formatBytesHuman(vmCap.rssBytes)} / 总 {formatBytesHuman(vmCap.totalMemBytes)}</small>
                    </div>
                    <div className="td-kpi-box">
                      <span>磁盘空间 & 对象存储</span>
                      <strong>{vmCap.diskUsedPct}% · 剩 {formatBytesHuman(vmCap.diskFreeBytes)}</strong>
                      <small className="workflow-muted">SQLite {formatBytesHuman(vmCap.sqliteBytes)} · {vmCap.blobDriver}</small>
                    </div>
                    <div className="td-kpi-box">
                      <span>并发槽位 & 24h 体验脉搏</span>
                      <strong>运行 {vmCap.activeRunningJobs}/{vmCap.maxConcurrentJobs} (排队 {vmCap.queuedWaiters})</strong>
                      <small className="workflow-muted">生图成功率 {genSuccessPct}% · 手机端占 {mobilePct}% · 语音 {stats24h.voiceOkCount || 0}/{stats24h.voiceCount || 0}</small>
                    </div>
                  </div>

                  <div className={`td-card ${vmCap.scaleLevel !== 'healthy' ? 'td-highlight-card' : ''}`}>
                    <strong>服务器承载评估与扩容建议（{vmCap.scaleLevel === 'healthy' ? '✓ 单机宽裕' : vmCap.scaleLevel === 'urgent_scale' ? '⚠️ 建议立即扩容' : '提示关注'}）</strong>
                    <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: 13 }}>
                      {(vmCap.recommendations || []).map((rec, i) => <li key={i}>{rec}</li>)}
                    </ul>
                  </div>
                </>
              )}

              <div className="td-card">
                <div className="td-card-head" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong>全链路请求 Trace 与内容安全审计台（24h 共 {stats24h.totalTraces || 0} 笔 · 429 限流 {stats24h.rateLimit429Count || 0} · 合规拦截 {stats24h.contentFilterCount || 0} · 故障救援 {stats24h.failoverRescuedCount || 0}）</strong>
                    <p className="workflow-muted">依托 Azure Foundry 原生内容安全过滤，同时完整记录每笔请求的提示词摘要、模型节点、耗时与拦截原因备查。</p>
                  </div>
                  <div className="workflow-toolbar">
                    <select
                      aria-label="Trace 状态筛选"
                      value={traceFilter.category}
                      onChange={(e) => setTraceFilter((f) => ({ ...f, category: e.target.value }))}
                    >
                      <option value="">全部请求状态</option>
                      <option value="rate_limit_429">仅看 429 并发限流</option>
                      <option value="content_filter">仅看内容合规拦截 (ContentFilter)</option>
                      <option value="upstream_error">仅看 5xx / 网络异常</option>
                      <option value="failover">仅看触发多源故障切换</option>
                    </select>
                    <input
                      placeholder="搜 TraceID / 客户 / 提示词…"
                      value={traceFilter.q}
                      onChange={(e) => setTraceFilter((f) => ({ ...f, q: e.target.value }))}
                      style={{ width: 190 }}
                    />
                  </div>
                </div>

                {(tracesData?.items || []).length === 0 ? (
                  <p className="workflow-muted">当前筛选条件下暂无请求 Trace 记录。</p>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>时间 / Trace ID</th>
                          <th>客户 / 终端</th>
                          <th>模型 / 路由节点</th>
                          <th>提示词摘要 / 错误详情</th>
                          <th>状态 / 耗时</th>
                          <th>成本 / 扣费</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tracesData.items.map((tr) => (
                          <tr key={tr.traceId}>
                            <td>
                              <code>{tr.traceId.slice(0, 14)}</code>
                              <small className="workflow-muted" style={{ display: 'block' }}>{tr.createdAt?.slice(5, 19).replace('T', ' ')}</small>
                            </td>
                            <td>
                              <strong>{tr.workspaceName || tr.username || '本机'}</strong>
                              <small className="workflow-muted" style={{ display: 'block' }}>{tr.username} · {tr.clientDevice === 'mobile' ? '手机端' : '桌面端'}</small>
                            </td>
                            <td>
                              <span>{tr.model || tr.workflow}</span>
                              <small className="workflow-muted" style={{ display: 'block' }}>
                                {tr.gatewayName || tr.provider}
                                {tr.failoverAttempts > 0 ? ` (切源 ${tr.failoverAttempts} 次)` : ''}
                              </small>
                            </td>
                            <td style={{ maxWidth: 260 }}>
                              <span style={{ display: 'block', wordBreak: 'break-word' }}>{tr.promptExcerpt || '—'}</span>
                              {tr.errorMessage && (
                                <small className="td-error-note" style={{ display: 'block' }}>
                                  [{tr.errorCode || tr.statusCode}] {tr.errorMessage}
                                </small>
                              )}
                            </td>
                            <td>
                              <span className="td-role-tag">{TRACE_CATEGORY_LABELS[tr.statusCategory] || tr.statusCode}</span>
                              <small className="workflow-muted" style={{ display: 'block' }}>{tr.latencyMs} ms</small>
                            </td>
                            <td>
                              <span>{formatCreditsFromMicros(tr.retailChargedMicros, '点')}</span>
                              <small className="workflow-muted" style={{ display: 'block' }}>成本 {formatUsdFromMicros(tr.upstreamCostMicros)}</small>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="td-card">
                <div className="td-card-head">
                  <div>
                    <strong>公网分享举报风控 & 孤儿资产回收（Asset GC）</strong>
                    <p>被举报满 3 次的分享短链自动隔离防微信封域；孤儿图片默认保护 1 小时内活跃资产。</p>
                  </div>
                  <div className="workflow-toolbar">
                    <button type="button" disabled={busy} onClick={scanGc}>扫描孤儿图片</button>
                    {gcReport && gcReport.orphanCount > 0 && (
                      <button type="button" className="danger" disabled={busy} onClick={sweepGc}>
                        清理 {gcReport.orphanCount} 项 ({formatBytesHuman(gcReport.reclaimableBytes)})
                      </button>
                    )}
                  </div>
                </div>
                {gcReport && (
                  <small className="workflow-muted">
                    在用资产：{gcReport.referencedCount} 项 · 可回收孤儿：{gcReport.orphanCount} 项 · 近期保护：{gcReport.protectedRecentCount} 项
                  </small>
                )}
                {flaggedShares.length > 0 && (
                  <div className="td-list" style={{ marginTop: 8 }}>
                    {flaggedShares.map((s) => (
                      <div key={s.token} className="td-list-row">
                        <span>
                          <strong>{s.title}</strong> (<code>/s/{s.token.slice(0, 6)}…</code>) · 举报 {s.reportedCount} 次 · {s.quarantinedAt ? '已隔离下架' : '在线'}
                        </span>
                        <button type="button" className={s.quarantinedAt ? '' : 'danger'} onClick={() => handleToggleShareQuarantine(s)}>
                          {s.quarantinedAt ? '解封恢复' : '立即下架'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'team' && (
            <div className="td-section-stack">
              {vInfo?.studioMode === 'desktop' && (
                <div className="td-subtle-note">
                  当前运行于 <strong>桌面单机免登录模式</strong>；当在服务器通过 <code>STUDIO_MODE=web</code> 或 <code>STUDIO_MODE=saas</code> 启动时，下方创建的邀请短链与权限配额自动接管访问控制。
                </div>
              )}

              <form className="td-card" onSubmit={createMember}>
                <div className="td-card-head">
                  <div>
                    <strong>成员免密邀请与一次性口令入驻</strong>
                    <p>推荐使用「24h 单次邀请短链」让成员通过验证码自助入驻；也可自动签发一次性口令。</p>
                  </div>
                  {vInfo?.studioMode !== 'desktop' && (
                    <button type="button" className="secondary-btn" disabled={busy} onClick={generateQuickInviteLink}>
                      生成 24h 单次邀请短链
                    </button>
                  )}
                </div>

                {latestInviteUrl && (
                  <div className="share-active-box">
                    <code style={{ overflowWrap: 'anywhere', wordBreak: 'break-all' }}>{latestInviteUrl}</code>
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
                        自动生成 12 位一次性口令并盲复制（首次登录强制改密）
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
                      <option value="creator">Creator · 设计师/运营（可出图，不可见密钥）</option>
                      <option value="viewer">Viewer · 审阅客户（只读零扣费）</option>
                      <option value="admin">Admin · 空间管理员</option>
                    </select>
                  </label>
                  <label className="td-field">
                    <span>月度算力限额 (USD，0 不限)</span>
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
                    自动生成一次性临时口令（首次登录强制改密）
                  </label>
                  <button
                    type="submit"
                    className="primary-btn"
                    disabled={busy || !newUser.username.trim() || (!newUser.autoTempPass && newUser.password.length < 8)}
                  >
                    {newUser.autoTempPass ? '创建成员并复制首登链接' : '创建成员'}
                  </button>
                </div>

                {latestFirstLoginInfo && (
                  <div className="share-active-box" style={{ marginTop: 6 }}>
                    <small className="workflow-muted">成员 <strong>{latestFirstLoginInfo.username}</strong> 的 24h 首次登录激活链接：</small>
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
                <strong>全站账号名录（{users.length} 人）</strong>
                {users.length === 0 ? (
                  <p className="workflow-muted">暂无账号记录。</p>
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
                          {' · '}本月已用 {formatCreditsFromMicros(u.monthlyUsedMicros)} / {u.monthlyQuotaMicros > 0 ? formatCreditsFromMicros(u.monthlyQuotaMicros) : '不限'}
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

          {tab === 'releases' && vInfo && (
            <div className="td-section-stack">
              <div className="td-kpi-row">
                <div className="td-kpi-box"><span>当前运行版本</span><strong>v{vInfo.version} ({vInfo.gitShortSha || 'local'})</strong></div>
                <div className="td-kpi-box"><span>运行模式 / 数据库</span><strong>{vInfo.studioMode.toUpperCase()} · {vInfo.topology?.dbDriver}</strong></div>
                <div className="td-kpi-box"><span>Guardian 自愈守护</span><strong>{overview?.guardianConfigured ? (overview?.guardian?.currentDigest || '已连接') : '单机免守护'}</strong></div>
                <div className="td-kpi-box"><span>正式环境净库锁</span><strong>{overview?.settings?.productionCleanSlate ? '✓ 已锁定' : '未锁定'}</strong></div>
              </div>

              <div className="td-card">
                <div className="td-card-head">
                  <div>
                    <strong>正式投产净库防回灌锁（Clean-Slate）</strong>
                    <p>先通过 SQLite VACUUM INTO 生成完整快照备份，清理演示数据并写入持久化防回流锁。</p>
                  </div>
                  <button type="button" className="secondary-btn" disabled={busy || overview?.settings?.productionCleanSlate} onClick={handleCleanSlate}>
                    {overview?.settings?.productionCleanSlate ? '✓ 净库锁已生效' : '备份并执行生产净库'}
                  </button>
                </div>
              </div>

              {overview?.guardianConfigured ? (
                <div className="td-card">
                  <strong>CI/CD 容器平滑升级与探活失败秒级回滚</strong>
                  <div className="td-inline-upgrade">
                    <input
                      type="text"
                      value={targetImageDraft}
                      onChange={(e) => setTargetImageDraft(e.target.value)}
                      placeholder="输入目标镜像，如 ghcr.io/wanggaoxiong/image-studio:v1.5.1"
                    />
                    <button type="button" className="primary-btn" disabled={busy || !targetImageDraft.trim()} onClick={() => triggerUpgrade(targetImageDraft)}>
                      一键平滑升级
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
                  提示：在 Ubuntu VM 使用 <code>deploy/ubuntu-install.sh</code> 或 <code>docker compose -f deploy/docker-compose.cloudflare.yml up -d</code> 启动后，推送 GitHub Release 即由 GHCR + Guardian Sidecar 自动无损迭代升级，探活失败自动秒级回滚。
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
                  <strong>GitHub 已发布版本列表</strong>
                  <div className="td-list">
                    {releases.map((rel) => (
                      <div key={rel.tag} className="td-list-row">
                        <span><strong>{rel.tag}</strong> · {rel.name}</span>
                        {overview?.guardianConfigured && (
                          <button type="button" className="secondary-btn slim" disabled={busy || rel.quarantined} onClick={() => triggerUpgrade(rel.suggestedImage)}>
                            {rel.quarantined ? '已隔离' : '平滑升级到此版'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'source' && vInfo?.canViewSourceBuild === true && (
            <div className="td-section-stack">
              <div className="td-subtle-note">
                <strong>超管专属权限隔离保护：</strong>源码包与各环境编译指令已对普通个人及企业订阅客户彻底隐藏（API 硬件级脱敏），仅平台所有者在此页面可见。
              </div>

              <div className="td-card td-highlight-card">
                <div className="td-card-head">
                  <div>
                    <strong>最小可编译源码包：{vInfo.releases?.sourceBundleFilename}</strong>
                    <p>剔除 node_modules / .git / 本机配置与任何密钥；附带 SHA256SUMS.txt 完整性清单与跨平台脚本。</p>
                  </div>
                  {vInfo.releases?.latestReleaseUrl && (
                    <button type="button" className="primary-btn" onClick={() => window.open(vInfo.releases.latestReleaseUrl, '_blank', 'noopener,noreferrer')}>
                      打开 GitHub Release
                    </button>
                  )}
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
