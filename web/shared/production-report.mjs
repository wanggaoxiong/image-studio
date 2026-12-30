import { boardStatus } from './industry-boards.mjs'
// Observed attempts only: a restored copy and a background re-composition share the original receipt.
export function productionReport({ rows, jobs, deliveries }) {
  const groups = new Map(),
    industries = new Map(),
    paid = new Set(),
    decided = new Set(),
    returns = new Set()
  let finalized = 0,
    chargedMicros = 0
  for (const r of rows) {
    if (r.boardVersion && r.state !== 'source') {
      if (!industries.has(r.order))
        industries.set(r.order, {
          name: r.order,
          count: 0,
          versions: 0,
          review: 0,
          rework: 0,
          approved: 0,
          sent: 0,
          accepted: 0,
        })
      const stats = industries.get(r.order)
      stats.versions++
      if (r.state !== 'history') {
        stats.count++
        const status = boardStatus(r.boardVersion)
        stats[['returned', 'rejected'].includes(status) ? 'rework' : status]++
      }
      continue
    }
    if (!r.record || !r.kind) continue
    const v = r.record,
      name = v.model || (['edit', 'composite', 'wear'].includes(v.processing) ? '模型未记录' : '本地处理')
    const key = JSON.stringify([r.kind, name])
    if (!groups.has(key))
      groups.set(key, { kind: r.title, model: name, approved: 0, rejected: 0, charges: 0, known: 0, versions: 0 })
    const group = groups.get(key)
    group.versions++
    if (r.state === 'approved' && !r.archived) finalized++
    const attempt = JSON.stringify([r.oid, r.pid, r.kind, v.attempt])
    if (v.state === 'approved' && !decided.has(attempt)) {
      group.approved++
      decided.add(attempt)
    }
    if (v.state === 'rejected' && !returns.has(attempt)) {
      group.rejected++
      returns.add(attempt)
    }
    const cost = v.receipt?.chargedMicros
    if (Number.isSafeInteger(cost) && cost >= 0 && !paid.has(attempt)) {
      group.charges += cost
      group.known++
      chargedMicros += cost
      paid.add(attempt)
    }
  }
  return {
    industries: [...industries.values()],
    groups: [...groups.values()],
    chargedMicros,
    known: paid.size,
    finalized,
    waiting: jobs
      .filter((j) => !j.archived)
      .flatMap((j) => j.rows)
      .filter((t) => t.state === 'review').length,
    accepted: deliveries.filter((d) => d.record.status === 'accepted').length,
  }
}
