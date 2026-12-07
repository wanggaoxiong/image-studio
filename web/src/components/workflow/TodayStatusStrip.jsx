import React, { useEffect, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import ToolbarMenu from './ToolbarMenu.jsx'
import { apiFetch } from '../../api.js'
import { formatCreditsFromMicros, formatUsdFromMicros, MODEL_BASE_PRICE_MICROS, usdToMicros } from '../../../shared/finops-estimator.mjs'

const MODEL_FRIENDLY_NAMES = {
  'gpt-image-2.6': 'GPT-Image 2.6（新一代旗舰）',
  'gpt-image-2.5-sunburst': 'GPT-Image 2.5 Sunburst（高精质感）',
  'gpt-image-2.5-flare': 'GPT-Image 2.5 Flare（高速高性价比）',
  'gpt-image-2': 'GPT-Image 2（标准版）',
  'gpt-image-1.5': 'GPT-Image 1.5（经典兼容）',
  'mai-image-1': 'Microsoft MAI Image 1',
  'flux-1.1-pro': 'BFL FLUX 1.1 Pro',
  'flux-kontext-pro': 'BFL FLUX Kontext Pro',
}

export function RateCardModal({ onClose, onSaved }) {
  const [ratesDraft, setRatesDraft] = useState({})
  const [defaultRates, setDefaultRates] = useState(MODEL_BASE_PRICE_MICROS)
  const [canEdit, setCanEdit] = useState(true)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  useEffect(() => {
    apiFetch('/api/finops/rates')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return
        setDefaultRates(data.defaultRates || MODEL_BASE_PRICE_MICROS)
        setCanEdit(data.canEdit !== false)
        const formatted = {}
        for (const [k, v] of Object.entries(data.effectiveRates || MODEL_BASE_PRICE_MICROS)) {
          formatted[k] = ((Number(v) || 0) / 1_000_000).toFixed(3)
        }
        setRatesDraft(formatted)
      })
      .catch(() => {})
  }, [])

  async function handleSave() {
    setBusy(true)
    setStatus('')
    try {
      const overrides = {}
      for (const [k, valStr] of Object.entries(ratesDraft)) {
        const micros = usdToMicros(valStr)
        if (micros !== defaultRates[k]) {
          overrides[k] = micros
        }
      }
      const res = await apiFetch('/api/finops/rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rateOverrides: overrides }),
      })
      if (!res.ok) throw new Error('保存单价失败')
      const data = await res.json()
      setStatus('✓ 模型基准单价已保存，后续估价与无 Token 接口结算将按新单价精算')
      onSaved?.(data.effectiveRates)
    } catch (err) {
      setStatus(err.message || '保存未成功')
    } finally {
      setBusy(false)
    }
  }

  function handleResetDefaults() {
    const reset = {}
    for (const [k, v] of Object.entries(defaultRates)) {
      reset[k] = ((Number(v) || 0) / 1_000_000).toFixed(3)
    }
    setRatesDraft(reset)
  }

  return (
    <WorkflowModal label="模型单价校准设置" onClose={onClose}>
      <section className="workflow-dialog rate-card-dialog">
        <header className="td-modal-header">
          <div>
            <h2>模型基准单价设置（Rate Card）</h2>
            <p>当上游接口返回真实 Token 账单时优先按官方实测入账；未返回时按下方 1024×1024 标准质量单张基准价乘分辨率/质量系数精算。您可按实际企业折扣价随时校准。</p>
          </div>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        <div className="rate-card-grid">
          {Object.keys(ratesDraft).map((modelId) => (
            <label key={modelId} className="td-field rate-card-item">
              <span>{MODEL_FRIENDLY_NAMES[modelId] || modelId}</span>
              <div className="rate-input-wrap">
                <em>$</em>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  disabled={!canEdit || busy}
                  value={ratesDraft[modelId] ?? '0.035'}
                  onChange={(e) => setRatesDraft((curr) => ({ ...curr, [modelId]: e.target.value }))}
                />
                <small>/ 张</small>
              </div>
            </label>
          ))}
        </div>

        {status && <div className="td-alert ok" role="status" style={{ marginTop: 12 }}>{status}</div>}

        <footer className="td-modal-footer">
          <button type="button" className="secondary-btn" disabled={!canEdit || busy} onClick={handleResetDefaults}>
            恢复目录参考价
          </button>
          <button type="button" className="primary-btn" disabled={!canEdit || busy} onClick={handleSave}>
            {busy ? '保存中…' : '保存单价设置'}
          </button>
        </footer>
      </section>
    </WorkflowModal>
  )
}

