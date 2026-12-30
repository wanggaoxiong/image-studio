import { useConfirm } from '../components/StudioDialog.jsx'
import React, { useState, useRef } from 'react'
import { shots } from '../../shared/commerce.mjs'
import { reviewCandidates, runAudit } from '../../shared/commerce-direction.mjs'
import { orderName } from '../../shared/commerce-orders.mjs'
import { analyze } from './vision.js'

export default function Audit({
  order,
  rows,
  selected,
  scope,
  restricted,
  status,
  configure,
  guard,
  persist,
  disabled,
  tell,
  batch,
  focus,
}) {
  const decide = useConfirm()
  const [all, setAll] = useState(false),
    [running, setRunning] = useState(''),
    [stopping, setStopping] = useState(false)
  const stop = useRef(false)
  const scopeRows = batch && all ? rows : rows.filter((t) => t.id === selected.id)
  const candidates = reviewCandidates(order, scopeRows),
    queue = candidates.slice(0, batch ? 8 : 1)
  const done = scopeRows.filter((t) => t.state === 'review' && t.verdict)
  const flagged = done.filter((t) => t.verdict !== 'clear')
  const position = flagged.indexOf(selected)
  const priority =
    flagged.length > 0 && (position === -1 || flagged.length > 1) ? flagged[(position + 1) % flagged.length] : null
  async function scan() {
    const names = queue
      .map(
        (t) =>
          `${t.sku} · ${shots[t.k].name} · ${order.items.find((p) => p.id === t.id).photos.length} 张原图 + 1 张成图`,
      )
      .join('\n')
    if (
      !queue.length ||
      disabled ||
      !status?.available ||
      !(await decide({
        title: '批量预审',
        submit: '开始预审',
        subtitle: status.reviewModel || status.model,
        message: `${orderName(order)} · ${scope ? (scope === 'legacy' ? '未分批 / 历史' : '批次 ' + scope.slice(0, 6)) : '所有批次'}\n${names}\n向视觉模型逐张发送原图与成图的缩略图、商品资料和拍摄要求，共 ${queue.length} 次，供应商可能另计费。只保存建议，不会自动定稿或重绘。继续？`,
      }))
    )
      return
    guard(async () => {
      stop.current = false
      setStopping(false)
      let saved = 0
      try {
        await runAudit(order, queue, {
          ask: (p, k) => analyze(order, p, k),
          stopped: () => stop.current,
          progress: (i, p, k) => setRunning(`${i + 1}/${queue.length} · ${p.sku} · ${shots[k].name}`),
          save: async (next) => {
            await persist(next)
            saved++
          },
        })
        tell(`${saved < queue.length ? '已停止' : '审图完成'} · 已保存 ${saved} 条建议，未改变定稿状态。`)
      } catch (error) {
        throw Error(`审图暂停 · 已保存 ${saved} 条，后续未派发。${error.message}`)
      } finally {
        setRunning('')
        setStopping(false)
      }
    })
  }
  return (
    <div className="cm-audit">
      <div className="cm-row">
        <b>AI 预审</b>
        <small>仅待审图</small>
      </div>
      {batch && (
        <select
          aria-label="预审范围"
          value={all ? 'all' : 'sku'}
          disabled={disabled}
          onChange={(e) => setAll(e.target.value === 'all')}
        >
          <option value="sku">本款商品</option>
          <option value="all">{restricted ? (scope ? '本批次所选商品' : '所选商品') : scope ? '本批次全部商品' : '本作业全部商品'}</option>
        </select>
      )}
      <small>
        已分析 {done.length} · 重点复核 {flagged.length} · 可分析 {candidates.length}
      </small>
      {running ? (
        <>
          <span role="status">{running}</span>
          <button
            disabled={stopping}
            onClick={() => {
              stop.current = true
              setStopping(true)
            }}
          >
            {stopping ? '等待当前图完成' : '停止后续预审'}
          </button>
        </>
      ) : (
        <button disabled={disabled || !queue.length || !status?.available} onClick={scan}>
          预审{batch ? '待审图' : '下一张'} ({queue.length})
        </button>
      )}
      {configure && (
        <button disabled={disabled} onClick={configure}>
          多模态识别设置
        </button>
      )}
      {priority && (
        <button disabled={disabled} onClick={() => focus(priority.id, priority.k)}>
          查看重点复核 →
        </button>
      )}
      <small>
        {status?.available
          ? `每图单独计费${batch ? ' · 每次最多 8 张' : ''}，不自动定稿`
          : configure
            ? '请先设置多模态识别模型'
            : '请联系平台管理员配置多模态模型'}
      </small>
    </div>
  )
}
