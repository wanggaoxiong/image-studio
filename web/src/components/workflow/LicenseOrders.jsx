import React, { useEffect, useState } from 'react'
import { serviceRequest } from './ServiceCenter.jsx'
import './license-orders.css'

const api = '/api/admin/licenses'
const tiers = { pro:'Local Pro', enterprise:'Enterprise' }
function save(data, name) {
  const a = document.createElement('a')
  a.download = name + '.json'
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)], { type:'application/json' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
export default function LicenseOrders() {
  const [data, setData] = useState({orders:[]})
  const [previous, setPrevious] = useState(null)
  const [message, notify] = useState('')
  const [busy, setBusy] = useState(false)
  const [kind, setKind] = useState('offline')
  const [query, search] = useState('')
  async function run(task, filter = query) {
    setBusy(true); notify('')
    try {
      if (task) await task()
      setData(await serviceRequest(`${api}?q=${encodeURIComponent(filter.trim())}`))
    } catch (e) { notify(e.message) } finally { setBusy(false) }
  }
  useEffect(() => { run() }, [])
  function create(event) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = Object.fromEntries(new FormData(form))
    if (kind === 'online' && !window.confirm('确认已核对付款或试用资格？在线订单立即生效，续期将迁移已绑定设备。')) return
    run(async () => {
      await serviceRequest(api, { ...fields, action:'create', previous:previous?.orderId, kind, seats:Number(fields.seats),
        expiresAt:fields.expiresAt ? new Date(fields.expiresAt).toISOString() : null })
      setPrevious(null); search(''); form.reset(); notify('订单已创建')
    }, '')
  }
  return <div className="td-section-stack license-orders">
    <form className="td-card" key={previous?.orderId || 'new'} onSubmit={create}>
      <strong>{previous ? `续期 · ${previous.orderId}` : '新建桌面授权订单'}</strong>
      <p>离线订单导出后在签发机签名，再上传授权文件核对。不要上传私钥。</p>
      <div className="td-form-grid-3">
        <label className="td-field">客户编号<input name="subject" required maxLength={160} defaultValue={previous?.subject} readOnly={!!previous}/></label>
        <label className="td-field">新订单号<input name="orderId" required minLength={6} maxLength={80}/></label>
        <label className="td-field">产品<select name="edition" defaultValue={previous?.edition}>{Object.entries(tiers).map(([id,name]) => <option key={id} value={id} disabled={previous && previous.edition !== id}>{name}</option>)}</select></label>
        <label className="td-field">授权方式<select disabled={!!previous} value={kind} onChange={e => setKind(e.target.value)}><option value="offline">离线签发</option><option value="online">在线激活</option></select></label>
        {kind === 'online' && <label className="td-field">设备席位<input name="seats" required type="number" min={1} max={100} defaultValue={previous?.seats || 1}/></label>}
        <label className="td-field">截止时间（本地，留空永久）<input type="datetime-local" name="expiresAt"/></label>
      </div>
      <div className="order-actions"><button disabled={busy} className="primary-btn">创建订单</button>
        {previous && <button type="button" className="secondary-btn" onClick={() => setPrevious(null)}>取消续期</button>}</div>
    </form>
    <form className="order-actions" onSubmit={e => { e.preventDefault(); run() }}>
      <input aria-label="搜索授权订单" placeholder="客户编号或订单号" value={query} onChange={e => search(e.target.value)}/>
      <button disabled={busy} className="secondary-btn">查询最近 100 单</button>
    </form>
    {!data.canVerify && <small>后台未配置发行公钥，不能回验离线授权。</small>}
    {message && <div role="status">{message}</div>}
    {data.orders.map(order => {
      const {orderId, state, expiresAt} = order
      const status = state === 'closed' ? '已关闭' : expiresAt && Date.parse(expiresAt) <= Date.now() ? '已到期' : state === 'pending' ? '待签发' : '已签发'
      function act(action, file, deviceId) {
        run(async () => {
          if (file?.size > 65536) throw Error('文件不能超过 64 KB')
          const result = await serviceRequest(api,{action,orderId,deviceId,envelope:file ? JSON.parse(await file.text()) : undefined})
          if (action === 'code') notify(`一次性激活码（15 分钟内有效，重新生成会替换旧码）：${result.code}`)
          if (action === 'export' || action === 'download') save(result,`${action === 'export' ? 'order' : 'license'}-${orderId}`)
        })
      }
      return <section key={orderId} className="td-card">
        <div className="td-card-head"><strong>{order.subject} · {tiers[order.edition]}</strong><span>{status}</span></div>
        <p>{orderId} · {order.kind === 'online' ? `在线 ${order.devices.length}/${order.seats} 台` : '离线'} · {expiresAt ? new Date(expiresAt).toLocaleString() : '永久'}{order.previous && ` · 续自 ${order.previous}`}</p>
        <div className="order-actions">
          {state === 'pending' && <><button disabled={busy} className="secondary-btn" onClick={() => act('export')}>导出待签订单</button>
            {data.canVerify && <label>上传已签授权<input type="file" accept=".json" disabled={busy} onChange={e => { const file = e.target.files[0]; if (file) act('issue',file); e.target.value='' }}/></label>}</>}
          {state === 'issued' && <>{order.kind === 'online' ?
            <button className="secondary-btn" disabled={busy || order.devices.length >= order.seats || status === '已到期'} onClick={() => act('code')}>生成一次性激活码</button> : <button disabled={busy} className="secondary-btn" onClick={() => act('download')}>下载授权</button>}
            {expiresAt && <button disabled={busy} className="secondary-btn" onClick={e => { setKind(order.kind); setPrevious(order); e.target.closest('.license-orders').scrollIntoView() }}>续期</button>}</>}
          {state !== 'closed' && <button disabled={busy} className="secondary-btn" onClick={() => { if (window.confirm(order.kind === 'online' ? '确认撤销全部在线设备？最迟五分钟内生效。' : '关闭后停止交付，不会撤回已发出的离线文件。确定？')) act('close') }}>关闭订单</button>}
        </div>
        {order.devices?.map(device => <div className="order-actions" key={device.id}>
          <small>设备 {device.id.slice(0,8)} · 上次验证 {new Date(device.lastSeen).toLocaleString()}</small>
          <button className="secondary-btn" disabled={busy} onClick={() => { if (window.confirm('确定解除该设备？')) act('unbind',null,device.id) }}>解绑设备</button>
        </div>)}
      </section>
    })}
  </div>
}
