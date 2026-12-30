import React, { useMemo } from 'react'
import { orderProducts } from '../../shared/asset-library.mjs'
import { deliveryLabels } from '../../shared/commerce-delivery.mjs'

const pageSize = 12
const filters = {
  all: '全部任务单',
  active: '进行中',
  archived: '已归档',
  review: '有待审核',
  failed: '有失败',
  rejected: '需返工',
  exported: '已生成交付包',
  sent: '已发送',
  accepted: '已验收',
  returned: '交付退回',
}
function matches(row, filter) {
  if (filter === 'all') return true
  if (filter === 'archived' || filter === 'active') return row.archived === (filter === 'archived')
  if (Object.hasOwn(deliveryLabels, filter)) return row.lastDelivery?.status === filter
  return row.tasks.some((t) => t.state === filter)
}

export default function ProductLookup({ rows, jobs, busy, jump, inspect, state, update }) {
  const { query, filter, page } = state
  const products = useMemo(() => orderProducts({ rows, jobs }), [rows, jobs])
  const term = query.trim().normalize().toLowerCase()
  const found = products.filter(
    (row) =>
      matches(row, filter) &&
      (!term || [row.sku, row.name, row.color, row.order].some((v) => v?.normalize().toLowerCase().includes(term))),
  )
  const pages = Math.max(1, Math.ceil(found.length / pageSize))
  const current = Math.min(page, pages - 1)
  return (
    <section className="al-products">
      <div className="al-row">
        <input
          type="search"
          aria-label="跨单查找商品"
          placeholder="SKU、品名、颜色或任务单名"
          value={query}
          onChange={(e) => update({ ...state, query: e.target.value, page: 0 })}
        />
        <select
          aria-label="筛选商品进度"
          value={filter}
          onChange={(e) => update({ ...state, filter: e.target.value, page: 0 })}
        >
          {Object.entries(filters).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <span role="status">{found.length} 条商品记录</span>
        {pages > 1 && (
          <>
            <button disabled={!current} onClick={() => update({ ...state, page: current - 1 })}>
              上一页
            </button>
            {current + 1} / {pages}
            <button disabled={current + 1 === pages} onClick={() => update({ ...state, page: current + 1 })}>
              下一页
            </button>
          </>
        )}
      </div>
      <small>当前项目含归档单，同名 SKU 分单显示。交付状态取该款最近一次可追溯的交付包，不代表平台已上架。</small>
      {!found.length && <p>没有匹配的商品，请更换关键词或筛选条件。</p>}
      {found.slice(current * pageSize, (current + 1) * pageSize).map((r) => {
        const pending = r.tasks.find((t) => t.state === filter) || r.tasks.find((t) => t.state === 'review')
        return (
          <div key={r.key} className="al-product al-row">
            {r.preview && <img loading="lazy" src={r.preview} alt="" />}
            <div>
              <b>
                {r.sku || '未命名'}　{r.name} {r.color}
              </b>
              <small>
                {r.order} {r.archived ? '· 已归档' : ''} ·{' '}
                {r.tasks.length ? `定稿 ${r.approved}/${r.tasks.length}` : '未选图位'}
              </small>
            </div>
            {r.lastDelivery && (
              <button disabled={busy} onClick={() => jump({ ...r, mode: 'delivery' })}>
                交付 V{r.lastDelivery.number} · {deliveryLabels[r.lastDelivery.status]}
              </button>
            )}
            <button disabled={busy} onClick={() => inspect(r)}>
              原图与版本 ({r.assets.length})
            </button>
            <button
              disabled={busy}
              onClick={() => jump({ ...r, kind: pending?.k, mode: pending ? 'review' : 'gallery' })}
            >
              {r.archived || !pending ? '查看商品' : '查看待办'}
            </button>
          </div>
        )
      })}
    </section>
  )
}
