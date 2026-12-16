import React, { useEffect, useState } from 'react'
import { serviceRequest } from './ServiceCenter.jsx'

export default function SubscriptionPanel({ customers }) {
  const [workspaceId, select] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  function describe(data) {
    return data.endsAt ? `${data.duplicate ? '已处理，未重复续期。' : ''}到期：${new Date(data.endsAt).toLocaleString()}，宽限至 ${new Date(data.graceUntil).toLocaleString()}` : '未启用限期管理'
  }
  useEffect(() => {
    let live = true
    setMessage('')
    if (workspaceId) serviceRequest(`/api/admin/subscription?workspaceId=${encodeURIComponent(workspaceId)}`)
      .then(data => { if (live) setMessage(describe(data)) }).catch(e => { if (live) setMessage(e.message) })
    return () => { live = false }
  }, [workspaceId])
  async function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const days = Number(fields.get('days'))
    const name = customers.find(c => c.id === workspaceId)?.name
    if (!window.confirm(`对「${name}」启用限期管理并续期 ${days} 天？宽限期后云端创作转为只读。`)) return
    setBusy(true)
    try { setMessage(describe(await serviceRequest('/api/admin/subscription', { workspaceId, days, orderId: fields.get('orderId').trim() }))) }
    catch (e) { setMessage(e.message) } finally { setBusy(false) }
  }
  return <form className="td-card" onSubmit={submit}>
    <strong>云端创作订阅 · 与算力充值分开</strong>
    <p>自愿启用，续期从原有效期或当前时间起算。宽限 7 天后仍可导出。请使用唯一订单号，重试沿用原号。</p>
    <div className="td-form-grid-3">
      <label className="td-field">客户空间<select required disabled={busy} value={workspaceId} onChange={e => select(e.target.value)}>
        <option value="">请选择</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
      <label className="td-field">订单编号<input required name="orderId" minLength={6} maxLength={100}/></label>
      <label className="td-field">续期天数<input required name="days" type="number" min={1} max={3660} defaultValue={30}/></label>
    </div><p role="status">{message}</p><button className="secondary-btn" disabled={busy || !workspaceId}>确认开通 / 续期</button>
  </form>
}
