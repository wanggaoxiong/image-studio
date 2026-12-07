import React, { useEffect, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { apiFetch } from '../../api.js'
import { formatUsdFromMicros } from '../../../shared/finops-estimator.mjs'

const PERSONAL_PLAN_NAMES = {
  seed: '创世体验版',
  pro: 'Pro 个人专业版',
  team: 'Team 团队版',
  enterprise: 'Enterprise 旗舰版',
}

/**
 * Clean, jargon-free Personal Subscriber Drawer (`prod-council` Phase 4C):
 * Hides enterprise concepts (RBAC, SSO, Tenant DEK) from solo creators,
 * focusing purely on Plan/Credits, 1-Click Activation Code Redemption, and optional Personal API Key.
 */
export default function PersonalAccountModal({
  workspace,
  user,
  onUpdated,
  onClose,
}) {
  const [redeemCode, setRedeemCode] = useState('')
  const [byok, setByok] = useState(null)
  const [byokDraft, setByokDraft] = useState({
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-image-2.5-flare',
    apiKey: '',
  })
  const [showByokForm, setShowByokForm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    apiFetch('/api/user/byok')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.userByok) {
          setByok(d.userByok)
          setByokDraft((prev) => ({
            ...prev,
            provider: d.userByok.provider || 'openai',
            baseUrl: d.userByok.baseUrl || '',
            model: d.userByok.model || 'gpt-image-2.5-flare',
          }))
        }
      })
      .catch(() => {})
  }, [])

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
      setNotice(`✓ 兑换成功！当前套餐：${PERSONAL_PLAN_NAMES[data.planTier] || data.planTier}，算力余额：${formatUsdFromMicros(data.creditBalanceMicros)}`)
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
      setNotice('✓ 已绑定您的个人 API Key（加密保存，生图不扣平台算力余额）')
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

  return (
    <WorkflowModal label="个人套餐与算力中心" onClose={onClose}>
      <section className="workflow-dialog personal-account-dialog" style={{ width: 'min(520px, 100%)', padding: 20 }}>
        <header className="td-modal-header">
          <div>
            <h2>我的会员与算力包</h2>
            <p>{user?.displayName || user?.username || '创作者'} · {user?.email || user?.phone || '个人创作账户'}</p>
          </div>
          <button type="button" className="td-close-btn" onClick={onClose}>关闭</button>
        </header>

        <div className="td-section-stack">
          {error && <div className="td-alert error" role="alert">{error}</div>}
          {notice && <div className="td-alert ok" role="status">{notice}</div>}

          <div className="td-kpi-row" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="td-kpi-box">
              <span>当前订阅档位</span>
              <strong>{PERSONAL_PLAN_NAMES[workspace?.planTier] || '个人版'}</strong>
            </div>
            <div className="td-kpi-box">
              <span>可用平台算力余额</span>
              <strong>{formatUsdFromMicros(workspace?.creditBalanceMicros || 0)}</strong>
            </div>
          </div>

          <form className="td-card" onSubmit={handleRedeem}>
            <strong>兑换会员激活码 / 算力充值卡</strong>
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
                  <p>{byok?.configured ? `已绑定：${byok.model} (${byok.maskedApiKey})` : '未绑定，默认直接调用平台模型池'}</p>
                </div>
                <div className="workflow-toolbar">
                  {byok?.configured && (
                    <button type="button" className="danger" disabled={busy} onClick={handleClearPersonalKey}>解绑</button>
                  )}
                  <button type="button" onClick={() => setShowByokForm((v) => !v)}>
                    {showByokForm ? '收起' : (byok?.configured ? '更换密钥' : '配置个人 Key')}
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
        </div>
      </section>
    </WorkflowModal>
  )
}
