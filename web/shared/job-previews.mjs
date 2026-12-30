import { shots } from './commerce.mjs'
import { pastVersions } from './commerce-versions.mjs'

// Reuse project pixels, not the (possibly very large) raw cloud result. Never guess by time/SKU.
export function jobPreviews(workspace = {}) {
  const byJob = new Map(),
    byAttempt = new Map()
  function add(jobId, attempt, src, title) {
    if (typeof src !== 'string' || !src.startsWith('data:image/')) return
    const entry = { jobId, src, title }
    if (jobId && !byJob.has(jobId)) byJob.set(jobId, entry)
    if (attempt && !byAttempt.has(attempt)) byAttempt.set(attempt, entry)
  }
  const c = workspace.commerce
  for (const order of c ? [c, ...(c.orders || [])] : []) {
    for (const p of order.items)
      for (const [k, r] of Object.entries(p.results)) {
        for (const v of [r, ...pastVersions(r)]) {
          add(v.receipt?.jobId, v.attempt, v.src, `${p.sku} · ${shots[k]?.name || k}`)
        }
      }
  }
  for (const v of workspace.history || []) {
    add(v.jobId, v.attemptId, v.finalSnapshot?.afterUrl || v.afterUrl, v.subjectName || v.versionName || v.filename)
  }
  return (job) => {
    const match = byJob.get(job.jobId) || byAttempt.get(job.idempotencyKey)
    if (match?.jobId && job.jobId !== match.jobId) return undefined
    return match
  }
}
