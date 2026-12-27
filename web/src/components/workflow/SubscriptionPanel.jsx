import React, { useEffect, useState } from 'react'
import { serviceRequest } from './ServiceCenter.jsx'

export default function SubscriptionPanel({ customers }) {
  const [workspaceId, select] = useState('')
  const [message, setMessage] = useState('')
  const [billing, setBilling] = useState(null)
  const [busy, setBusy] = useState(false)
  function describe(data) {
    return data.endsAt ? `${data.duplicate ? '已处理，未重复续期。' : ''}到期：${new Date(data.endsAt).toLocaleString()}，宽限至 ${new Date(data.graceUntil).toLocaleString()}` : '未启用限期管理'
  }
  useEffect(() => {
    let live = true
    setMessage(''); setBilling(null)
    if (workspaceId) serviceRequest(`/api/admin/subscription?workspaceId=${encodeURIComponent(workspaceId)}`)
      .then(data => { if (live) { setMessage(describe(data)); setBilling(data) } }).catch(e => { if (live) setMessage(e.message) })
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
  async function billingAction(event) {
    event.preventDefault()
    const input = Object.fromEntries(new FormData(event.currentTarget))
    const stop = billing.agreement?.state === 'active'
    if (!window.confirm(stop ? '请先在支付渠道取消扣款。确认停止接收后续续费？' : '已获得客户授权并核对商户协议？只在收到匹配的已付款回执后续期。')) return
    setBusy(true)
    try {
      const agreement = await serviceRequest('/api/admin/billing',stop ? {workspaceId,action:'stop',id:billing.agreement.id} :
        {...input,workspaceId,action:'create',days:Number(input.days),amountCents:Number(input.amountCents)})
      setBilling({...billing,agreement}); setMessage(stop ? '已停用，原有效期不变' : '已建立协议，请将协议号关联到支付网关')
    } catch (e) { setMessage(e.message) } finally { setBusy(false) }
  }
  return <><form className="td-card" onSubmit={submit}>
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
  {billing && <form className="td-card" onSubmit={billingAction}>
    <strong>自动续期 · {customers.find(c => c.id === workspaceId)?.name}</strong>
    <p>仅接收已对接网关的付款回执。微信支付目前仅支持离线演练，不能在此签约或扣款。续期不改变套餐或算力。</p>
    {billing.agreement && <p>协议号 {billing.agreement.id} · {billing.agreement.provider} · {billing.agreement.amountCents} 分 {billing.agreement.currency} / {billing.agreement.days} 天 · 已结算 {billing.agreement.cycles} 期 · {billing.agreement.state === 'active' ? '接收中' : '已停止'}</p>}
    {!billing.billingEnabled && <p>尚未配置支付回调密钥，不能开通自动续期。</p>}
    {billing.agreement?.state === 'active' ? <button className="secondary-btn" disabled={busy}>停止接收续费</button> : billing.billingEnabled && <>
      <div className="td-form-grid-3">
        <label className="td-field">网关编号<input name="provider" required/></label>
        <label className="td-field">每期金额（分）<input name="amountCents" type="number" required min={1}/></label>
        <label className="td-field">币种<select name="currency"><option>USD</option><option>CNY</option></select></label>
        <label className="td-field">每期天数<input name="days" type="number" required min={1} max={366} defaultValue={30}/></label>
      </div><button className="secondary-btn" disabled={busy}>建立续费协议</button></>}
  </form>}</>
}
