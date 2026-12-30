import React, { useState } from 'react'
import { StudioDialog } from '../components/StudioDialog.jsx'
import { channels, photoFor, deliverySpecs, shots } from '../../shared/commerce.mjs'

export default function ExportDialog({ order, list, currentId, selectedIds, delta, close, submit, retention }) {
  const [retain, keep] = useState(!!retention)
  const products = selectedIds ? order.items.filter((item) => selectedIds.has(item.id)) : order.items
  const rows = products.map((item) => {
    const tasks = list.filter((t) => t.id === item.id)
    return { item, total: tasks.length, approved: tasks.filter((t) => t.state === 'approved') }
  })
  const all = rows.filter((r) => r.total).map((r) => r.item.id)
  const [ids, select] = useState(all),
    [masters, setMasters] = useState(false)
  const [strictVisual, setStrictVisual] = useState(false)
  const selected = rows.filter((r) => ids.includes(r.item.id))
  const count = selected.reduce((n, r) => n + r.approved.length, 0)
  const missing = selected.reduce((n, r) => n + r.total, 0) - count
  const specs = selected.flatMap(({ item, approved }) =>
    approved.flatMap((t) => deliverySpecs(item, t.k, order.platforms, order.rules)),
  )
  const main = selected.some((row) => row.approved.some((t) => t.k === 'main'))
  const forced = [...new Set(specs.filter((s) => s.strictVisual).map((s) => channels[s.platform].name))]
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
      subtitle={
        delta
          ? '只比较所选 SKU，跳过已交付且未变化的文件。'
          : selectedIds
            ? `仅限生产矩阵勾选的 ${products.length} 款商品。只打包定稿，不调用模型。`
            : '可多选商品。只打包已定稿的图片，不调用模型。'
      }
      close={close}
      footer={
        <>
          <button onClick={close}>取消</button>
          <button className="sd-primary" disabled={!count} onClick={() => submit(ids, masters, strictVisual, retain)}>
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
          {rows.length > 1 && (
            <>
              <button className="sd-link" onClick={() => select(all)}>
                {selectedIds ? '全选' : '全部 SKU'}
              </button>
              {!selectedIds && (
                <button className="sd-link" disabled={!all.includes(currentId)} onClick={() => select([currentId])}>
                  仅当前款
                </button>
              )}
              <button
                className="sd-link"
                onClick={() =>
                  select(rows.filter((r) => r.total && r.approved.length === r.total).map((r) => r.item.id))
                }
              >
                整套已定稿
              </button>
            </>
          )}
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
      {retention && !masters && (
        <label className="sd-note">
          <input type="checkbox" checked={retain} onChange={(e) => keep(e.target.checked)} /> 留存交付原包 · {retention}
          （单包 64 MB 以内）
        </label>
      )}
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
            <p>仅校验导出文件的格式、尺寸、体积和透明通道。异常文件不打包，不改变人工定稿。</p>
            {main && (
              <>
                {forced.length > 0 && <p>运营规则强制严格校验：{forced.join('、')}。</p>}
                {forced.length < order.platforms.length && (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={strictVisual}
                        onChange={(e) => setStrictVisual(e.target.checked)}
                      />{' '}
                      本次严格校验全部主图
                    </label>
                    <p>
                      白底和主体占比默认仅在交付清单中提醒。严格模式下，外沿 4 px 不全为纯白或主体占比估计低于 85%
                      的文件会被拦截。
                    </p>
                  </>
                )}
              </>
            )}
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
