import React from 'react'
import { productionReport } from '../../shared/production-report.mjs'
import { formatCreditsFromMicros } from '../../shared/finops-estimator.mjs'
export default function Analytics({ rows, jobs, deliveries }) {
  const stats = productionReport({ rows, jobs, deliveries })
  return (
    <>
      {stats.industries.length > 0 && (
        <>
          <h2>行业作业进度</h2>
          <div className="al-row">
            {stats.industries.map((g) => (
              <article className="al-box" key={g.name}>
                <h3>
                  {g.name} · {g.count} 单 / {g.versions} 版
                </h3>
                <p>
                  待审核 {g.review} · 需返工 {g.rework} · 待发送 {g.approved} · 待客户确认 {g.sent} · 已验收{' '}
                  {g.accepted}
                </p>
              </article>
            ))}
          </div>
          <small>每单按最新版状态统计；发送和验收由人工登记。</small>
        </>
      )}
      <h2>电商生产分析</h2>
      <div className="al-row">
        {[
          ['当前定稿', stats.finalized],
          ['待审核', stats.waiting],
          ['已验收交付', stats.accepted],
          ['可核对实扣', stats.known ? formatCreditsFromMicros(stats.chargedMicros, '点') : '未记录'],
        ].map(([name, n]) => (
          <div className="al-box" key={name}>
            <small>{name}</small>
            <h2>{n}</h2>
          </div>
        ))}
      </div>
      <p>
        仅统计项目中仍有成图记录的版本。按尝试编号去重实扣；无回执、外部服务费用不计入。历史审核与当前生产状态分别统计，不替代账单。
      </p>
      {stats.groups.map((group) => (
        <div key={JSON.stringify([group.kind, group.model])} className="al-box">
          <h3>
            {group.kind} · {group.model}
          </h3>
          <p>
            {group.versions} 版 · 有定稿记录 {group.approved} 次 · 有退回记录 {group.rejected} 次 · 实扣{' '}
            {group.known ? formatCreditsFromMicros(group.charges, '点') : '未记录'}
          </p>
        </div>
      ))}
    </>
  )
}
