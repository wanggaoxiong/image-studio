import { prepareHistoryResults } from './generationReceipt.mjs'

export function uncertainJob() {
  return Object.assign(new Error('尚未确认云端结果。请到「系统 → 云端任务」找回，不要重复提交。'), { code: 'JOB_UNCONFIRMED' })
}

// Only reads are retried. Even an absent 202 may hide a completed, paid generation.
export async function followJob({ jobId, key, projectId = '', read, onStage, wait = ms => new Promise(r => setTimeout(r, ms)), timeout = 240_000 }) {
  const deadline = Date.now() + timeout
  // A remote project checkpoint can fail during the same outage as the poll.
  // It must not turn a live, possibly charged request into a retryable failure.
  async function report(stage) {
    try { await onStage?.(stage) } catch { /* Keep following the accepted job. */ }
  }
  let failures = 0, lastStage = ''
  while (Date.now() < deadline) {
    await wait(Math.min(950 * 2 ** failures, 8000))
    let job
    try {
      if (!jobId) {
        const list = await read(`/api/jobs?key=${encodeURIComponent(key)}`)
        jobId = list.jobs?.find(j => j.idempotencyKey === key && j.projectId === projectId)?.jobId
        if (!jobId) throw uncertainJob()
      }
      job = await read(`/api/jobs/${encodeURIComponent(jobId)}`)
      failures = 0
    } catch (error) {
      if ([400,403,404].includes(error.status) || (error.status === 401 && failures) || (!jobId && failures >= 4)) throw uncertainJob()
      failures++
      if (failures === 1) await report('连接中断，正在查找原任务…')
      lastStage = ''
      continue
    }
    if ((job.jobId && job.jobId !== jobId) || (job.result?.jobId && job.result.jobId !== jobId) || (job.idempotencyKey && job.idempotencyKey !== key) || (job.projectId != null && job.projectId !== projectId)) throw uncertainJob()
    if (job.status === 'failed') throw Object.assign(new Error(job.error || '图片生成失败'), { code: job.errorCode })
    if (job.status === 'succeeded') {
      if (!job.result) throw uncertainJob()
      return job.result
    }
    if (job.stage && lastStage !== job.stage) await report(job.stage)
    lastStage = job.stage
  }
  throw uncertainJob()
}

// Recover only original provider pixels: never imply a lost browser-side mask composite was applied.
export async function mergeCloudJob(workspace, projectId, job, { allowUnassigned = false } = {}) {
  if (job.status !== 'succeeded' || !job.result || !job.jobId || !projectId || (job.projectId !== projectId && !(allowUnassigned && job.projectId === '')) ||
      job.result.jobId !== job.jobId) throw new Error('没有可取回的本项目成果。')
  const { result, jobId, idempotencyKey, mode } = job
  const { results, receipt } = await prepareHistoryResults(result, result.delivery?.requestedCount || result.images?.length, async (img, index) => {
    if (!img.dataUrl?.startsWith('data:image/png;base64,')) throw new Error('无效云端结果')
    return {
      id: `cloud-${jobId}-${index}`, batchId: jobId, taskGroupId: jobId, attemptId: idempotencyKey,
      type: mode, workflow: mode === 'edit' ? 'redesign' : 'generate', prompt: '', createdAt: job.createdAt,
      afterUrl: img.dataUrl, width: img.width, height: img.height, filename: `${jobId}-${index + 1}.png`,
      versionName: '云端找回 · 原始输出', recovered: true,
    }
  })
  const history = workspace.history || []
  const existing = [...history, ...(workspace.trash || [])].filter(item => item.jobId === jobId)
  const missing = results.filter(item => !existing.some(x => x.deliveryIndex === item.deliveryIndex ||
    (x.deliveryIndex == null && (results.length === 1 || (x.batchIndex || 1) === item.batchIndex))))
  if (!missing.length) return workspace
  if (existing.some(x => x.requestReceipt)) delete missing[0].requestReceipt
  const runs = structuredClone(workspace.subjectRuns || {})
  for (const run of Object.values(runs)) {
    for (const item of Object.values(run.outcomes)) {
      const attempt = item.attempts?.find(a => a.id === idempotencyKey)
      if (!attempt) continue
      const done = { status: 'succeeded', stage: '已找回云端原图', receipt, error: '' }
      Object.assign(attempt, done, { resultIds: [...existing, ...missing].map(x => x.id) })
      if (item.attempts.at(-1) === attempt) Object.assign(item, done)
    }
    const items = Object.values(run.outcomes)
    if (run.progress) for (const k of ['failed','interrupted','succeeded']) {
      run.progress[k === 'succeeded' ? 'completed' : k] = items.filter(x => x.status === k).length
    }
  }
  const interrupted = Object.values(runs).some(run => Object.values(run.outcomes).some(x => x.status === 'interrupted'))
  return { ...workspace, history: [...missing, ...history], activeResultId: missing[0].id, historyPage: 1,
    subjectRuns: runs, taskStatus: interrupted ? 'interrupted' : 'idle' }
}
