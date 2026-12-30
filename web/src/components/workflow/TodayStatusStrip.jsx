import React, { useEffect, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import ToolbarMenu from './ToolbarMenu.jsx'
import { apiFetch } from '../../api.js'
import { creditsToMicros, formatCreditsFromMicros, formatUsdFromMicros, microsToCredits, MODEL_BASE_PRICE_MICROS, usdToMicros } from '../../../shared/finops-estimator.mjs'

const MODEL_FRIENDLY_NAMES = {
  'gpt-image-2.6-flare': 'GPT Image 2.6 Flare',
  'gpt-image-2.6-sunburst': 'GPT Image 2.6 Sunburst',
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
  const [creditRatesDraft, setCreditRatesDraft] = useState({})
  const [defaultRates, setDefaultRates] = useState(MODEL_BASE_PRICE_MICROS)
  const [retailRates, setRetailRates] = useState({})
  const [retailMultiplier, setRetailMultiplier] = useState(1.25)
  const [canViewUsd, setCanViewUsd] = useState(false)
  const [canEdit, setCanEdit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  useEffect(() => {
    apiFetch('/api/finops/rates')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return
        setDefaultRates(data.defaultRates || MODEL_BASE_PRICE_MICROS)
        setRetailRates(data.retailRates || data.effectiveRates || MODEL_BASE_PRICE_MICROS)
        setRetailMultiplier(Number(data.retailMultiplier || 1.25))
        setCanViewUsd(Boolean(data.canViewUsd))
        setCanEdit(Boolean(data.canEdit))
        const formatted = {}
        const creditFormatted = {}
        const eff = data.effectiveRates || MODEL_BASE_PRICE_MICROS
        const explicitCredits = data.creditRateOverrides || {}
        const retMap = data.retailRates || eff
        for (const [k, v] of Object.entries(eff)) {
          formatted[k] = String((Number(v) || 0) / 1_000_000)
          creditFormatted[k] = data.canViewUsd
            ? (explicitCredits[k] !== undefined ? String(microsToCredits(explicitCredits[k])) : '')
            : String(microsToCredits(retMap[k]))
        }
        setRatesDraft(formatted)
        setCreditRatesDraft(creditFormatted)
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
      const creditOverrides = {}
      for (const [k, valStr] of Object.entries(creditRatesDraft)) {
        const trimmed = String(valStr ?? '').trim()
        if (trimmed !== '') {
          creditOverrides[k] = creditsToMicros(trimmed)
        }
      }
      const res = await apiFetch('/api/finops/rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(canViewUsd ? { rateOverrides: overrides } : {}),
          creditRateOverrides: creditOverrides,
        }),
      })
      if (!res.ok) throw new Error('保存单价失败')
      const data = await res.json()
      setStatus('✓ 模型算力定价与批发成本基准已保存生效')
      onSaved?.(data.retailRates || data.effectiveRates, data)
    } catch (err) {
      setStatus(err.message || '保存未成功')
    } finally {
      setBusy(false)
    }
  }

  function handleResetDefaults() {
    const reset = {}
    const resetCredits = {}
    for (const [k, v] of Object.entries(defaultRates)) {
      reset[k] = String((Number(v) || 0) / 1_000_000)
      resetCredits[k] = ''
    }
    setRatesDraft(reset)
    setCreditRatesDraft(resetCredits)
  }

  return (
    <WorkflowModal label="模型单价校准设置" onClose={onClose}>
      <section className="workflow-dialog rate-card-dialog">
        <header className="td-modal-header">
          <div>
            <h2>{canViewUsd ? '模型单张算力定价与成本表' : '模型单张算力价格表'}</h2>
            <p>
              {canViewUsd
                ? '可独立设置各模型向客户收取的「算力点/张」（留空则按倍率自动折算），平台毛利仍按真实上游美元成本精算。'
                : '以下为 1024×1024 标准质量单张算力点消耗，高清/大图按阶梯比例折算。'}
            </p>
          </div>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        <div className="rate-card-grid">
          {Object.keys(ratesDraft).map((modelId) => {
            const wholesaleMicros = usdToMicros(ratesDraft[modelId] ?? '0.035')
            const autoCredits = microsToCredits(wholesaleMicros * retailMultiplier)
            return (
              <div key={modelId} className="td-field rate-card-item">
                <span>{MODEL_FRIENDLY_NAMES[modelId] || modelId}</span>
                <div className="rate-dual-row">
                  {canViewUsd && (
                    <div className="rate-input-wrap rate-fluid-wrap">
                      <em>$</em>
                      <input
                        type="number"
                        step="0.000001"
                        min="0"
                        aria-label={`${modelId} 批发美元单价`}
                        disabled={!canEdit || busy}
                        value={ratesDraft[modelId] ?? '0.035'}
                        onChange={(e) => setRatesDraft((curr) => ({ ...curr, [modelId]: e.target.value }))}
                      />
                      <small>成本</small>
                    </div>
                  )}
                  <div className="rate-input-wrap rate-fluid-wrap">
                    <em>⚡</em>
                    <input
                      type="number"
                      step="0.0001"
                      min="0"
                      aria-label={`${modelId} 客户算力点单价`}
                      disabled={!canEdit || busy}
                      placeholder={canViewUsd ? `自动 ${autoCredits}` : ''}
                      value={canViewUsd
                        ? (creditRatesDraft[modelId] ?? '')
                        : (creditRatesDraft[modelId] ?? String(microsToCredits(retailRates[modelId])))}
                      onChange={(e) => setCreditRatesDraft((curr) => ({ ...curr, [modelId]: e.target.value }))}
                    />
                    <small>点/张</small>
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {status && <div className="td-alert ok" role="status" style={{ marginTop: 12 }}>{status}</div>}

        {canEdit && (
          <footer className="td-modal-footer">
            <button type="button" className="secondary-btn" disabled={busy} onClick={handleResetDefaults}>
              恢复默认折算
            </button>
            <button type="button" className="primary-btn" disabled={busy} onClick={handleSave}>
              {busy ? '保存中…' : '保存定价设置'}
            </button>
          </footer>
        )}
      </section>
    </WorkflowModal>
  )
}

// Share one usage breakdown between the generation dock and the account menu.
// - Strictly Credits-only (`算力点`) for all non-Founder roles! Only Platform Founder / Local Desktop (`summary.canViewUsd === true`) sees USD when no SaaS wallet is active.
export function TodayStatusBadge({ summary, closeMenu, canEditRateCard = false, onOpenRateCard, onOpenBilling }) {
  const hasSaaSWallet = summary?.workspaceBalanceMicros !== undefined
  const showUsd = Boolean(summary?.canViewUsd)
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

  const fmtMetric = (micros) => (showUsd ? formatUsdFromMicros(micros) : formatCreditsFromMicros(micros))

  const label = hasSaaSWallet
    ? `${lowBalance ? '余额偏低 · 余' : '可用'} ${formatCreditsFromMicros(balanceMicros, '点')}`
    : `今日 ${imageCount} 张 · ${fmtMetric(todayMicros)}`
  const title = hasSaaSWallet ? '算力余额与消费明细' : '今日用量与单价设置'
  const className = `usage-link${nearBudget ? ' near-limit' : ''}`
  const breakdown = close => (
    <>
      <span className="popover-heading">{hasSaaSWallet ? '算力账户与今日消耗' : '今日算力消耗'}</span>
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
            {summary?.reservedMicros > 0 && ` · 处理中预留 ${formatCreditsFromMicros(summary.reservedMicros)}`}
          </small>
        </div>
      ) : (
        <div className="connection-history-note" style={{ margin: '2px 6px 6px' }}>
          <strong>今日已生成 {imageCount} 张 · {fmtMetric(todayMicros)}</strong>
          <small>
            完成请求 {summary?.completedCount || 0} 次 · 单笔峰值 {fmtMetric(summary?.maxSinglePeakMicros || 0)}
          </small>
          <small>
            当月累计 {fmtMetric(summary?.monthMicros || 0)}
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
          模型算力定价设置…
        </button>
      )}
    </>
  )
  if (closeMenu) return (
    <details className="account-usage">
      <summary className={className}>{label}</summary>
      {breakdown(closeMenu)}
    </details>
  )
  return (
    <ToolbarMenu ariaLabel={title} title={title} align="left" className={className} popoverClassName="today-popover-panel"
      label={<span>{label}</span>}>
      {breakdown}
    </ToolbarMenu>
  )
}

export default function TodayStatusStrip() {
  return null
}

export function PeakApprovalModal({ estimate, showUsd = false, onConfirm, onCancel }) {
  if (!estimate) return null
  const localUsd = showUsd && !estimate.label
  const peakText = localUsd ? estimate.singlePeakFormatted : formatCreditsFromMicros(estimate.singlePeakMicros)
  const totalText = localUsd ? estimate.totalFormatted : formatCreditsFromMicros(estimate.totalMicros)
  return (
    <WorkflowModal label="高消耗任务峰值确认" onClose={onCancel}>
      <section className="workflow-dialog rename-dialog">
        <header className="td-modal-header">
          <div>
            <h2>高消耗任务确认</h2>
            <p>本次单笔峰值达 {peakText}（{estimate.label ? '总上限' : '总预估'} {totalText}，共 {estimate.imageCount} 张）。</p>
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
