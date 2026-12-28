import React, { useState } from 'react'
import { shots } from '../../shared/commerce.mjs'

export function ReviewQueue({ items, list, focus, selected, busy, labels }) {
  const [filter, filterBy] = useState('all')
  const rows = list.filter(
    (t) =>
      filter === 'all' ||
      t.state === filter ||
      (filter === 'issue' && (t.issue || ['uncertain', 'failed'].includes(t.state))),
  )
  return (
    <>
      <div className="cm-row">
        <h3>审核队列</h3>
        <small>
          {rows.length} / {list.length}
        </small>
      </div>
      <select aria-label="筛选图位" value={filter} onChange={(e) => filterBy(e.target.value)}>
        <option value="all">全部图位</option>
        <option value="review">待审核</option>
        <option value="rejected">需返工</option>
        <option value="issue">异常与待补充</option>
        <option value="approved">已定稿</option>
      </select>
      <div className="cm-list cm-queue">
        {rows.map((t) => {
          const item = items.find((r) => r.id === t.id)
          return (
            <button
              key={t.id + ':' + t.k}
              disabled={busy}
              aria-pressed={selected === t}
              onClick={() => focus(t.id, t.k)}
            >
              <img loading="lazy" alt="" src={item.results[t.k]?.src || item.photos[0].src} />
              <span>
                <small>{item.sku}</small>
                <b>{shots[t.k].name}</b>
                <small data-state={t.state}>{t.issue || labels[t.state]}</small>
              </span>
            </button>
          )
        })}
      </div>
      {!rows.length && <p>没有匹配的图位。</p>}
    </>
  )
}
export function ReturnEditor({ submit, disabled }) {
  const [opened, setOpen] = useState(false),
    [reason, select] = useState(''),
    [note, write] = useState('')
  if (!opened)
    return (
      <button disabled={disabled} onClick={() => setOpen(true)}>
        退回返工
      </button>
    )
  return (
    <div className="cm-return">
      <label>
        退回原因
        <select value={reason} onChange={(e) => select(e.target.value)}>
          <option value="">请选择原因</option>
          {['文字或商标不一致', '颜色或材质偏差', '结构与比例变化', '光影或构图问题', '缺实拍素材', '其他'].map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </label>
      <label>
        修改说明
        <textarea
          maxLength={200}
          rows={3}
          placeholder="例如：补拍中底字样，保留跑道背景"
          value={note}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <p>仅退回当前版本，不调用模型。</p>
      <div className="cm-actions">
        <button
          disabled={disabled || !reason || (reason === '其他' && !note.trim())}
          onClick={() => submit([reason, note.trim()].filter(Boolean).join(' · '))}
        >
          确认退回这一张
        </button>
        <button disabled={disabled} onClick={() => setOpen(false)}>
          取消
        </button>
      </div>
    </div>
  )
}
