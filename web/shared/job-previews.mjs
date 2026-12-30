// Only reuse pixels already present in this project. Never guess from filenames or timestamps.
export function jobPreviews(workspace = {}) {
  const byJob = new Map(), byAttempt = new Map()
  for (const item of workspace.history || []) {
    if (item.deletedAt || item.archived || item.lifecycleState === 'archived') continue
    const src = item.thumbnailUrl || item.finalSnapshot?.afterUrl || item.afterUrl
    if (typeof src !== 'string' || !src.startsWith('data:image/')) continue
    const entry = { id: item.id, jobId: item.jobId, src, title: item.versionName || item.subjectName || item.filename }
    if (item.jobId && !byJob.has(item.jobId)) byJob.set(item.jobId, entry)
    if (item.attemptId && !byAttempt.has(item.attemptId)) byAttempt.set(item.attemptId, entry)
  }
  return job => {
    const match = byJob.get(job.jobId) || byAttempt.get(job.idempotencyKey)
    if (match?.jobId && match.jobId !== job.jobId) return undefined
    return match
  }
}

export function jobFailureHint(code) {
  switch (code) {
    case 'CANCELLED': return '已手动停止。'
    case 'RECONCILIATION_REQUIRED': return '已有结算，请联系管理员，勿重试。'
    case 'INTERRUPTED': return '任务中断，请核对原任务和账单。'
    case 'RATES_UPDATED': return '报价已变动，请核对最新单价。'
    case 'NO_VALID_IMAGES': return '未返回有效图片。'
    case 'INSUFFICIENT_CREDITS': return '可用算力不足，请检查余额。'
    default: return '请在工作台核对连接与参数，或提供任务编号给管理员。'
  }
}
