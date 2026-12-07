import React, { useCallback, useEffect, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { copyTextSafely } from '../../clipboard.mjs'
import { creditsToMicros, formatCreditsFromMicros } from '../../../shared/finops-estimator.mjs'

const PLAN_LABELS = {
  seed: 'Starter 体验版',
  pro: 'Pro 个人专业版',
  team: 'Team 团队协作版',
  enterprise: 'Enterprise 企业旗舰版',
}

export default function WorkspaceSettingsModal({
  workspace,
  user,
  onWorkspaceChanged,
  onClose,
}) {
  const isWsAdmin = ['owner', 'admin'].includes(workspace?.memberRole) || Boolean(user?.isPlatformSuperadmin)
  const [tab, setTab] = useState('members')
  const [members, setMembers] = useState([])
  const [invites, setInvites] = useState([])
  const [ledger, setLedger] = useState(null)
  const [tenantByok, setTenantByok] = useState(null)
  const [ssoConfig, setSsoConfig] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const [inviteDraft, setInviteDraft] = useState({ role: 'creator', limitPoints: '1500', ttlHours: 24, maxUses: 1, note: '' })
  const [latestInviteUrl, setLatestInviteUrl] = useState('')
  const [byokDraft, setByokDraft] = useState({
    provider: 'azure-openai',
    baseUrl: '',
    model: 'gpt-image-2.5-flare',
    apiVersion: '',
    apiKey: '',
  })
  const [ssoDraft, setSsoDraft] = useState({
    slug: workspace?.slug || '',
    displayName: `${workspace?.name || '企业'} SSO`,
    emailDomain: '',
    issuerUrl: '',
    authorizationEndpoint: '',
    tokenEndpoint: '',
    userinfoEndpoint: '',
    clientId: '',
    clientSecret: '',
    defaultRole: 'creator',
    enabled: true,
  })
  const [newWsName, setNewWsName] = useState('')
  const [redeemCode, setRedeemCode] = useState('')

  async function handleRedeemEnterpriseCode(e) {
    e.preventDefault()
    if (!redeemCode.trim() || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/billing/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: redeemCode.trim(), workspaceId: workspace?.id }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '兑换未成功')
      setRedeemCode('')
      setNotice(`✓ 兑换成功！当前档位：${PLAN_LABELS[data.planTier] || data.planTier}，团队总余量：⚡ ${formatCreditsFromMicros(data.creditBalanceMicros)}`)
      await loadData()
      onWorkspaceChanged?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const loadData = useCallback(async () => {
    if (!workspace?.id) return
    setError('')
    try {
      const [mRes, bRes, lRes] = await Promise.all([
        apiFetch('/api/workspaces/current/members'),
        apiFetch('/api/workspaces/current/byok'),
        apiFetch('/api/billing/ledger?limit=50'),
      ])
      if (mRes.ok) setMembers((await mRes.json()).members || [])
      if (lRes.ok) setLedger(await lRes.json())
      if (bRes.ok) {
        const bd = (await bRes.json()).tenantByok
        setTenantByok(bd)
        if (bd) {
          setByokDraft((d) => ({
            ...d,
            provider: bd.provider || 'azure-openai',
            baseUrl: bd.baseUrl || '',
            model: bd.model || 'gpt-image-2.5-flare',
            apiVersion: bd.apiVersion || '',
          }))
        }
      }
      if (isWsAdmin) {
        const [iRes, sRes] = await Promise.all([
          apiFetch('/api/workspaces/current/invites'),
          apiFetch('/api/workspaces/current/sso'),
        ])
        if (iRes.ok) setInvites((await iRes.json()).invites || [])
        if (sRes.ok) {
          const sd = (await sRes.json()).sso
          setSsoConfig(sd)
          if (sd) {
            setSsoDraft((d) => ({
              ...d,
              slug: sd.slug || '',
              displayName: sd.displayName || '',
              emailDomain: sd.emailDomain || '',
              issuerUrl: sd.issuerUrl || '',
              authorizationEndpoint: sd.authorizationEndpoint || '',
              tokenEndpoint: sd.tokenEndpoint || '',
              userinfoEndpoint: sd.userinfoEndpoint || '',
              clientId: sd.clientId || '',
              defaultRole: sd.defaultRole || 'creator',
              enabled: sd.enabled !== false,
            }))
          }
        }
      }
    } catch (err) {
      setError(err.message || '读取空间设置失败')
    }
  }, [isWsAdmin, workspace?.id])

  useEffect(() => { loadData() }, [loadData])

  async function handleCreateInvite(e) {
    e.preventDefault()
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/workspaces/current/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: inviteDraft.role,
          memberMonthlyLimitMicros: creditsToMicros(inviteDraft.limitPoints),
          ttlHours: Number(inviteDraft.ttlHours),
          maxUses: Number(inviteDraft.maxUses),
          note: inviteDraft.note,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '生成邀请短链失败')
      setLatestInviteUrl(data.inviteUrl)
      const copied = await copyTextSafely(data.inviteUrl)
      setNotice(copied.ok ? '✓ 已生成单次邀请链接并自动复制到剪贴板，可直接发微信邀请成员入驻！' : '✓ 已生成邀请链接，请点击复制发送给成员。')
      await loadData()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleRevokeInvite(token) {
    setBusy(true); setError('')
    try {
      await apiFetch('/api/workspaces/current/invites/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      if (latestInviteUrl.includes(token)) setLatestInviteUrl('')
      await loadData()
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveTenantByok(e) {
    e.preventDefault()
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/workspaces/current/byok', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(byokDraft),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '保存企业密钥失败')
      setTenantByok(data.tenantByok)
      setByokDraft((d) => ({ ...d, apiKey: '' }))
      setNotice('✓ 企业共享密钥已通过租户独立 DEK 双层信封加密落库；空间成员可零明文无感调用。')
      onWorkspaceChanged?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleClearTenantByok() {
    setBusy(true); setError('')
    try {
      const res = await apiFetch('/api/workspaces/current/byok', { method: 'DELETE' })
      if (res.ok) {
        setTenantByok(null)
        setNotice('已移除企业共享 BYOK 密钥。')
        onWorkspaceChanged?.()
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveSso(e) {
    e.preventDefault()
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/workspaces/current/sso', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ssoDraft),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '保存企业 SSO 配置失败')
      setSsoConfig(data.sso)
      setSsoDraft((d) => ({ ...d, clientSecret: '' }))
      setNotice(`✓ 已保存企业 OIDC SSO 配置（标识：${data.sso.slug}），员工可通过企业邮箱或标识单点登录自动入驻。`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateSubWorkspace(e) {
    e.preventDefault()
    if (!newWsName.trim()) return
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newWsName.trim(), kind: 'team' }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '新建空间失败')
      setNewWsName('')
      setNotice(`✓ 已创建并切换至独立隔离空间「${data.workspace.name}」`)
      onWorkspaceChanged?.(data.workspace)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleExportWorkspaceCsv() {
    setError('')
    try {
      const res = await apiFetch('/api/workspaces/current/ledger.csv?hours=720')
      if (!res.ok) throw new Error('导出空间账单失败')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `workspace-ledger-${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 400)
      setNotice('✓ 已导出本空间近 30 天财务对账单（UTF-8 CSV）')
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <WorkflowModal label="工作空间成员、密钥与企业 SSO" onClose={onClose}>
      <section className="workflow-dialog td-fixed-console">
        <header className="td-modal-header">
          <div>
            <h2>{workspace?.name || '当前工作空间'} · 企业团队管理中心</h2>
            <p>
              订阅版本：<strong>{PLAN_LABELS[workspace?.planTier] || workspace?.planTier || 'Team'}</strong>
              {' · '}团队可用算力：<strong>⚡ {formatCreditsFromMicros(workspace?.creditBalanceMicros || 0)}</strong>
              {' · '}您的权限：<strong>{workspace?.memberRole || user?.role}</strong>
            </p>
          </div>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        <div className="td-console-shell">
          <nav className="td-console-nav" role="tablist" aria-label="空间设置分区">
            {[
              ['members', '成员与配额分配', '免密邀请 / 月度限额'],
              ['billing', '算力账本与对账', '三桶余额 / 充值消费记录'],
              ['byok', '企业托管 BYOK', '双层加密 / 成员零明文'],
              ...(isWsAdmin ? [['sso', '企业 SSO 单点登录', 'OIDC 飞书/企微/Entra']] : []),
              ['multi', '多品牌隔离空间', '新建子空间 / 独立资产'],
            ].map(([k, title, sub]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                className={`td-nav-item ${tab === k ? 'active' : ''}`}
                onClick={() => { setTab(k); setError(''); setNotice('') }}
              >
                <strong>{title}</strong>
                <small>{sub}</small>
              </button>
            ))}
          </nav>

          <div className="td-console-main">
            {error && <div className="td-alert error" role="alert">{error}</div>}
            {notice && <div className="td-alert ok" role="status">{notice}</div>}

            {tab === 'members' && (
              <div className="td-section-stack">
                {isWsAdmin && (
                  <form className="td-card" onSubmit={handleCreateInvite}>
                    <strong>一键签发成员邀请链接（员工扫码/点开自助入驻，无需代设密码）</strong>
                    <div className="td-form-grid-3">
                      <label className="td-field">
                        <span>授予空间角色</span>
                        <select value={inviteDraft.role} onChange={(e) => setInviteDraft((d) => ({ ...d, role: e.target.value }))}>
                          <option value="creator">Creator · 设计师/运营</option>
                          <option value="viewer">Viewer · 客户/只读审阅</option>
                          <option value="admin">Admin · 部门管理员</option>
                        </select>
                      </label>
                      <label className="td-field">
                        <span>成员月度配额上限 (算力点，0 不限)</span>
                        <input type="number" min="0" step="100" value={inviteDraft.limitPoints} onChange={(e) => setInviteDraft((d) => ({ ...d, limitPoints: e.target.value }))} />
                      </label>
                      <label className="td-field">
                        <span>链接有效期</span>
                        <select value={inviteDraft.ttlHours} onChange={(e) => setInviteDraft((d) => ({ ...d, ttlHours: Number(e.target.value) }))}>
                          <option value={24}>24 小时内有效（单次安全）</option>
                          <option value={72}>3 天内有效</option>
                          <option value={168}>7 天内有效</option>
                        </select>
                      </label>
                    </div>
                    <div className="td-card-foot">
                      <small className="workflow-muted">受邀人打开链接后通过邮箱/短信验证码或已有账号一键加入，全程零明文密码经手。</small>
                      <button type="submit" className="primary-btn" disabled={busy}>生成邀请链接并复制</button>
                    </div>

                    {latestInviteUrl && (
                      <div className="share-active-box">
                        <code style={{ overflowWrap: 'anywhere', wordBreak: 'break-all' }}>{latestInviteUrl}</code>
                        <div className="workflow-toolbar">
                          <button type="button" onClick={() => copyTextSafely(latestInviteUrl).then((r) => setNotice(r.ok ? '✓ 已复制邀请链接' : r.error))}>复制链接</button>
                        </div>
                      </div>
                    )}
                  </form>
                )}

                {isWsAdmin && invites.filter((i) => !i.revokedAt && i.usedCount < i.maxUses).length > 0 && (
                  <div className="td-card">
                    <strong>待使用的有效邀请（{invites.filter((i) => !i.revokedAt && i.usedCount < i.maxUses).length} 条）</strong>
                    <div className="td-list">
                      {invites.filter((i) => !i.revokedAt && i.usedCount < i.maxUses).map((inv) => (
                        <div key={inv.token} className="td-list-row">
                          <span>角色：<strong>{inv.role}</strong> · 已用 {inv.usedCount}/{inv.maxUses} · 截止 {inv.expiresAt?.slice(0, 16).replace('T', ' ')}</span>
                          <button type="button" className="danger" onClick={() => handleRevokeInvite(inv.token)}>撤回失效</button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="td-card">
                  <strong>空间成员与月度消耗台账（{members.length} 人）</strong>
                  <div className="td-list">
                    {members.map((m) => (
                      <div key={m.userId} className="td-list-row">
                        <span>
                          <strong>{m.displayName || m.username}</strong>
                          <small className="workflow-muted"> ({m.email || m.phone || m.username})</small>
                          {' · '}<span className="td-role-tag">{m.role}</span>
                          {' · '}本月已用 {formatCreditsFromMicros(m.monthlyUsedMicros)} / {m.memberMonthlyLimitMicros > 0 ? formatCreditsFromMicros(m.memberMonthlyLimitMicros) : '不限'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'billing' && (
              <div className="td-section-stack">
                <div className="td-kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                  <div className="td-kpi-box">
                    <span>团队可用总算力</span>
                    <strong>⚡ {formatCreditsFromMicros(ledger?.wallet?.creditBalanceMicros ?? workspace?.creditBalanceMicros ?? 0)}</strong>
                  </div>
                  <div className="td-kpi-box">
                    <span>① 体验赠送桶</span>
                    <strong>{formatCreditsFromMicros(ledger?.wallet?.promoCreditsMicros ?? workspace?.promoCreditsMicros ?? 0, '点')}</strong>
                  </div>
                  <div className="td-kpi-box">
                    <span>② 月度订阅桶</span>
                    <strong>{formatCreditsFromMicros(ledger?.wallet?.monthlyCreditsMicros ?? workspace?.monthlyCreditsMicros ?? 0, '点')}</strong>
                  </div>
                  <div className="td-kpi-box">
                    <span>③ 永久充值桶</span>
                    <strong>{formatCreditsFromMicros(ledger?.wallet?.topupCreditsMicros ?? workspace?.topupCreditsMicros ?? 0, '点')}</strong>
                  </div>
                </div>

                {isWsAdmin && (
                  <form className="td-card" onSubmit={handleRedeemEnterpriseCode}>
                    <div className="td-card-head" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <div>
                        <strong>兑换企业套餐升级码 / 团队算力充值卡</strong>
                        <p className="workflow-muted">支持升级 Team / Enterprise 旗舰版或充值团队共享算力点。</p>
                      </div>
                      <button type="button" className="secondary-btn slim" onClick={handleExportWorkspaceCsv}>
                        导出本空间对账单 (.csv)
                      </button>
                    </div>
                    <div className="otp-input-row" style={{ marginTop: 8 }}>
                      <input
                        value={redeemCode}
                        onChange={(e) => setRedeemCode(e.target.value)}
                        placeholder="输入企业激活码，如 TEA-XXXX-XXXX-XXXX"
                        autoComplete="off"
                      />
                      <button type="submit" className="primary-btn" disabled={busy || redeemCode.trim().length < 6}>
                        立即兑换入账
                      </button>
                    </div>
                  </form>
                )}

                <div className="td-card">
                  <strong>团队充值与套餐入账记录</strong>
                  {(ledger?.creditTransactions || []).length === 0 ? (
                    <p className="workflow-muted">暂无充值记录。</p>
                  ) : (
                    <div className="td-list">
                      {ledger.creditTransactions.slice(0, 12).map((tx) => (
                        <div key={tx.id} className="td-list-row">
                          <span>{tx.createdAt?.slice(0, 16).replace('T', ' ')} · <strong>{tx.title}</strong></span>
                          <strong>+{formatCreditsFromMicros(tx.deltaMicros)}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="td-card">
                  <strong>成员模型调用与算力扣费流水</strong>
                  {(ledger?.usageRecords || []).length === 0 ? (
                    <p className="workflow-muted">暂无成员调用流水。</p>
                  ) : (
                    <div className="td-list">
                      {ledger.usageRecords.slice(0, 20).map((rec) => (
                        <div key={rec.id} className="td-list-row">
                          <span>
                            <strong>{rec.memberName}</strong> · {rec.model} ({rec.imageCount}张 · {rec.size})
                            <small className="workflow-muted"> · {rec.createdAt?.slice(5, 19).replace('T', ' ')}</small>
                          </span>
                          <strong>
                            {rec.status === 'released' || rec.billingSource === 'byok'
                              ? '0 算力点'
                              : `-${formatCreditsFromMicros(rec.chargedMicros)}`}
                          </strong>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'byok' && (
              <div className="td-section-stack">
                <div className="td-subtle-note">
                  <strong>双轨模型机制说明：</strong>空间既可直接消耗<strong>「平台模型池算力」</strong>（免配海外卡，支持多模型盲测竞技场），也可由 IT 管理员在此配置<strong>「企业共享加密 BYOK」</strong>（采用 <code>MASTER_KEK → Tenant_DEK</code> 双层信封加密，空间设计师调用公司配额时 0 明文接触 API Key）。
                </div>

                <form className="td-card" onSubmit={handleSaveTenantByok}>
                  <div className="td-card-head">
                    <div>
                      <strong>企业空间托管共享密钥（Tenant Shared BYOK）</strong>
                      <p>{tenantByok?.configured ? `当前已就绪：${tenantByok.provider} · ${tenantByok.model} (${tenantByok.maskedApiKey})` : '当前尚未配置企业共享密钥，默认使用平台模型算力池。'}</p>
                    </div>
                    {tenantByok?.configured && isWsAdmin && (
                      <button type="button" className="danger" disabled={busy} onClick={handleClearTenantByok}>移除企业密钥</button>
                    )}
                  </div>

                  {isWsAdmin ? (
                    <>
                      <div className="td-form-grid-2">
                        <label className="td-field">
                          <span>模型网关类型</span>
                          <select value={byokDraft.provider} onChange={(e) => setByokDraft((d) => ({ ...d, provider: e.target.value }))}>
                            <option value="azure-openai">Azure OpenAI / Foundry</option>
                            <option value="openai">OpenAI 官方或兼容网关</option>
                            <option value="bfl-flux">Black Forest Labs FLUX</option>
                            <option value="mai-image">Microsoft MAI Image</option>
                          </select>
                        </label>
                        <label className="td-field">
                          <span>默认调度部署名 / 模型 ID</span>
                          <input value={byokDraft.model} onChange={(e) => setByokDraft((d) => ({ ...d, model: e.target.value }))} placeholder="如 gpt-image-2.5-flare" />
                        </label>
                        <label className="td-field">
                          <span>HTTPS 网关地址 (强制 SSRF 守卫校验)</span>
                          <input value={byokDraft.baseUrl} onChange={(e) => setByokDraft((d) => ({ ...d, baseUrl: e.target.value }))} placeholder="https://your-resource.openai.azure.com/openai/v1" />
                        </label>
                        <label className="td-field">
                          <span>企业 API Key（加密入库，前端零回显）</span>
                          <input type="text" autoComplete="off" className="masked-secret-input" value={byokDraft.apiKey} onChange={(e) => setByokDraft((d) => ({ ...d, apiKey: e.target.value }))} placeholder={tenantByok?.configured ? '留空保持原加密密钥不变' : '粘贴企业 API Key'} />
                        </label>
                      </div>
                      <div className="td-card-foot">
                        <small className="workflow-muted">{workspace?.allowTenantByok ? '✓ 当前空间套餐已解锁企业托管 BYOK 权益' : '提示：Seed/Pro 个人档需由平台超管开启或升级 Team 套餐后保存'}</small>
                        <button type="submit" className="primary-btn" disabled={busy || !byokDraft.baseUrl.trim()}>加密保存企业密钥</button>
                      </div>
                    </>
                  ) : (
                    <p className="workflow-muted">仅空间管理员可录入或轮换企业共享密钥；您在画布创作时系统将自动无感路由。</p>
                  )}
                </form>
              </div>
            )}

            {tab === 'sso' && (
              <div className="td-section-stack">
                <form className="td-card" onSubmit={handleSaveSso}>
                  <strong>企业 OIDC 单点登录集成（预留标准协议口）</strong>
                  <p className="workflow-muted">支持对接 Microsoft Entra ID (Azure AD)、飞书企业自建应用、企业微信 OIDC、Okta 或 Auth0。配置后员工在登录页输入企业邮箱即可一键跳转认证并自动加入本空间。</p>
                  <div className="td-form-grid-2">
                    <label className="td-field">
                      <span>企业 SSO 唯一标识 (Slug)</span>
                      <input value={ssoDraft.slug} onChange={(e) => setSsoDraft((d) => ({ ...d, slug: e.target.value }))} placeholder="如 acme-corp" disabled={!isWsAdmin} />
                    </label>
                    <label className="td-field">
                      <span>绑定企业邮箱域名（选填，用于自动识别）</span>
                      <input value={ssoDraft.emailDomain} onChange={(e) => setSsoDraft((d) => ({ ...d, emailDomain: e.target.value }))} placeholder="如 acme.com" disabled={!isWsAdmin} />
                    </label>
                    <label className="td-field">
                      <span>Authorization Endpoint (HTTPS)</span>
                      <input value={ssoDraft.authorizationEndpoint} onChange={(e) => setSsoDraft((d) => ({ ...d, authorizationEndpoint: e.target.value }))} placeholder="https://login.microsoftonline.com/.../oauth2/v2.0/authorize" disabled={!isWsAdmin} />
                    </label>
                    <label className="td-field">
                      <span>Token Endpoint (HTTPS)</span>
                      <input value={ssoDraft.tokenEndpoint} onChange={(e) => setSsoDraft((d) => ({ ...d, tokenEndpoint: e.target.value }))} placeholder="https://login.microsoftonline.com/.../oauth2/v2.0/token" disabled={!isWsAdmin} />
                    </label>
                    <label className="td-field">
                      <span>Client ID</span>
                      <input value={ssoDraft.clientId} onChange={(e) => setSsoDraft((d) => ({ ...d, clientId: e.target.value }))} placeholder="OIDC 应用 Client ID" disabled={!isWsAdmin} />
                    </label>
                    <label className="td-field">
                      <span>Client Secret（租户 DEK 加密存储）</span>
                      <input type="text" autoComplete="off" className="masked-secret-input" value={ssoDraft.clientSecret} onChange={(e) => setSsoDraft((d) => ({ ...d, clientSecret: e.target.value }))} placeholder={ssoConfig?.hasClientSecret ? '已加密配置，留空保持不变' : '粘贴 Client Secret'} disabled={!isWsAdmin} />
                    </label>
                  </div>
                  {isWsAdmin && (
                    <div className="td-card-foot">
                      <small className="workflow-muted">回调地址请填写：<code style={{ overflowWrap: 'anywhere', wordBreak: 'break-all' }}>{`${window.location.origin}/api/auth/sso/${ssoDraft.slug || 'your-slug'}/callback`}</code></small>
                      <button type="submit" className="primary-btn" disabled={busy || !ssoDraft.authorizationEndpoint.trim() || !ssoDraft.tokenEndpoint.trim() || !ssoDraft.clientId.trim()}>保存企业 SSO</button>
                    </div>
                  )}
                </form>
              </div>
            )}

            {tab === 'multi' && (
              <div className="td-section-stack">
                <form className="td-card" onSubmit={handleCreateSubWorkspace}>
                  <strong>新建独立品牌 / 客户隔离空间（适合代运营 TP、集团多部门与子品牌）</strong>
                  <p className="workflow-muted">不同空间的项目、未上市新品原图、分享短链、独立加密密钥（DEK）与算力账本 100% 物理隔离不串客。</p>
                  <div className="td-inline-upgrade">
                    <input value={newWsName} onChange={(e) => setNewWsName(e.target.value)} placeholder="输入新空间名称，如：XX 美妆旗舰店项目组" maxLength={60} />
                    <button type="submit" className="primary-btn" disabled={busy || newWsName.trim().length < 2}>+ 创建独立空间</button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      </section>
    </WorkflowModal>
  )
}
