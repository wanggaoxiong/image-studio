import React, { useState } from 'react'
import { StudioDialog } from '../components/StudioDialog.jsx'
import { channels, photoFor, deliverySpecs, shots } from '../../shared/commerce.mjs'

export default function ExportDialog({ order, list, currentId, delta, close, submit }) {
  const rows = order.items.map((item) => {
    const tasks = list.filter((t) => t.id === item.id)
    return { item, total: tasks.length, approved: tasks.filter((t) => t.state === 'approved') }
  })
  const all = rows.filter((r) => r.total).map((r) => r.item.id)
  const [ids, select] = useState(all),
    [masters, setMasters] = useState(false)
  const selected = rows.filter((r) => ids.includes(r.item.id))
  const count = selected.reduce((n, r) => n + r.approved.length, 0)
  const missing = selected.reduce((n, r) => n + r.total, 0) - count
  const specs = selected.flatMap(({ item, approved }) =>
    approved.flatMap((t) => deliverySpecs(item, t.k, order.platforms, order.rules)),
  )
  const requirements = [
    ...new Set(
      specs.map(
        (s) =>
          `${channels[s.platform]?.name || '素材库'} · ${s.role} · ${s.edge}px ${s.format.toUpperCase()} · ${s.review}`,
      ),
    ),
  ]
  return (
    <StudioDialog
      title={delta ? '差异补交' : '导出定稿'}
      subtitle={delta ? '只比较所选 SKU，跳过已交付且未变化的文件。' : '可多选商品。只打包已定稿的图片，不调用模型。'}
      close={close}
      footer={
        <>
          <button onClick={close}>取消</button>
          <button className="sd-primary" disabled={!count} onClick={() => submit(ids, masters)}>
            {masters ? '下载内部母图 ZIP' : delta ? '预检并补交' : '预检并导出'}
          </button>
        </>
      }
    >
      {!delta && (
        <div className="sd-chips sd-export-mode">
          <button aria-pressed={!masters} onClick={() => setMasters(false)}>
            渠道交付
          </button>
          <button aria-pressed={masters} onClick={() => setMasters(true)}>
            内部母图
          </button>
        </div>
      )}
      <div className="sd-line">
        <b>选择 SKU</b>
        <div className="sd-chips">
          <button className="sd-link" onClick={() => select(all)}>
            全部 SKU
          </button>
          <button className="sd-link" disabled={!all.includes(currentId)} onClick={() => select([currentId])}>
            仅当前款
          </button>
          <button
            className="sd-link"
            onClick={() => select(rows.filter((r) => r.total && r.approved.length === r.total).map((r) => r.item.id))}
          >
            整套已定稿
          </button>
          <button className="sd-link" onClick={() => select([])}>
            清空
          </button>
        </div>
      </div>
      <div className="sd-skus">
        {rows.map(({ item, total, approved }) => {
          const { id, sku } = item,
            checked = ids.includes(id)
          return (
            <label key={id} data-selected={checked}>
              <input
                type="checkbox"
                disabled={!total}
                checked={checked}
                onChange={() => select(checked ? ids.filter((v) => v !== id) : [...ids, id])}
              />
              <img src={photoFor(item, 'main').src} alt="" />
              <b>{sku || '未填写 SKU'}</b>
              <small>{total ? `${approved.length}/${total} 定稿` : '无适用图位'}</small>
            </label>
          )
        })}
      </div>
      <div className="sd-total" aria-live="polite">
        <strong>
          已选 {selected.length}/{rows.length} 款 · {count} 张定稿
        </strong>
        <span>
          {!count
            ? '请选择有定稿的商品'
            : masters
              ? '原尺寸 · 不作上架文件'
              : `${specs.length} 份待检${missing ? ` · ${missing} 张未定稿列入缺项` : ''}`}
        </span>
      </div>
      {masters ? (
        <p className="sd-note">仅供内部修图。保留定稿母图原尺寸，不做渠道预检，不登记交付，不影响差异补交。</p>
      ) : (
        !!count && (
          <div className="sd-note">
            <strong>请确认渠道用途与规格</strong>
            {requirements.map((r) => (
              <p key={r}>{r}</p>
            ))}
            <p>未通过预检的文件不会打包。若有失败，可确认后只交付通过项。</p>
          </div>
        )
      )}
    </StudioDialog>
  )
}

export function PreflightReport({ failures, count }) {
  return (
    <>
      <p>
        {count
          ? `可导出 ${count} 份。继续将跳过以下 ${failures.length} 份文件，并在清单中注明原因。`
          : '本次没有可交付的文件，不生成 ZIP 或交付记录。'}
      </p>
      <div className="sd-skus">
        {failures.map((f, i) => (
          <div className="sd-note" key={i}>
            <b>
              {f.sku} · {shots[f.kind].name} · {f.platform}
            </b>
            <p className="sd-danger">{f.reason}</p>
          </div>
        ))}
      </div>
      <p>需要修图？在「导出定稿」中选择「内部母图」，即可下载未通过渠道预检的定稿原图。</p>
    </>
  )
}
