import React, { useCallback, useEffect, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { formatCreditsFromMicros } from '../../../shared/finops-estimator.mjs'
import { billingDescription } from '../../generationReceipt.mjs'

const PERSONAL_PLAN_NAMES = {
  seed: 'Starter 个人体验版',
  pro: 'Pro 个人专业版',
  team: 'Team 团队协作版',
  enterprise: 'Enterprise 企业旗舰版',
}

const BUCKET_LABELS = {
  promo: '体验赠送算力',
  monthly: '月度订阅算力',
  topup: '永久充值算力',
}

/**
 * Clean, focused Personal Subscriber Center (`Starter` vs `Pro`):
 * - Intuitive integer `算力点` with 3-bucket waterfall (`赠送 -> 月度 -> 永久`)
 * - Full transparency on Recharge History & Itemized Model Consumption
 * - Multi-device sync indicator + 1-click Activation Code Redemption + optional Personal BYOK
 */
export default function PersonalAccountModal({
  workspace,
  user,
  onUpdated,
  onClose,
}) {
  const [subTab, setSubTab] = useState('overview')
  const [ledger, setLedger] = useState(null)
  const [redeemCode, setRedeemCode] = useState('')
  const [byok, setByok] = useState(null)
  const [byokDraft, setByokDraft] = useState({
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-image-2.5-flare',
    apiKey: '',
  })
  const [showByokForm, setShowByokForm] = useState(false)
  const [newTeamName, setNewTeamName] = useState('')
  const [showCreateTeam, setShowCreateTeam] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const loadAccountData = useCallback(async () => {
    try {
      const [ledRes, byokRes] = await Promise.all([
        apiFetch('/api/billing/ledger?limit=40'),
        apiFetch('/api/user/byok'),
      ])
      if (ledRes.ok) setLedger(await ledRes.json())
      if (byokRes.ok) {
        const d = await byokRes.json()
        if (d?.userByok) {
          setByok(d.userByok)
          setByokDraft((prev) => ({
            ...prev,
            provider: d.userByok.provider || 'openai',
            baseUrl: d.userByok.baseUrl || '',
            model: d.userByok.model || 'gpt-image-2.5-flare',
          }))
        }
      }
    } catch {}
  }, [])

  useEffect(() => {
    loadAccountData()
  }, [loadAccountData])

  async function handleRedeem(e) {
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
      setNotice(`✓ 兑换成功！当前套餐：${PERSONAL_PLAN_NAMES[data.planTier] || data.planTier}，可用余额：${formatCreditsFromMicros(data.creditBalanceMicros)}`)
      await loadAccountData()
      onUpdated?.()
    } catch (err) {
      setError(err.message || '兑换失败')
    } finally {
      setBusy(false)
    }
  }

  async function handleSavePersonalKey(e) {
    e.preventDefault()
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/user/byok', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(byokDraft),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '保存密钥失败')
      setByok(data.userByok)
      setByokDraft((d) => ({ ...d, apiKey: '' }))
      setShowByokForm(false)
      setNotice('✓ 已绑定您的个人 API Key（加密保存，生图不扣平台算力点）')
      onUpdated?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleClearPersonalKey() {
    setBusy(true); setError('')
    try {
      const res = await apiFetch('/api/user/byok', { method: 'DELETE' })
      if (res.ok) {
        setByok(null)
        setNotice('已移除个人密钥，恢复使用平台模型池。')
        onUpdated?.()
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateTeamWorkspace(e) {
    e.preventDefault()
    if (!newTeamName.trim() || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await apiFetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newTeamName.trim(), kind: 'team' }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '创建团队空间失败')
      setNewTeamName('')
      setShowCreateTeam(false)
      onUpdated?.(data.workspace)
      onClose?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const wallet = ledger?.wallet || {
    planTier: workspace?.planTier || 'seed',
    creditBalanceMicros: workspace?.creditBalanceMicros || 0,
    promoCreditsMicros: workspace?.promoCreditsMicros || 0,
    monthlyCreditsMicros: workspace?.monthlyCreditsMicros || 0,
    topupCreditsMicros: workspace?.topupCreditsMicros || 0,
    totalConsumedMicros: workspace?.totalConsumedMicros || 0,
    lowBalanceAlert: workspace?.lowBalanceAlert || false,
  }
  const isProOrAbove = ['pro', 'team', 'enterprise'].includes(wallet.planTier)

  return (
    <WorkflowModal label="我的账户、套餐与算力账单" onClose={onClose}>
      <section className="workflow-dialog personal-account-dialog">
        <header className="td-modal-header">
          <div>
            <h2>我的会员与算力包</h2>
            <p>
              {user?.displayName || user?.username || '创作者'}
              {' · '}{user?.email || user?.phone || '多端云同步已开启（电脑 / 手机 / 平板实时漫游）'}
            </p>
          </div>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        <div className="mode-switch-bar" role="tablist" aria-label="个人算力分页" style={{ marginBottom: 12 }}>
          {[
            ['overview', '算力总览与充值'],
            ['recharges', `充值与获赠 (${ledger?.creditTransactions?.length || 0})`],
            ['usage', `模型消费明细 (${ledger?.usageRecords?.length || 0})`],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={subTab === id}
              className={`mode-pill ${subTab === id ? 'active' : ''}`}
              onClick={() => { setSubTab(id); setError(''); setNotice('') }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="td-section-stack">
          {error && <div className="td-alert error" role="alert">{error}</div>}
          {notice && <div className="td-alert ok" role="status">{notice}</div>}

          {subTab === 'overview' && (
            <>
              <div className="td-kpi-row cols-2">
                <div className="td-kpi-box">
                  <span>当前会员版本</span>
                  {ledger?.subscription?.endsAt && <small>云端创作至 {new Date(ledger.subscription.endsAt).toLocaleDateString()} · {({active:'有效', grace:'宽限期', read_only:'已到期，可导出'})[ledger.subscription.status]}</small>}
                  <strong>{PERSONAL_PLAN_NAMES[wallet.planTier] || 'Starter 体验版'}</strong>
                  <small className="workflow-muted">{isProOrAbove ? '✓ 已解锁多模型盲测 / 4K / 白标审稿' : '基础创作 · 升级 Pro 解锁全系旗舰能力'}</small>
                </div>
                <div className="td-kpi-box is-primary">
                  <span>可用总算力</span>
                  <strong>⚡ {formatCreditsFromMicros(wallet.creditBalanceMicros)}</strong>
                  <small className="workflow-muted">累计已消费 {formatCreditsFromMicros(wallet.totalConsumedMicros)}</small>
                </div>
              </div>

              <div className="td-card">
                <div className="td-card-head">
                  <div>
                    <strong>算力三桶余额明细</strong>
                    <p>按「体验赠送 → 月度订阅 → 永久充值」顺序自动抵扣</p>
                  </div>
                </div>
                <div className="td-kpi-row cols-3">
                  <div className={`td-kpi-box ${(wallet.promoCreditsMicros || 0) <= 0 ? 'is-zero' : ''}`}>
                    <span>① 体验赠送桶</span>
                    <strong>{formatCreditsFromMicros(wallet.promoCreditsMicros, '点')}</strong>
                  </div>
                  <div className={`td-kpi-box ${(wallet.monthlyCreditsMicros || 0) <= 0 ? 'is-zero' : ''}`}>
                    <span>② 月度套餐桶</span>
                    <strong>{formatCreditsFromMicros(wallet.monthlyCreditsMicros, '点')}</strong>
                  </div>
                  <div className={`td-kpi-box ${(wallet.topupCreditsMicros || 0) <= 0 ? 'is-zero' : ''}`}>
                    <span>③ 永久充值桶</span>
                    <strong>{formatCreditsFromMicros(wallet.topupCreditsMicros, '点')}</strong>
                  </div>
                </div>
              </div>

              <form className="td-card" onSubmit={handleRedeem}>
                <strong>兑换 Pro 专业版会员 / 算力充值卡</strong>
                <p className="workflow-muted" style={{ margin: '4px 0 8px' }}>
                  输入激活码即刻升级档位或补充永久算力点，所有已登录设备秒级同步。
                </p>
                <div className="otp-input-row">
                  <input
                    value={redeemCode}
                    onChange={(e) => setRedeemCode(e.target.value)}
                    placeholder="输入卡密，如 PRO-XXXX-XXXX-XXXX"
                    autoComplete="off"
                  />
                  <button type="submit" className="primary-btn" disabled={busy || redeemCode.trim().length < 6}>
                    {busy ? '兑换中…' : '立即兑换'}
                  </button>
                </div>
              </form>

              {workspace?.allowPersonalByok !== false && (
                <div className="td-card">
                  <div className="td-card-head">
                    <div>
                      <strong>自备模型密钥（BYOK · 可选）</strong>
                      <p>{byok?.configured ? `已绑定：${byok.model} (${byok.maskedApiKey})` : '未绑定，默认直接调用平台高速模型池'}</p>
                    </div>
                    <div className="workflow-toolbar">
                      {byok?.configured && (
                        <button type="button" className="danger" disabled={busy} onClick={handleClearPersonalKey}>解绑</button>
                      )}
                      <button type="button" onClick={() => setShowByokForm((v) => !v)}>
                        {showByokForm ? '收起' : (byok?.configured ? '更换密钥' : '绑定个人 Key')}
                      </button>
                    </div>
                  </div>

                  {showByokForm && (
                    <form className="td-section-stack" onSubmit={handleSavePersonalKey}>
                      <label className="td-field">
                        <span>服务商</span>
                        <select value={byokDraft.provider} onChange={(e) => setByokDraft((d) => ({ ...d, provider: e.target.value }))}>
                          <option value="openai">OpenAI / 兼容接口</option>
                          <option value="azure-openai">Azure OpenAI</option>
                          <option value="bfl-flux">FLUX (BFL)</option>
                        </select>
                      </label>
                      <label className="td-field">
                        <span>HTTPS 接口地址</span>
                        <input value={byokDraft.baseUrl} onChange={(e) => setByokDraft((d) => ({ ...d, baseUrl: e.target.value }))} placeholder="https://api.openai.com/v1" />
                      </label>
                      <label className="td-field">
                        <span>模型名称</span>
                        <input value={byokDraft.model} onChange={(e) => setByokDraft((d) => ({ ...d, model: e.target.value }))} placeholder="gpt-image-2.5-flare" />
                      </label>
                      <label className="td-field">
                        <span>API Key</span>
                        <input type="text" autoComplete="off" className="masked-secret-input" value={byokDraft.apiKey} onChange={(e) => setByokDraft((d) => ({ ...d, apiKey: e.target.value }))} placeholder="粘贴您的 API Key" />
                      </label>
                      <button
                        type="submit"
                        className="secondary-btn"
                        disabled={busy || !byokDraft.baseUrl.trim() || (!byok?.configured && !byokDraft.apiKey.trim())}
                      >
                        加密保存个人 Key
                      </button>
                    </form>
                  )}
                </div>
              )}

              <div className="td-card">
                <div className="td-card-head">
                  <div>
                    <strong>需要多人协作与成员配额管理？</strong>
                    <p>可随时新建独立的企业/团队工作空间，支持成员邀请、角色权限与共享项目库。</p>
                  </div>
                  <button type="button" className="secondary-btn slim" onClick={() => setShowCreateTeam((v) => !v)}>
                    {showCreateTeam ? '收起' : '新建团队空间'}
                  </button>
                </div>
                {showCreateTeam && (
                  <form className="otp-input-row" style={{ marginTop: 8 }} onSubmit={handleCreateTeamWorkspace}>
                    <input value={newTeamName} onChange={(e) => setNewTeamName(e.target.value)} placeholder="输入团队或工作室名称" />
                    <button type="submit" className="secondary-btn" disabled={busy || newTeamName.trim().length < 2}>创建团队</button>
                  </form>
                )}
              </div>
            </>
          )}

          {subTab === 'recharges' && (
            <div className="td-card">
              <strong>充值、兑换与获赠入账记录</strong>
              {(ledger?.creditTransactions || []).length === 0 ? (
                <p className="workflow-muted">暂无入账记录。</p>
              ) : (
                <div className="td-list" style={{ marginTop: 8 }}>
                  {ledger.creditTransactions.map((tx) => (
                    <div key={tx.id} className="td-list-row">
                      <span>
                        <strong>{tx.title}</strong>
                        <small className="workflow-muted td-meta-time" style={{ display: 'block' }}>
                          {tx.createdAt?.slice(0, 16).replace('T', ' ')} · 入账至「{BUCKET_LABELS[tx.bucket] || tx.bucket}」
                        </small>
                      </span>
                      <span className="td-list-row-right">
                        <span className="td-amount-in">+{formatCreditsFromMicros(tx.deltaMicros)}</span>
                        <small className="workflow-muted td-meta-time" style={{ display: 'block' }}>结余 {formatCreditsFromMicros(tx.balanceAfterMicros)}</small>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {subTab === 'usage' && (
            <div className="td-card">
              <strong>每次调用模型与算力消费明细</strong>
              {(ledger?.usageRecords || []).length === 0 ? (
                <p className="workflow-muted">暂无生成消费记录。</p>
              ) : (
                <div className="td-list" style={{ marginTop: 8 }}>
                  {ledger.usageRecords.map((rec) => {
                    const { quantity, amount, charged } = billingDescription(rec)
                    return (
                      <div key={rec.id} className="td-list-row">
                        <span>
                          <strong>{rec.model}</strong> · {rec.workflow === 'generate' ? '文生图' : '精修改图'} ({quantity} · {rec.size})
                          <small className="workflow-muted td-meta-time" style={{ display: 'block' }}>
                            {rec.createdAt?.slice(0, 19).replace('T', ' ')}
                          </small>
                        </span>
                        <span className={charged ? 'td-amount-out' : 'td-amount-zero'}>{amount}</span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </WorkflowModal>
  )
}
