import { StudioDialog } from '../components/StudioDialog.jsx'
import React, { useState, useEffect, useRef } from 'react'
import { orderId, orderName } from '../../shared/commerce-orders.mjs'
import { shots, tasks, verdicts, photoFor } from '../../shared/commerce.mjs'
import { reviewGroups, reviewRows } from '../../shared/commerce-review.mjs'

export function ReviewQueue({ order, switchJob, list, focus, selected, busy, labels, batch, selectBatch }) {
  const [filter, filterBy] = useState('all')
  const groups = reviewGroups(list, batch)
  const rows = selected.id ? reviewRows(list, selected.id, batch, filter) : []
  const batches = new Map()
  for (const t of list) {
    const key = t.batchId || 'legacy'
    const stats = batches.get(key) || { review: 0, total: 0 }
    stats.total++
    if (t.state === 'review') stats.review++
    batches.set(key, stats)
  }
  const active = useRef(null),
    row = useRef(null)
  useEffect(() => {
    if (selected.id && !reviewRows(list, selected.id, batch, filter).includes(selected) && filter !== 'all')
      filterBy('all')
    if (window.innerWidth > 820) {
      active.current?.scrollIntoView({ block: 'nearest' })
      row.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [selected.id, selected.k, batch])
  const changeGroup = (sku, scope, by) => {
    const candidates = reviewRows(list, sku, scope, by)
    const next = candidates.find((t) => t.state === 'review' && !t.issue) || candidates[0]
    if (next) focus(next.id, next.k)
  }
  return (
    <>
      <label>
        审核作业
        <select
          aria-label="审核作业"
          value={orderId(order)}
          disabled={busy}
          onChange={(e) => switchJob(e.target.value)}
        >
          {[order, ...(order.orders || [])].map((o) => {
            const all = o === order ? list : tasks(o)
            return (
              <option key={orderId(o)} value={orderId(o)} disabled={!all.length}>
                {orderName(o)} · {o.archived ? '已归档' : `${all.filter((t) => t.state === 'review').length} 待审`}
              </option>
            )
          })}
        </select>
      </label>
      {batches.size > 1 && (
        <select
          aria-label="生产批次"
          value={batch}
          disabled={busy}
          onChange={(e) => {
            const scope = e.target.value
            selectBatch(scope)
            filterBy('all')
            changeGroup('', scope, 'all')
          }}
        >
          <option value="">所有批次 · {list.length} 张</option>
          {[...batches].map(([id, group]) => {
            return (
              <option key={id} value={id}>
                {id === 'legacy' ? '未分批 / 历史' : `批次 ${id.slice(0, 6)}`} · {group.review}/{group.total} 待审
              </option>
            )
          })}
        </select>
      )}
      <div className="cm-row">
        <h3>按商品审核</h3>
        <small>{groups.length} 款</small>
      </div>
      <div className="cm-groups">
        {groups.map((g) => (
          <button
            key={g.id}
            ref={selected.id === g.id ? active : null}
            disabled={busy}
            aria-pressed={g.id === selected.id}
            onClick={() => {
              filterBy('all')
              changeGroup(g.id, batch, 'all')
            }}
          >
            <img
              alt=""
              loading="lazy"
              src={
                photoFor(
                  order.items.find((o) => o.id === g.id),
                  'main',
                ).src
              }
            />
            <b>{g.sku}</b>
            <small>
              <span>{g.review} 待审</span> ·{' '}
              <span>
                {g.approved}/{g.total} 定稿
              </span>
              {g.flagged > 0 && (
                <b className="cm-verdict" data-verdict="check">
                  {g.flagged} 张重点复核
                </b>
              )}
              {g.issue > 0 && <span> · {g.issue} 异常</span>}
            </small>
          </button>
        ))}
      </div>
      <div className="cm-row">
        <h3>本款图位</h3>
        <small>{rows.length} 张</small>
      </div>
      <select
        aria-label="筛选图位"
        disabled={busy}
        value={filter}
        onChange={(e) => {
          filterBy(e.target.value)
          changeGroup(selected.id, batch, e.target.value)
        }}
      >
        <option value="all">全部图位</option>
        <option value="review">待审核</option>
        <option value="flagged">AI 重点复核</option>
        <option value="rejected">需返工</option>
        <option value="issue">异常与待补充</option>
        <option value="approved">已定稿</option>
      </select>
      <div className="cm-list cm-queue">
        {rows.map((t) => {
          const item = order.items.find((r) => r.id === t.id)
          return (
            <button
              key={t.id + ':' + t.k}
              ref={selected === t ? row : null}
              disabled={busy}
              aria-pressed={selected === t}
              onClick={() => focus(t.id, t.k)}
            >
              <img loading="lazy" alt="" src={item.results[t.k]?.src || photoFor(item, t.k).src} />
              <span>
                <b>{shots[t.k].name}</b>
                <small data-state={t.state}>{t.issue || labels[t.state]}</small>
                {t.verdict && (
                  <small className="cm-verdict" data-verdict={t.verdict}>
                    AI · {verdicts[t.verdict]}
                  </small>
                )}
              </span>
            </button>
          )
        })}
        {!rows.length && <p>本款没有匹配的图位。</p>}
      </div>
    </>
  )
}
export function ReturnEditor({ submit, disabled, busy, subject, error, onOpen }) {
  const [opened, setOpen] = useState(false),
    [reason, select] = useState(''),
    [note, write] = useState('')
  const close = () => setOpen(false)
  return (
    <>
      <button
        type="button"
        className="cm-return-open"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-keyshortcuts="R"
        onClick={() => {
          onOpen()
          setOpen(true)
        }}
      >
        退回返工
      </button>
      {opened && (
        <StudioDialog
          title="退回返工"
          subtitle={subject}
          close={close}
          busy={busy}
          footer={
            <>
              <button disabled={busy} onClick={close}>
                取消
              </button>
              <button
                className="sd-primary"
                disabled={disabled || !reason || (reason === '其他' && !note.trim())}
                onClick={() => submit([reason, note.trim()].filter(Boolean).join(' · '))}
              >
                确认退回这一张
              </button>
            </>
          }
        >
          <div className="sd-form cm-return-form">
            <label>
              退回原因
              <select disabled={disabled} value={reason} onChange={(e) => select(e.target.value)}>
                <option value="">请选择原因</option>
                {['文字或商标不一致', '颜色或材质偏差', '结构与比例变化', '光影或构图问题', '缺实拍素材', '其他'].map(
                  (r) => (
                    <option key={r}>{r}</option>
                  ),
                )}
              </select>
            </label>
            <label>
              修改说明
              <textarea
                disabled={disabled}
                maxLength={200}
                rows={3}
                placeholder="例如：补拍中底字样，保留跑道背景"
                value={note}
                onChange={(e) => write(e.target.value)}
              />
            </label>
            <small>仅退回当前版本，不调用模型。</small>
            {error && (
              <p className="sd-danger" role="alert">
                {error}
              </p>
            )}
          </div>
        </StudioDialog>
      )}
    </>
  )
}
