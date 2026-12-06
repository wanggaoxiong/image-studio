import React, { useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { formatUsdFromMicros } from '../../../shared/finops-estimator.mjs'

// Auto-hiding Minimalist Today Status Strip:
// Returns null (0px height, zero clutter) when idle with 0 spend, 0 interrupted tasks, and <80% budget!
export default function TodayStatusStrip({ summary, interruptedCount = 0 }) {
  const [expanded, setExpanded] = useState(false)

  const todayMicros = Number(summary?.todayMicros || 0)
  const dailyBudget = Number(summary?.dailyBudgetMicros || 0)
  const budgetRatio = dailyBudget > 0 ? todayMicros / dailyBudget : 0
  const nearBudget = budgetRatio >= 0.8

  if (todayMicros <= 0 && interruptedCount <= 0 && !nearBudget) {
    return null
  }

  return (
    <div className={`today-status-strip ${nearBudget ? 'warn' : ''}`} role="status">
      <div className="today-status-line">
        <span>
          今日已出 <strong>{summary?.imageCount || 0}</strong> 张 · 累计 <strong>{formatUsdFromMicros(todayMicros)}</strong>
          {dailyBudget > 0 ? ` / 日预算 ${formatUsdFromMicros(dailyBudget)} (${Math.round(budgetRatio * 100)}%)` : ''}
          {interruptedCount > 0 ? ` · ${interruptedCount} 项待续` : ''}
        </span>
        <button type="button" onClick={() => setExpanded((v) => !v)}>
          {expanded ? '收起' : '明细'}
        </button>
      </div>
      {expanded && (
        <small className="today-status-detail">
          完成调用 {summary?.completedCount || 0} 次 · 单笔最高峰值（Maximum）{formatUsdFromMicros(summary?.maxSinglePeakMicros || 0)} · 当月累计 {formatUsdFromMicros(summary?.monthMicros || 0)}
        </small>
      )}
    </div>
  )
}

export function PeakApprovalModal({ estimate, onConfirm, onCancel }) {
  if (!estimate) return null
  return (
    <WorkflowModal label="高消耗任务峰值确认" onClose={onCancel}>
      <section className="workflow-dialog rename-dialog">
        <header>
          <div>
            <h2>单笔阶梯峰值确认</h2>
            <p>本次请求单笔最高峰值达 {estimate.singlePeakFormatted}（总预估 {estimate.totalFormatted}，共 {estimate.imageCount} 张），超过预设提醒阈值。</p>
          </div>
        </header>
        <div className="workflow-toolbar">
          <button type="button" onClick={onCancel}>返回调整参数</button>
          <button type="button" className="primary-btn" onClick={onConfirm}>知情并继续提交</button>
        </div>
      </section>
    </WorkflowModal>
  )
}
