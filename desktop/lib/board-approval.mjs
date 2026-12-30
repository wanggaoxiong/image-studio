import { isDeepStrictEqual as same } from 'node:util'
const deny = (message) => {
  throw Object.assign(Error(message), { status: 403 })
}
// Compare externalized immutable bytes. The client never supplies the effective workspace role.
export function boardChanges(previous = {}, next = {}, { role, shared, sharing, actor } = {}) {
  const manager = !shared || ['owner', 'admin'].includes(role)
  const old = previous.boards || [],
    list = next.boards || [],
    events = []
  if (!manager && previous.assetLibrary?.brand !== next.assetLibrary?.brand) deny('品牌规范由空间管理员维护')
  if (
    !manager &&
    sharing &&
    (list.some((b) => b.versions.some((v) => v.events.length > 1)) || next.assetLibrary?.brand)
  )
    deny('已审核或包含品牌规范的项目需管理员调整共享范围')
  if (list.length < old.length) deny('不可移除行业作业历史')
  for (const [i, b] of list.entries()) {
    const before = old[i]
    if (
      before &&
      (before.id !== b.id ||
        before.preset !== b.preset ||
        before.kind !== b.kind ||
        b.versions.length < before.versions.length)
    )
      deny('不可替换行业作业')
    for (const [j, v] of b.versions.entries()) {
      const prior = before?.versions[j]
      if (prior && !same(prior, { ...v, events: v.events.slice(0, prior.events.length) }))
        deny('不可覆盖图片、任务或审核记录')
      for (const event of v.events.slice(prior?.events.length || 0)) {
        if (actor && event.actor !== actor) deny('操作人已变化，请刷新后重新提交')
        if (!manager && event.type !== 'review') deny('共享作业仅管理员可审核与登记客户反馈')
        events.push({ type: 'board_' + event.type, board: b.id, version: v.id, industry: b.kind })
      }
    }
  }
  return events
}
