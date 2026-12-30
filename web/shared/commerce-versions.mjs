// Keep a flat chain. Never embed copies of previous chains or infer a new approval.
export const versionKey = (r) => r.versionId || r.attempt
export function pastVersions(r) {
  // Pre-2.8 re-compositions could share an attempt with the single previous version.
  // A stable key keeps its tags and selection across reloads, before the next save.
  if (r?.previous && !r.older && !r.versionId && !r.previous.versionId && r.attempt === r.previous.attempt) {
    return [{ ...r.previous, versionId: r.attempt === 'legacy_previous' ? 'legacy_copy' : 'legacy_previous' }]
  }
  return [r?.previous, ...(r?.older || [])].filter(Boolean)
}
export function captureVersions(r) {
  if (!r) return {}
  const { previous, older, ...head } = r
  const list = r.src ? [head, ...pastVersions(r)] : pastVersions(r)
  if (!list.length) return {}
  if (list.length >= 200) throw Error('本图位已保留 200 版，请新建作业。未丢弃历史版本。')
  return { previous: list[0], ...(list.length > 1 ? { older: list.slice(1) } : {}) }
}
export function branchVersion(current, key) {
  if (!current || ['running', 'uncertain'].includes(current.state)) throw Error('请先核对在途任务')
  const selected = pastVersions(current).find((v) => versionKey(v) === key)
  if (!selected?.src) throw Error('版本已变化，请重新选择')
  const { verified, approvedAt, reviewKey, checks, advice, cloud, ...record } = selected
  return {
    ...record,
    ...captureVersions(current),
    versionId: crypto.randomUUID(),
    parentVersionId: key,
    state: selected.state === 'rejected' ? 'rejected' : 'review',
    verified: false,
    createdAt: new Date().toISOString(),
  }
}
export const fileRef = (v, max) =>
  v &&
  ['browser', 'project', 'desktop'].includes(v.storage) &&
  Number.isSafeInteger(v.bytes) &&
  v.bytes > 0 &&
  v.bytes <= max * 1024 * 1024 &&
  typeof v.hash === 'string' &&
  /^[a-f0-9]{64}$/.test(v.hash) &&
  Object.keys(v).every((k) => ['hash', 'bytes', 'storage'].includes(k))

// Removing a single head must not discard the previous good image, even on a failed retry.
export function splitVersion(current) {
  const { previous, older, ...head } = current
  const [last, second, ...rest] = pastVersions(current)
  const next = last && { ...last, ...(second && { previous: second }), ...(rest.length && { older: rest }) }
  return { head, next }
}
