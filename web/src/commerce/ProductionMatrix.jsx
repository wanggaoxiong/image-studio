import React from 'react'
import { photoFor, shots } from '../../shared/commerce.mjs'
import { applicable } from '../../shared/commerce-plans.mjs'

const statuses = {
  ready: '待生产',
  review: '待审核',
  rejected: '需返工',
  failed: '有失败',
  blocked: '暂不可生产',
  hosted: '待同步',
  uncertain: '待找回',
  stale: '素材已变更',
  complete: '全部已定稿',
}

export default function ProductionMatrix({
  matrix,
  filter,
  updateFilter,
  list,
  planned,
  hosted,
  blocked,
  columns,
  labels,
  unsupported,
  busy,
  focus,
  lookup,
  children,
}) {
  const { checked, rows, pages, index, total, matchIds } = matrix
  const pageIds = rows.map((row) => row.id)
  const pageCount = pageIds.filter((id) => checked.has(id)).length
  const select = (ids) => updateFilter({ ...filter, selected: [...ids] })
  const toggle = (ids, enabled) => {
    const next = new Set(checked)
    for (const id of ids) enabled ? next.add(id) : next.delete(id)
    select(next)
  }
  const search = (patch) =>
    updateFilter({ query: filter.query, status: filter.status, ...patch, page: 0, selected: [] })
  const sync = new Set(hosted)
  const count = (state) => list.filter((t) => t.state === state && !sync.has(t)).length
  const approved = count('approved')
  const stats = [
    ['ready', '待生产', planned.length],
    ['review', '待审核', count('review')],
    ['rejected', '需返工', count('rejected')],
    ['failed', '失败', count('failed')],
    ['blocked', '待处理', blocked.length],
    ['hosted', '待同步', hosted.length],
    ['uncertain', '待找回', count('uncertain')],
  ]
  return (
    <>
      <div className="cm-matrix-stats" role="group" aria-label="整单图位进度">
        <div>
          <span>
            整单定稿{' '}
            <b>
              {approved} / {list.length}
            </b>
          </span>
          <progress value={approved} max={list.length || 1} aria-label="整单定稿进度" />
        </div>
        {stats.map(
          ([id, label, n]) =>
            (n > 0 || filter.status === id) && (
              <button
                key={id}
                disabled={busy}
                aria-pressed={filter.status === id}
                title={`筛选包含「${statuses[id]}」图位的商品`}
                onClick={() => search({ status: filter.status === id ? '' : id })}
              >
                {label} <b data-state={id}>{n}</b>
              </button>
            ),
        )}
      </div>
      <section className="cm-matrix-grid" aria-label="商品生产进度">
        <div className="cm-matrix-filter">
          <input
            type="search"
            disabled={busy}
            aria-label="查找本单商品"
            placeholder="搜索 SKU、商品名或颜色"
            value={filter.query || ''}
            onChange={(e) => search({ query: e.target.value })}
          />
          <select
            aria-label="按图位状态筛选商品"
            disabled={busy}
            value={filter.status || ''}
            onChange={(e) => search({ status: e.target.value })}
          >
            <option value="">全部状态</option>
            {Object.entries(statuses).map(([key, text]) => (
              <option key={key} value={key}>
                {text}
              </option>
            ))}
          </select>
          {(filter.query || filter.status) && (
            <button disabled={busy} onClick={() => updateFilter({ selected: [] })}>
              清除筛选
            </button>
          )}
          <button disabled={busy} onClick={lookup}>
            跨单查商品
          </button>
          <span role="status">
            {total} / {matrix.cells.size} 款
          </span>
          {!matrix.whole && checked.size < total && (
            <button className="cm-matrix-link" disabled={busy} onClick={() => select(matchIds)}>
              选中全部匹配 ({total})
            </button>
          )}
          {checked.size > 0 && (
            <button className="cm-matrix-link" disabled={busy} onClick={() => select([])}>
              清空已选 ({checked.size})
            </button>
          )}
        </div>
        {total === 0 ? (
          <div className="cm-matrix-none">
            <strong>本单没有匹配的商品</strong>
            <p>请更换关键词、清除筛选，或跨单查找商品。</p>
          </div>
        ) : (
          <div className="cm-table">
            <table aria-label="商品和图位">
              <thead>
                <tr>
                  <th scope="col">
                    <label>
                      <input
                        type="checkbox"
                        disabled={busy}
                        aria-label="全选本页商品"
                        checked={pageCount === rows.length}
                        ref={(el) => {
                          if (el) el.indeterminate = pageCount > 0 && pageCount < rows.length
                        }}
                        onChange={(e) => toggle(pageIds, e.target.checked)}
                      />
                      商品 / SKU
                    </label>
                  </th>
                  {columns.map((key) => (
                    <th key={key} scope="col">
                      {shots[key].name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const cells = matrix.cells.get(row.id)
                  const done = [...cells.values()].filter((t) => t.state === 'approved').length
                  const sku = row.sku || '未填写 SKU'
                  return (
                    <tr key={row.id} data-selected={checked.has(row.id)}>
                      <th scope="row">
                        <label title={[sku, row.name, row.color].filter(Boolean).join(' · ')}>
                          <input
                            type="checkbox"
                            disabled={busy}
                            aria-label={`选择商品 ${sku}`}
                            checked={checked.has(row.id)}
                            onChange={(e) => toggle([row.id], e.target.checked)}
                          />
                          <img loading="lazy" src={photoFor(row, 'main').src} alt="" />
                          <span>
                            <b>{sku}</b>
                            <small>
                              {done}/{cells.size} 定稿
                            </small>
                          </span>
                        </label>
                      </th>
                      {columns.map((key) => {
                        const t = cells.get(key)
                        if (!t)
                          return (
                            <td key={key}>
                              <small>
                                {!applicable(row, key) ? (key === 'wear' ? '家居类无穿搭' : '仅鞋靴适用') : '未选入'}
                              </small>
                            </td>
                          )
                        const result = row.results[key]
                        const problem = !t.issue && blocked.includes(t) && unsupported(t)
                        const text = sync.has(t)
                          ? '待同步'
                          : t.issue ||
                            (problem ? '模型不支持' : t.paused && t.state === 'todo' ? '经济模式暂停' : labels[t.state])
                        const hint = t.issue || (t.state === 'failed' && result?.error) || problem
                        return (
                          <td key={key}>
                            <button
                              disabled={busy}
                              aria-label={`${sku} · ${shots[key].name} · ${text}`}
                              title={hint || `${sku} · ${shots[key].name} · 点击查看`}
                              onClick={() => focus(row.id, key)}
                              data-state={sync.has(t) ? 'hosted' : t.state}
                            >
                              {result?.src && <img loading="lazy" src={result.src} alt="" />}
                              {text}
                            </button>
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 && (
          <div className="cm-matrix-caption">
            <small>
              {matrix.whole
                ? '默认处理整单。勾选商品可限定范围，点击图位查看详情。'
                : '勾选按商品生效，包含该款所有图位。翻页保留勾选，更改筛选时清空。'}
            </small>
            {pages > 1 && (
              <div className="cm-actions">
                <button disabled={busy || !index} onClick={() => updateFilter({ ...filter, page: index - 1 })}>
                  上一页
                </button>
                {index + 1} / {pages}
                <button
                  disabled={busy || index + 1 === pages}
                  onClick={() => updateFilter({ ...filter, page: index + 1 })}
                >
                  下一页
                </button>
              </div>
            )}
          </div>
        )}
      </section>
      {children}
    </>
  )
}
