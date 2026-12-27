import React, { useCallback, useEffect, useRef, useState } from 'react'
import { readJob } from '../../api.js'
import WorkflowModal from './WorkflowModal.jsx'

export default function CloudJobs({ local = false, projectId, busy, onRestore, onClose, onSettled }) {
  const [jobs, setJobs] = useState(null)
  const [legacy, setLegacy] = useState(false)
  const [offset, setOffset] = useState(0)
  const [acting, setActing] = useState(false)
  const [notice, setNotice] = useState('')
  const [offline, setOffline] = useState(false)
  const sequence = useRef(0)
  const refreshing = useRef(false)
  const refresh = useCallback(async () => {
    const current = ++sequence.current
    refreshing.current = true
    try {
      const data = await readJob(`/api/jobs?projectId=${encodeURIComponent(legacy ? '' : projectId)}&offset=${offset}`)
      if (current !== sequence.current) return
      setJobs(data.jobs)
      setOffline(false)
    } catch { if (current === sequence.current) setOffline(true) }
    finally { if (current === sequence.current) refreshing.current = false }
  }, [projectId, offset, legacy])
  useEffect(() => {
    refresh()
    window.addEventListener('online', refresh)
    const poll = setInterval(() => { if (!document.hidden && !refreshing.current) refresh() }, 6000)
    return () => { sequence.current++; clearInterval(poll); window.removeEventListener('online', refresh) }
  }, [refresh])

  async function act(job, stop) {
    if (stop && !window.confirm('停止此任务并释放尚未结算的预留？上游可能仍会执行，自备密钥可能产生费用。')) return
    if (legacy && !stop && !window.confirm('旧任务未绑定项目。确认将此成果保存至当前项目？共享项目中的其他成员也可查看。')) return
    setActing(true)
    setNotice('')
    try {
      const path = `/api/jobs/${encodeURIComponent(job.jobId)}`
      if (stop) {
        const result = await readJob(`${path}/stop`, 'POST')
        setNotice(result.stopped ? '已停止，未扣平台算力。' : '此任务已经结束，未更改结算。')
      } else {
        const restored = await onRestore(await readJob(path), { allowUnassigned: legacy })
        setNotice(restored ? '已保存至项目历史。' : '已经在历史或最近删除中，无需重复导入。')
      }
      onSettled?.()
      await refresh()
    } catch (error) { setNotice(error.message) } finally { setActing(false) }
  }
  const title = local ? '本机任务' : '云端任务'
  return <WorkflowModal label={title} busy={acting} onClose={onClose}>
    <section className="workflow-dialog cloud-jobs">
      <header><h2>本项目 · {title}</h2><button disabled={acting} onClick={onClose}>关闭</button></header>
      <div className="workflow-toolbar">
        {[false, true].map(old => <button key={String(old)} disabled={acting || legacy === old} onClick={() => {
          setOffset(0); setJobs(null); setNotice(''); setLegacy(old)
        }}>{old ? '未关联项目的历史任务' : '当前项目'}</button>)}
      </div>
      <p>找回原始输出不会重新生成或扣点，不包含本地蒙版合成及文字。失败或停止后，可回到工作台核对报价再提交。</p>
      <p role="status">{offline ? '连接中断，恢复网络后自动刷新。' : notice || (!jobs ? '正在读取…' : !jobs.length ? '本页暂无任务' : '')}</p>
      {jobs?.map(job => {
        const active = ['queued','running'].includes(job.status)
        return <article key={job.jobId}>
          <div><strong>{job.mode === 'edit' ? '图片编辑' : '生成'} · {job.stage}</strong>
            <small>{new Date(job.createdAt).toLocaleString()} · {job.jobId.slice(-8)}</small>
            {job.errorCode === 'RECONCILIATION_REQUIRED' && <small>已有结算，请联系管理员，勿重试。</small>}
          </div>
          {active && <button disabled={acting} onClick={() => act(job, true)}>停止任务</button>}
          {job.status === 'succeeded' && <button disabled={acting || busy} onClick={() => act(job, false)}>{busy ? '请稍候' : '找回原图'}</button>}
        </article>
      })}
      <footer className="workflow-toolbar">
        <button disabled={acting || !offset} onClick={() => { setJobs(null); setOffset(offset - 30) }}>上一页</button>
        <button disabled={acting} onClick={refresh}>刷新</button>
        <button disabled={acting || jobs?.length !== 30} onClick={() => { setJobs(null); setOffset(offset + 30) }}>下一页</button>
      </footer>
    </section>
  </WorkflowModal>
}
