import React, { useEffect, useState } from 'react'
import { channels, defaultRules } from '../../shared/commerce.mjs'
import { serviceRequest } from '../components/workflow/ServiceCenter.jsx'

export default function CommerceRules() {
  const [stats, setStats] = useState(null)
  const [rules, setRules] = useState(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('')
  function refreshStats() {
    serviceRequest('/api/admin/commerce-overview')
      .then(({ counts }) => setStats(counts))
      .catch(() => setStats(null))
  }
  async function request(input) {
    setBusy(true)
    try {
      const saved = await serviceRequest('/api/admin/commerce-rules', input)
      setRules(saved)
      refreshStats()
      setMessage(input ? `已发布第 ${saved.revision} 版` : '')
    } catch (e) {
      setMessage(e.message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    request()
  }, [])
  function patch(key, changes) {
    setRules({ ...rules, targets: { ...rules.targets, [key]: { ...rules.targets[key], ...changes } } })
  }
  return (
    <form
      className="td-section-stack"
      onSubmit={(e) => {
        e.preventDefault()
        if (confirm('发布到所有 SaaS 空间？规格变化的渠道文件需要重新预检，母图保留。')) request(rules)
      }}
    >
      <section className="td-card">
        <h3>近 7 天 · 全平台电商活动</h3>
        <p>
          {stats
            ? `托管 ${stats.commerce_batch || 0} 批 · 团队定稿 ${stats.commerce_approved || 0} 次 · 退回返工 ${stats.commerce_rejected || 0} 次 · 交付 ${stats.commerce_exported || 0} 版 · 验收 ${stats.commerce_accepted || 0} 版`
            : '暂无活动数据'}
        </p>
        <button type="button" disabled={busy} onClick={refreshStats}>
          刷新活动
        </button>
      </section>
      <div className="td-card">
        <h3>电商交付规则 · 第 {rules?.revision ?? '—'} 版</h3>
        <p>
          系统级内部预设，不代表平台已审核。发布前请核实站点与品类，平台规则参考链接可在电商工作台查看。已有项目保留母图，仅重新派生和预检。
        </p>
        {rules?.publishedAt && <p>最近发布：{new Date(rules.publishedAt).toLocaleString()}</p>}
        <p role="status">{message}</p>
      </div>
      {rules &&
        Object.entries(channels).map(([key, channel]) => {
          const target = rules.targets[key]
          return (
            <section className="td-card" key={key}>
              <h3>{channel.name}</h3>
              <label>
                <input
                  type="checkbox"
                  checked={!!target.strictVisual}
                  onChange={(e) => patch(key, { strictVisual: e.target.checked })}
                />
                强制严格校验主图白底与主体占比（默认仅提醒，启用后不符合项无法交付）
              </label>
              <div className="td-form-grid-3">
                <label className="td-field">
                  方图边长（px）
                  <input
                    aria-label={`${channel.name} 边长`}
                    type="number"
                    min="1024"
                    max="2048"
                    required
                    value={target.edge}
                    onChange={(e) => patch(key, { edge: e.target.value === '' ? '' : Number(e.target.value) })}
                  />
                </label>
                <label className="td-field">
                  文件上限（MB）
                  <input
                    type="number"
                    required
                    min="1"
                    max={channel.limit}
                    value={target.limit}
                    onChange={(e) => patch(key, { limit: e.target.value === '' ? '' : Number(e.target.value) })}
                  />
                </label>
                <label className="td-field">
                  附加审核要求
                  <input maxLength={120} value={target.note} onChange={(e) => patch(key, { note: e.target.value })} />
                </label>
              </div>
              {key === 'shopify' && (
                <label className="td-field">
                  Shopify 实拍图格式（AI 仍为 JPEG）
                  <select value={target.format} onChange={(e) => patch(key, { format: e.target.value })}>
                    <option value="jpeg">JPEG</option>
                    <option value="png">PNG</option>
                    <option value="webp">WebP</option>
                  </select>
                </label>
              )}
            </section>
          )
        })}
      <div className="workflow-toolbar">
        <button type="button" disabled={busy} onClick={() => request()}>
          重新读取
        </button>
        <button
          type="button"
          disabled={busy || !rules}
          onClick={() => setRules({ ...rules, targets: defaultRules().targets })}
        >
          填入内置默认值
        </button>
        <button className="primary-btn" disabled={busy || !rules}>
          发布交付规则
        </button>
      </div>
    </form>
  )
}
