import { hasWearDirection } from './commerce-prompts.mjs'
import { applicable, designs } from './commerce-plans.mjs'
import {
  categories,
  goals,
  shots,
  isEdit,
  itemKinds,
  shotIssue,
  reviewKey,
  updateResult,
  verdicts,
  stateFor,
  orderedPhotos,
  canLead,
  primaryRefsFor,
} from './commerce.mjs'

export const inFlight = (p) => Object.values(p.results).some((r) => ['running', 'uncertain'].includes(r.state))
export const hasWork = (p) => Object.keys(p.results).length > 0

export function frameProblem(p, k) {
  if (!Object.hasOwn(shots, k) || !applicable(p, k)) return '不适用当前类目'
  if (p.localOnly || !isEdit(p, k)) return '请先切换为 AI 直出'
  if (p.results[k]?.src || p.results[k]?.previous) return '保留已有版本，修改请走单图返工'
  return shotIssue(p, k)
}

// A proposal is never a project patch. Copy only explicit choices, without altering the order defaults.
export function applyBoard(
  c,
  id,
  { goal, intent, category, feature, confirmed, source, summary, evidence, video, frames },
) {
  const p = c.items.find((row) => row.id === id)
  if (!p || c.archived || p.localOnly || inFlight(p)) throw Error('当前商品不能应用分镜')
  if (!Object.hasOwn(categories, category) || (category !== p.category && hasWork(p)))
    throw Error('已有生产记录，请单独核对类目')
  if (!goals.includes(goal) || !frames.length || frames.length !== new Set(frames.map((f) => f.kind)).size)
    throw Error('请核对创作目标与分镜')
  const next = {
    ...p,
    category,
    direction: {
      goal,
      intent,
      source,
      summary,
      evidence,
      ...(video ? { video } : {}),
      purposes: Object.fromEntries(frames.map((f) => [f.kind, f.purpose || ''])),
    },
  }
  if (confirmed && frames.some((f) => f.kind === 'feature') && !p.feature.trim()) {
    if (!feature?.trim() || feature.length > 48 || p.results.feature?.src) throw Error('请核对商品卖点')
    next.feature = feature.trim()
  }
  next.shotKinds = frames.map(({ kind, brief, refId, design }) => {
    const problem = frameProblem(next, kind)
    if (problem || !brief.trim() || brief.length > 200) throw Error(problem || '请补全拍摄要求')
    if (hasWearDirection(kind, brief)) throw Error('静物与生活场景请使用无人分镜')
    if (refId !== undefined && refId !== (p.primaryRefs?.[kind] || '')) {
      if (refId !== '' && !p.photos.some((f) => f.id === refId && canLead(kind, f)))
        throw Error('请核对分镜主参考与图位要求')
      next.primaryRefs = primaryRefsFor(p.photos, { ...next.primaryRefs, [kind]: refId })
    }
    if (design !== undefined) {
      if (!designs[kind] || (design !== '' && !Object.keys(designs[kind]).includes(design)))
        throw Error('请核对图位的拍摄设计')
      next[kind + 'Design'] = design || undefined
    }
    next[kind + 'Brief'] = brief.trim()
    return kind
  })
  // Retain every active slot that already has work, including failed requests and hand-written briefs.
  for (const k of itemKinds(c, p))
    if (applicable(next, k) && (p.results[k] || p[k + 'Brief']?.trim()) && !next.shotKinds.includes(k))
      next.shotKinds.push(k)
  return { ...c, items: c.items.map((row) => (row === p ? next : row)) }
}

export const adviceKey = (c, p, k) =>
  JSON.stringify([
    p.results[k]?.attempt,
    reviewKey(c, p, k),
    p.feature,
    p.direction?.goal,
    p.direction?.intent,
    p.direction?.purposes?.[k],
    c.platforms,
    c.rules?.revision,
    ...(designs[k] || k === 'wear' ? ['shot-purpose-v1'] : []),
    ...(p.photos.length > 1 ? [orderedPhotos(p, k).map((f) => [f.id, f.view])] : []),
  ])
export function currentAdvice(c, p, k) {
  const advice = p.results[k]?.advice
  return advice && advice.key === adviceKey(c, p, k) ? advice : null
}
export function withAdvice(c, id, k, attempt, answer) {
  const p = c.items.find((row) => row.id === id),
    r = p?.results[k]
  if (
    !r?.src ||
    r.attempt !== attempt ||
    r.state !== 'review' ||
    stateFor(c, p, k) !== 'review' ||
    inFlight(p) ||
    p.localOnly ||
    c.archived
  )
    throw Error('成图或拍摄要求已变化，请重新选择待审图。')
  const { summary, evidence, brief, verdict } = answer
  const advice = {
    summary,
    evidence,
    brief,
    ...(answer.criteria ? { criteria: answer.criteria } : {}),
    verdict: Object.hasOwn(verdicts, verdict) ? verdict : 'check',
    key: adviceKey(c, p, k),
    at: new Date().toISOString(),
  }
  return updateResult(c, id, k, { ...r, advice })
}
export function reviewCandidates(c, rows) {
  const items = new Map(c.items.map((p) => [p.id, p]))
  return rows.filter((t) => {
    const p = items.get(t.id),
      r = p?.results[t.k]
    return (
      t.state === 'review' &&
      !t.issue &&
      r?.state === 'review' &&
      r.src &&
      !p.localOnly &&
      !inFlight(p) &&
      !currentAdvice(c, p, t.k)
    )
  })
}
// One request per candidate, including its reference set. Checkpoint before dispatching the next.
export async function runAudit(order, rows, { ask, save, stopped, progress }) {
  let next = order,
    done = 0
  if (
    order.archived ||
    !rows.length ||
    rows.length > 8 ||
    reviewCandidates(order, rows).length !== rows.length ||
    new Set(rows.map((t) => t.id + ':' + t.k)).size !== rows.length
  )
    throw Error('请重新选择 1–8 张未分析的待审图')
  for (const { id, k } of rows) {
    if (stopped()) break
    const p = next.items.find((row) => row.id === id)
    progress(done, p, k)
    const answer = await ask(p, k)
    next = withAdvice(next, id, k, p.results[k].attempt, answer)
    await save(next)
    done++
  }
  return done
}
