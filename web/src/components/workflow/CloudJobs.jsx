import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { jobPreviews, jobFailureHint } from '../../../shared/job-previews.mjs'
import { readJob } from '../../api.js'
import WorkflowModal from './WorkflowModal.jsx'

export default function CloudJobs({ local = false, workspace, projectId, busy, readOnly, onView, onRestore, onClose, onSettled }) {
  const preview = useMemo(() => jobPreviews(workspace), [workspace])
  const [status, setStatus] = useState('')
  const [more, setMore] = useState(false)
  const [detail, setDetail] = useState(null)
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
      const data = await readJob(
        `/api/jobs?projectId=${encodeURIComponent(legacy ? '' : projectId)}&offset=${offset}&status=${status}`,
      )
      if (current !== sequence.current) return
      setJobs(data.jobs)
      setMore(data.more ?? data.jobs.length === 30)
      setOffline(false)
    } catch {
      if (current === sequence.current) setOffline(true)
    } finally {
      if (current === sequence.current) refreshing.current = false
    }
  }, [projectId, offset, legacy, status])
  useEffect(() => {
    refresh()
    window.addEventListener('online', refresh)
    const poll = setInterval(() => {
      if (!document.hidden && !refreshing.current) refresh()
    }, 6000)
    return () => {
      sequence.current++
      clearInterval(poll)
      window.removeEventListener('online', refresh)
    }
  }, [refresh])

  function move(page) {
    sequence.current++
    setOffset(page)
    setJobs(null)
    setMore(false)
    setNotice('')
    setDetail(null)
  }
  async function inspect(job) {
    if (detail?.jobId === job.jobId) {
      setDetail(null)
      return
    }
    setActing(true)
    setNotice('')
    setDetail(null)
    try {
      const data = await readJob(`/api/jobs/${encodeURIComponent(job.jobId)}`)
      const src = data.result?.images?.[0]?.dataUrl
      if (
        data.status !== 'succeeded' || data.result?.jobId !== job.jobId || data.jobId !== job.jobId ||
        data.projectId !== (legacy ? '' : projectId) ||
        !src?.startsWith('data:image/png;base64,')
      )
        throw Error('原图暂不可预览。')
      setDetail({ jobId: job.jobId, src })
    } catch (error) {
      setNotice(error.message)
    } finally {
      setActing(false)
    }
  }
  async function act(job, stop) {
    if (stop && !window.confirm('停止此任务并释放尚未结算的预留？上游可能仍会执行，自备密钥可能产生费用。')) return
    if (
      legacy &&
      !stop &&
      !window.confirm('旧任务未绑定项目。确认将此成果保存至当前项目？共享项目中的其他成员也可查看。')
    )
      return
    setActing(true)
    setNotice('')
    try {
      const path = `/api/jobs/${encodeURIComponent(job.jobId)}`
      if (stop) {
        const result = await readJob(`${path}/stop`, 'POST')
        setNotice(result.stopped ? '已停止，未扣平台算力。' : '此任务已经结束，未更改结算。')
      } else {
        const data = await readJob(path)
        if (data.jobId !== job.jobId || data.projectId !== (legacy ? '' : projectId)) throw Error('任务与项目不匹配。')
        const restored = await onRestore(data, { allowUnassigned: legacy })
        setNotice(restored ? '已保存至项目历史。' : '已经在历史或最近删除中，无需重复导入。')
      }
      onSettled?.()
      await refresh()
    } catch (error) {
      setNotice(error.message)
    } finally {
      setActing(false)
    }
  }
  const title = local ? '本机任务' : '云端任务'
  return (
    <WorkflowModal label={title} busy={acting} onClose={onClose}>
      <section className="workflow-dialog cloud-jobs">
        <header>
          <h2>本项目 · {title}</h2>
          <button disabled={acting} onClick={onClose}>
            关闭
          </button>
        </header>
        <div className="workflow-toolbar">
          {[false, true].map((old) => (
            <button
              key={String(old)}
              disabled={acting || legacy === old}
              onClick={() => {
                move(0)
                setLegacy(old)
              }}
            >
              {old ? '未关联项目的历史任务' : '当前项目'}
            </button>
          ))}
          <select
            aria-label="任务状态"
            disabled={acting}
            value={status}
            onChange={(e) => {
              move(0)
              setStatus(e.target.value)
            }}
          >
            <option value="">全部状态</option>
            <option value="active">排队或运行中</option>
            <option value="succeeded">已完成</option>
            <option value="failed">失败或已停止</option>
          </select>
        </div>
        <p className="workflow-muted">
          缩略图取自项目成图。点击预览原始输出，找回到历史不会重新扣点，不含本地蒙版合成和文字。
        </p>
        <p role="status">
          {offline
            ? '连接中断，恢复网络后自动刷新。'
            : notice || (!jobs ? '正在读取…' : !jobs.length ? '本页暂无任务' : '')}
        </p>
        <div className="job-results">
          {jobs?.map((job) => {
            const active = ['queued', 'running'].includes(job.status)
            const done = job.status === 'succeeded'
            const image = done && !legacy && job.projectId === projectId ? preview(job) : null
            const expanded = detail?.jobId === job.jobId
            return (
              <div key={job.jobId}>
                <article>
                  {done ? (
                    <button
                      className="job-thumb"
                      disabled={acting}
                      aria-expanded={expanded}
                      title="查看第一张原始输出"
                      aria-label={`${expanded ? '收起' : '预览'}原图 ${job.jobId.slice(-8)}`}
                      onClick={() => inspect(job)}
                    >
                      {image ? <img loading="lazy" src={image.src} alt="" /> : '预览'}
                    </button>
                  ) : (
                    <span className="job-thumb">{active ? '处理中' : '无成图'}</span>
                  )}
                  <div>
                    <strong>
                      {image?.title || (job.mode === 'edit' ? '图片编辑' : '生成')} · {job.stage}
                    </strong>
                    <small>
                      {new Date(job.createdAt).toLocaleString()} · {job.jobId.slice(-8)}
                    </small>
                    {job.status === 'failed' && <small>{jobFailureHint(job.errorCode)}</small>}
                  </div>
                  {active && !readOnly && (
                    <button disabled={acting} onClick={() => act(job, true)}>
                      停止任务
                    </button>
                  )}
                  {image && onView && <button disabled={acting || busy} onClick={() => onView(image.id)}>查看作品</button>}
                  {done && !readOnly && (
                    <button disabled={acting || busy} onClick={() => act(job, false)}>
                      {busy ? '请稍候' : '找回原图'}
                    </button>
                  )}
                </article>
                {expanded && <img className="job-original" alt="第一张原始输出" src={detail.src} />}
              </div>
            )
          })}
        </div>
        <footer className="workflow-toolbar">
          <button disabled={acting || !offset} onClick={() => move(offset - 30)}>
            上一页
          </button>
          <span>第 {offset / 30 + 1} 页</span>
          <button disabled={acting} onClick={refresh}>
            刷新
          </button>
          <button disabled={acting || !more} onClick={() => move(offset + 30)}>
            下一页
          </button>
        </footer>
      </section>
    </WorkflowModal>
  )
}
