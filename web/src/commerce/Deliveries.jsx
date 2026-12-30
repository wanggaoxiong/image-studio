import { useConfirm } from '../components/StudioDialog.jsx'
import React from 'react'
import { advanceDelivery, deliveryLabels, nextSteps } from '../../shared/commerce-delivery.mjs'
import { shots } from '../../shared/commerce.mjs'
import { saveBlob } from '../imageDelivery.js'
export default function Deliveries({ book, canRun, busy, save, download }) {
  const decide = useConfirm()
  return (
    <div className="cm-records">
      <h2>交付记录</h2>
      <p>
        交付记录按实际文件保存校验值。仅留存原包的记录可再次下载；已生成不等于已发送或平台审核通过。补交排除同一版本、内容和要求均未改变的文件。
      </p>
      {!book.length && <p className="cm-card">尚无交付记录。先核对母图，再导出定稿 ZIP。</p>}
      {book
        .slice()
        .reverse()
        .map((d) => (
          <article key={d.number} className="cm-card">
            <div className="cm-row">
              <h3>
                V{d.number} ·{' '}
                {d.delta ? '差异补交' : d.omitted.length ? '部分交付' : d.skus ? '指定商品交付' : '完整交付'} ·{' '}
                {d.files.length} 份
              </h3>
              <b>{deliveryLabels[d.status]}</b>
            </div>
            {d.skus && <p>指定 SKU：{d.skus.join('、')}</p>}
            {d.files.some((f) => f.visualWarnings?.length) && (
              <p>视觉提醒 · {d.files.filter((f) => f.visualWarnings?.length).length} 份，已按人工定稿交付</p>
            )}
            <p>
              渠道规则 r{d.revision} ·{' '}
              {d.events.map((e) => `${deliveryLabels[e.status]} ${new Date(e.at).toLocaleString()}`).join(' → ')}
            </p>
            <details>
              <summary>查看文件与缺项（{d.omitted.length} 项未交）</summary>
              {d.omitted.map((f, i) => (
                <p key={i}>
                  {f.sku} / {shots[f.kind]?.name || f.kind}
                  {f.platform && ` · ${f.platform}`} · {f.reason}
                </p>
              ))}
              {d.files.map((f) => (
                <p key={f.path}>
                  {f.path} · {f.bytes} B · SHA-256 {f.hash.slice(0, 12)}…
                  {f.visualWarnings?.map((w) => (
                    <span key={w}>
                      <br />
                      视觉提醒：{w}
                    </span>
                  ))}
                </p>
              ))}
            </details>
            <div className="cm-actions">
              {d.archive ? (
                <button disabled={busy} onClick={() => download(d)}>
                  下载留存原包 V{d.number}
                </button>
              ) : (
                <small>仅有清单 · 未留存原包</small>
              )}
              <button
                onClick={() =>
                  saveBlob(
                    new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }),
                    `Commerce-V${d.number}.json`,
                  )
                }
                disabled={busy}
              >
                下载清单
              </button>
              {nextSteps(d.status).map((status) => (
                <button
                  key={status}
                  disabled={!canRun}
                  onClick={async () => {
                    if (
                      await decide({
                        title: '更新交付记录',
                        message: `记录 V${d.number} ${deliveryLabels[status]}？仅登记，不会对外发送文件。`,
                      })
                    )
                      save(book.map((v) => (v === d ? advanceDelivery(d, status) : v)))
                  }}
                >
                  登记{deliveryLabels[status]}
                </button>
              ))}
            </div>
          </article>
        ))}
    </div>
  )
}
