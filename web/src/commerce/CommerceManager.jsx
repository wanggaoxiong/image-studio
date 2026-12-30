import React, { useMemo, useState } from 'react'
import { StudioDialog } from '../components/StudioDialog.jsx'
import { orderId, orderName } from '../../shared/commerce-orders.mjs'
import { inFlight } from '../../shared/commerce-direction.mjs'
import { isProduct, retention, protectedEntries } from '../../shared/commerce-recycle.mjs'
import { shots } from '../../shared/commerce.mjs'

const tabs = { item: '本单商品', order: '任务单', archive: '已归档商品', bin: '回收站' }
const pageSize = 10
function rowsFor(c, tab) {
  if (tab === 'item')
    return c.items.map((p) => ({
      id: p.id,
      title: p.sku || '未命名商品',
      image: p.photos[0].src,
      note: [p.name, p.color, `${p.photos.length} 张原图`, `${Object.keys(p.results).length} 个图位记录`]
        .filter(Boolean)
        .join(' · '),
      lock: c.archived ? '任务单已归档' : inFlight(p) ? '有在途任务' : '',
    }))
  if (tab === 'order')
    return [c, ...(c.orders || [])].map((o) => ({
      id: orderId(o),
      title: orderName(o),
      image: o.items[0]?.photos[0].src,
      note: `${o === c ? '当前 · ' : ''}${o.archived ? '归档 · ' : ''}${o.items.length} 款 · ${o.deliveries?.length || 0} 次交付`,
      lock: o.items.some(inFlight) ? '有在途任务' : '',
    }))
  const held = protectedEntries(c)
  return (c.recycle || [])
    .filter((e) => (e.type === 'archive') === (tab === 'archive'))
    .map((e) => {
      const product = isProduct(e),
        job = e.type === 'order'
      const label = e.type === 'slot' ? '图位' : e.data?.state === 'failed' ? '失败记录' : '成图'
      const title = job
        ? `任务单 · ${e.order}`
        : product
          ? `商品 · ${e.data.sku}`
          : `${label} · ${e.sku} / ${shots[e.k].name}`
      const image = job ? e.data.items[0]?.photos[0].src : product ? e.data.photos[0].src : e.data?.src
      const expiry = new Date(e.at + retention)
      const keep = held.has(e.id)
      const status =
        tab === 'archive'
          ? '长期保留'
          : keep
            ? '交付母图保护 · 仅可恢复'
            : expiry <= new Date()
              ? '已到期'
              : `${expiry.toLocaleDateString()} 到期`
      return {
        id: e.id,
        title,
        image,
        keep,
        note: `${job ? `${e.data.items.length} 款` : e.order} · ${new Date(e.at).toLocaleString()} · ${status}`,
      }
    })
}

export default function CommerceManager({ c, busy, close, manage, error, notice, clear }) {
  const [tab, setTab] = useState('item')
  const [query, search] = useState('')
  const [checked, select] = useState([])
  const [page, go] = useState(0)
  const rows = useMemo(() => rowsFor(c, tab), [c, tab])
  const filtered = rows.filter((r) => `${r.title} ${r.note}`.toLowerCase().includes(query.trim().toLowerCase()))
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)),
    index = Math.min(page, pages - 1)
  const visible = filtered.slice(index * pageSize, (index + 1) * pageSize)
  const ids = visible.filter((r) => !r.lock).map((r) => r.id)
  const selected = visible.filter((r) => checked.includes(r.id) && !r.lock)
  const counts = { item: c.items.length, order: (c.orders?.length || 0) + 1, archive: 0, bin: 0 }
  for (const e of c.recycle || []) counts[e.type === 'archive' ? 'archive' : 'bin']++
  function resetPage(n = 0) {
    go(n)
    select([])
    clear()
  }
  const action = (id, text, danger = false) => (
    <button
      type="button"
      className={danger ? 'sd-danger' : ''}
      disabled={busy || !selected.length || (id === 'purge' && selected.some((r) => r.keep))}
      onClick={() =>
        manage(
          id,
          selected.map((r) => r.id),
          selected.map((r) => r.title),
          () => select([]),
        )
      }
    >
      {text}
    </button>
  )
  return (
    <StudioDialog
      title="管理与回收站"
      subtitle={`当前任务单：${orderName(c)}`}
      close={close}
      busy={busy}
      footer={
        <>
          <span className="cm-selected-count">已选 {selected.length} 项</span>
          {tab === 'item' && action('archive', '归档商品')}
          {(tab === 'bin' || tab === 'archive') && action('restore', '恢复所选')}
          {tab === 'bin'
            ? action('purge', '彻底删除', true)
            : tab === 'order'
              ? action('order', '删除任务单', true)
              : action(tab === 'archive' ? 'unarchive-delete' : 'item', '删除所选商品', true)}
        </>
      }
    >
      <div className="cm-manager">
        <nav aria-label="管理范围">
          {Object.entries(tabs).map(([key, label]) => (
            <button
              key={key}
              disabled={busy}
              aria-label={label}
              aria-pressed={tab === key}
              onClick={() => {
                setTab(key)
                search('')
                resetPage()
              }}
            >
              {label} {counts[key]}
            </button>
          ))}
        </nav>
        {tab === 'bin' && (
          <small>
            保留 30 天，到期后在下次管理操作时清理。未留存 ZIP 的交付母图和仍有下级记录的商品、任务单不会自动删除。
          </small>
        )}
        {tab === 'archive' && <small>归档不参与生产，也不会自动清理。恢复时需原任务单可编辑且 SKU 不重名。</small>}
        <input
          type="search"
          aria-label="搜索管理列表"
          placeholder={tab === 'item' ? '搜索 SKU、品名、颜色' : '搜索任务单或记录'}
          value={query}
          disabled={busy}
          onChange={(e) => {
            search(e.target.value)
            resetPage()
          }}
        />
        <div className="cm-manager-page">
          <label>
            <input
              type="checkbox"
              checked={!!ids.length && selected.length === ids.length}
              disabled={!ids.length || busy}
              onChange={(e) => select(e.target.checked ? ids : [])}
            />
            全选本页
          </label>
          <small>
            共 {filtered.length} 项 · {index + 1} / {pages} 页
          </small>
          <button disabled={busy || !index} onClick={() => resetPage(index - 1)}>
            上一页
          </button>
          <button disabled={busy || index + 1 >= pages} onClick={() => resetPage(index + 1)}>
            下一页
          </button>
        </div>
        <div className="cm-manager-rows">
          {visible.map(({ id, title, image, note, lock }) => (
            <label key={id} data-selected={checked.includes(id)}>
              <input
                type="checkbox"
                aria-label={title}
                disabled={busy || !!lock}
                checked={checked.includes(id)}
                onChange={(e) => {
                  clear()
                  select(e.target.checked ? [...checked, id] : checked.filter((v) => v !== id))
                }}
              />
              {image ? (
                <img src={image} alt="" loading="lazy" />
              ) : (
                <span className="cm-manager-placeholder" aria-hidden="true">
                  —
                </span>
              )}
              <span>
                <b>{title}</b>
                <small>
                  {note}
                  {lock ? ` · ${lock}` : ''}
                </small>
              </span>
            </label>
          ))}
          {!visible.length && <p>{query ? '没有匹配的记录' : '暂无记录'}</p>}
        </div>
        {error ? (
          <p className="sd-danger" role="alert">
            {error}
          </p>
        ) : (
          notice && <p role="status">{notice}</p>
        )}
      </div>
    </StudioDialog>
  )
}
