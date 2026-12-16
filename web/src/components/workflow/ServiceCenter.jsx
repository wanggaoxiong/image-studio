import React, { useEffect, useState } from 'react'
import { apiFetch } from '../../api.js'
import WorkflowModal from './WorkflowModal.jsx'
import './service-center.css'

export async function serviceRequest(url, body) {
  const response = await apiFetch(url, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store' })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || '服务暂不可用')
  return result
}
const states = { running: '运行中', draining: '正在清空队列', paused: '已暂停接单', maintenance: '升级维护中', stopping: '正在退出' }
export default function ServiceCenter({ onClose }) {
  const [info, setInfo] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function refresh(action) {
    setBusy(true)
    setMessage('')
    try { setInfo(await serviceRequest('/api/admin/service', action && { action })) }
    catch (e) { setMessage(e.message) }
    finally { setBusy(false) }
  }
  useEffect(() => { refresh() }, [])
  return <WorkflowModal label="服务管理中心" onClose={onClose} busy={busy}>
    <section className="workflow-dialog service-center">
      <header><div><h2>服务管理中心</h2><p>{info ? `${info.studioMode} · v${info.version} · 已运行 ${Math.floor(info.uptime / 60)} 分钟` : '正在读取服务状态'}</p></div>
        <button className="td-close-btn" aria-label="关闭" disabled={busy} onClick={onClose}>×</button></header>
      {info && <>
        <div className="service-stats">{[
          ['核心服务', states[info.state]], ['异步执行 / 并发', `${info.running} / ${info.limit}`], ['排队中', info.queued],
          ['本机可用空间', `${(info.freeBytes / 2 ** 30).toFixed(1)} GB`], ['待核对', info.summary.needsReview], ['超时预留', info.summary.staleReservations],
        ].map(([label, value]) => <div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>
        <p>SQLite v{info.summary.schema} · {info.storage} · 上次启动处理 {info.bootRecovery.recoveredJobs} 个中断任务，释放 {info.bootRecovery.refundedLedgers} 笔预留。</p>
        {info.warnings.map(text => <p key={text}>{text}</p>)}
        <p>暂停仅影响当前实例的新生成请求。已有任务继续，仍可保存项目和导出。重启后恢复接单。</p>
        <div className="service-actions"><button disabled={busy || info.state === 'maintenance'} onClick={() => refresh(info.state === 'running' ? 'pause' : 'resume')}>{info.state === 'running' ? '暂停接单' : '恢复接单'}</button>
          <button disabled={busy} onClick={() => refresh()}>刷新诊断</button></div>
      </>}
      {message && <p role="alert">{message}</p>}
    </section>
  </WorkflowModal>
}
