import React, { useEffect, useState } from 'react'
import { apiFetch } from '../../api.js'

// Discard stale results, including a late response after a filter or tab switch.
export function useAdminPage(url, revision, delay = 0) {
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!url) {
      setResult(null)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(url, { signal: controller.signal })
        if (!res.ok) throw Error(`读取列表失败（${res.status}），请刷新重试。`)
        const data = await res.json()
        if (!controller.signal.aborted) setResult({ url, revision, data })
      } catch (err) {
        if (!controller.signal.aborted) setResult({ url, revision, error: err.message })
      }
    }, delay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [url, revision, delay])
  return url && result?.url === url && result.revision === revision ? result : {}
}

export function PageNav({ page, more, disabled, prev, next }) {
  if (!page && !more) return null
  return (
    <div className="workflow-toolbar">
      <button type="button" disabled={disabled || !page} onClick={prev}>
        上一页
      </button>
      <span>第 {page + 1} 页</span>
      <button type="button" disabled={disabled || !more} onClick={next}>
        下一页
      </button>
    </div>
  )
}

export function ShareReports({ revision }) {
  const [page, setPage] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [refresh, reload] = useState(0)
  const reports = useAdminPage(`/api/admin/moderation/shares?offset=${page * 50}&refresh=${refresh}`, revision)
  async function toggle(item) {
    const action = item.quarantinedAt ? '恢复公开访问' : '隔离下架'
    if (!window.confirm(`确定${action}「${item.title}」？`)) return
    setSaving(true)
    setError('')
    try {
      const res = await apiFetch('/api/admin/moderation/quarantine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: item.token, quarantined: !item.quarantinedAt, reason: '平台风控人工复核' }),
      })
      if (!res.ok) throw Error('操作失败，请刷新并核对当前状态。')
      reload((n) => n + 1)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="td-card">
      <div className="td-card-head">
        <div>
          <strong>分享举报</strong>
          <p>按举报次数排序。累计 3 次自动隔离，次数不代表独立举报人数。</p>
        </div>
        <PageNav
          page={page}
          more={reports.data?.more}
          disabled={saving}
          prev={() => setPage(page - 1)}
          next={() => setPage(page + 1)}
        />
      </div>
      {(error || reports.error) && <p role="alert">{error || reports.error}</p>}
      {!reports.error && !reports.data && <p role="status">正在读取…</p>}
      {reports.data?.shares.length === 0 && <p>本页没有被举报或隔离的分享。</p>}
      <div className="td-list">
        {reports.data?.shares.map((s) => (
          <div key={s.token} className="td-list-row">
            <span>
              <strong>{s.title}</strong> · 举报 {s.reportedCount} 次 · {s.quarantinedAt ? '已隔离' : '在线'}
              <small style={{ display: 'block' }}>
                /s/{s.token.slice(0, 8)}… · 浏览 {s.viewCount} 次
              </small>
            </span>
            <button
              type="button"
              disabled={saving}
              className={s.quarantinedAt ? '' : 'danger'}
              onClick={() => toggle(s)}
            >
              {s.quarantinedAt ? '解封恢复' : '立即下架'}
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