// Quiet Top-Bar Micro-Pill:
// - In SaaS mode: shows intuitive `⚡ X 算力点` + gentle amber low-balance renewal prompt (<15%), opening the customer's Billing/Account drawer!
// - In Desktop/Local mode: invisible when 0 spend today, showing clean daily image count & spend once active.
export function TodayStatusBadge({ summary, canEditRateCard = true, onOpenRateCard, onOpenBilling }) {
  const hasSaaSWallet = summary?.workspaceBalanceMicros !== undefined
  const balanceMicros = Number(summary?.workspaceBalanceMicros || 0)
  const lowBalance = Boolean(hasSaaSWallet && summary?.lowBalanceAlert)
  const todayMicros = Number(summary?.todayMicros || 0)
  const imageCount = Number(summary?.imageCount || 0)
  const dailyBudget = Number(summary?.dailyBudgetMicros || 0)
  const budgetRatio = dailyBudget > 0 ? todayMicros / dailyBudget : 0
  const nearBudget = budgetRatio >= 0.8 || lowBalance

  if (!hasSaaSWallet && todayMicros <= 0 && imageCount <= 0 && !nearBudget) {
    return null
  }

  const pillLabel = hasSaaSWallet
    ? (lowBalance
        ? `⚡ 余 ${formatCreditsFromMicros(balanceMicros)} · 续充`
        : `⚡ ${formatCreditsFromMicros(balanceMicros)}`)
    : `今日 ${imageCount} 张 · ${formatUsdFromMicros(todayMicros)}`

  return (
    <ToolbarMenu
      ariaLabel={hasSaaSWallet ? '算力余额与消费明细' : '今日用量与单价设置'}
      align="right"
      className={`today-topbar-pill ${nearBudget ? 'near-limit' : ''}`}
      popoverClassName="today-popover-panel"
      label={pillLabel}
    >
      {(close) => (
        <>
          <span className="popover-heading">{hasSaaSWallet ? '算力账户与今日消耗' : '用量与成本核算'}</span>
          {hasSaaSWallet ? (
            <div className="connection-history-note" style={{ margin: '2px 6px 6px' }}>
              <strong>可用余额：⚡ {formatCreditsFromMicros(balanceMicros)}</strong>
              <small>
                赠送 {formatCreditsFromMicros(summary?.promoCreditsMicros || 0, '点')}
                {' · '}月度 {formatCreditsFromMicros(summary?.monthlyCreditsMicros || 0, '点')}
                {' · '}永久 {formatCreditsFromMicros(summary?.topupCreditsMicros || 0, '点')}
              </small>
              <small>
                今日已出图 {imageCount} 张（消耗 {formatCreditsFromMicros(todayMicros)}）
              </small>
            </div>
          ) : (
            <div className="connection-history-note" style={{ margin: '2px 6px 6px' }}>
              <strong>今日已生成 {imageCount} 张 · {formatUsdFromMicros(todayMicros)}</strong>
              <small>
                完成请求 {summary?.completedCount || 0} 次 · 单笔峰值 {formatUsdFromMicros(summary?.maxSinglePeakMicros || 0)}
              </small>
              <small>
                当月累计 {formatUsdFromMicros(summary?.monthMicros || 0)}
                {dailyBudget > 0 ? ` · 日预算已用 ${Math.round(budgetRatio * 100)}%` : ''}
              </small>
            </div>
          )}
          {(onOpenBilling || canEditRateCard) && <div className="popover-divider" />}
          {onOpenBilling && (
            <button type="button" onClick={() => { close(); onOpenBilling() }}>
              查看充值与消费账单明细…
            </button>
          )}
          {canEditRateCard && onOpenRateCard && (
            <button type="button" onClick={() => { close(); onOpenRateCard() }}>
              查看 / 校准模型单价…
            </button>
          )}
        </>
      )}
    </ToolbarMenu>
  )
}

export default function TodayStatusStrip() {
  return null
}

export function PeakApprovalModal({ estimate, showUsd = false, onConfirm, onCancel }) {
  if (!estimate) return null
  const peakText = showUsd ? estimate.singlePeakFormatted : formatCreditsFromMicros(estimate.singlePeakMicros)
  const totalText = showUsd ? estimate.totalFormatted : formatCreditsFromMicros(estimate.totalMicros)
  return (
    <WorkflowModal label="高消耗任务峰值确认" onClose={onCancel}>
      <section className="workflow-dialog rename-dialog">
        <header className="td-modal-header">
          <div>
            <h2>高消耗任务确认</h2>
            <p>本次单笔峰值达 {peakText}（总预估 {totalText}，共 {estimate.imageCount} 张）。</p>
          </div>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onCancel}>×</button>
        </header>
        <div className="workflow-toolbar" style={{ justifyContent: 'flex-end' }}>
          <button type="button" onClick={onCancel}>返回调整</button>
          <button type="button" className="primary-btn" onClick={onConfirm}>继续提交</button>
        </div>
      </section>
    </WorkflowModal>
  )
}
