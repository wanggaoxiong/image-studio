import { useConfirm } from '../components/StudioDialog.jsx'
import React, { useState } from 'react'
import { orderName, orderId, switchOrder, activeOrders, orderCapacityReached } from '../../shared/commerce-orders.mjs'
export default function Orders({ c, busy, readOnly, changeOrder, locked }) {
  const decide = useConfirm()
  const [name, rename] = useState('')
  return (
    <details className="cm-order">
      <summary>
        任务单 · {orderName(c)}
        {c.archived ? '（归档）' : ''}
      </summary>
      <div className="cm-stack">
        <select
          aria-label="切换任务单"
          value={orderId(c)}
          disabled={busy}
          onChange={(e) => changeOrder(switchOrder(c, e.target.value))}
        >
          {[c, ...(c.orders || [])].map((o) => (
            <option key={orderId(o)} value={orderId(o)}>
              {orderName(o)} · {o.items.length} 款{o.archived ? ' · 归档' : ''}
            </option>
          ))}
        </select>
        {!readOnly && (
          <>
            <input
              aria-label="任务单名称"
              maxLength={48}
              placeholder="例如：夏季上新"
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
            <div className="cm-actions">
              <button
                disabled={!name.trim() || busy || c.archived}
                onClick={() => changeOrder({ ...c, orderName: name.trim() })}
              >
                改名
              </button>
              <button
                disabled={!name.trim() || busy || orderCapacityReached(c)}
                onClick={() => {
                  changeOrder(switchOrder(c, null, name))
                  rename('')
                }}
              >
                按方案新建
              </button>
              <button
                disabled={busy || locked || (c.archived && activeOrders(c) >= 10)}
                onClick={async () => {
                  if (
                    await decide({
                      title: '变更任务单状态',
                      message: c.archived ? '恢复编辑这份任务单？' : '归档后只能查看历史记录，不会删除素材。',
                    })
                  )
                    changeOrder({ ...c, archived: !c.archived })
                }}
              >
                {c.archived ? '恢复编辑' : '归档'}
              </button>
            </div>
            <small>
              进行中 {activeOrders(c)}/10 · 含归档 {(c.orders?.length || 0) + 1}/100。新单只沿用方案和渠道。
            </small>
          </>
        )}
      </div>
    </details>
  )
}
