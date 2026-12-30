// Non-generative industry boards. Drafting a new version never updates a previous decision.
export const boardTypes = { menu: ['dine-in', 'takeaway'], property: ['listing', 'staging'] }
export const boardStates = {
  review: '待审核',
  approved: '已定稿',
  rejected: '退回返工',
  sent: '已发送',
  accepted: '客户已验收',
  returned: '客户退回',
}
export const transitions = {
  review: ['approved', 'rejected'],
  approved: ['sent', 'rejected'],
  sent: ['accepted', 'returned'],
  accepted: [],
  rejected: [],
  returned: [],
}
const text = (s, n) => typeof s === 'string' && s.trim() && s.length <= n
const id = (s) => typeof s === 'string' && /^[\w-]{1,80}$/.test(s)
const date = (s) => typeof s === 'string' && s.length <= 32 && Number.isFinite(Date.parse(s))
const img = (s) =>
  typeof s === 'string' &&
  /^(data:image\/(?:jpeg|png);base64,[a-zA-Z0-9+/]+=*$|blob:\/\/[A-Za-z0-9_-]{1,48}\/[a-f0-9]{64}\.(?:png|jpg))$/.test(
    s,
  )
const fields = (o, keys) => o && typeof o === 'object' && Object.keys(o).every((k) => keys.includes(k))
export const boardStatus = (v) => v.events.at(-1).type
export const canRevise = (v) => ['accepted', 'returned', 'rejected'].includes(boardStatus(v))
export function validateBoards(list) {
  const fail = () => {
    throw Error('行业作业或版本记录无效，请检查资料及审核顺序')
  }
  if (!Array.isArray(list) || list.length > 200) fail()
  const ids = new Set()
  for (const b of list) {
    if (
      !fields(b, ['id', 'kind', 'preset', 'versions']) ||
      !id(b.id) ||
      ids.has(b.id) ||
      !Object.hasOwn(boardTypes, b.kind) ||
      !boardTypes[b.kind].includes(b.preset) ||
      !Array.isArray(b.versions) ||
      !b.versions.length ||
      b.versions.length > 100
    )
      fail()
    ids.add(b.id)
    for (const [i, v] of b.versions.entries()) {
      if (
        !fields(v, ['id', 'src', 'master', 'sourceName', 'title', 'detail', 'subtitle', 'assignee', 'events']) ||
        !id(v.id) ||
        ids.has(v.id) ||
        !text(v.title, 32) ||
        !text(v.subtitle, 38) ||
        !text(v.detail, 64) ||
        !text(v.sourceName, 200) ||
        !text(v.assignee, 64) ||
        !img(v.src) ||
        !img(v.master) ||
        !Array.isArray(v.events) ||
        !v.events.length ||
        v.events.length > 4
      )
        fail()
      ids.add(v.id)
      if (i && !canRevise(b.versions[i - 1])) fail()
      for (const [j, e] of v.events.entries()) {
        if (
          !fields(e, ['type', 'at', 'actor', 'note']) ||
          !text(e.actor, 80) ||
          !date(e.at) ||
          typeof e.note !== 'string' ||
          e.note.length > 360 ||
          (['rejected', 'returned'].includes(e.type) && !e.note.trim()) ||
          !(j ? transitions[v.events[j - 1].type] : ['review']).includes(e.type)
        )
          fail()
      }
    }
  }
}
export function submitBoard(list, kind, preset, fields, actor, existing) {
  const v = {
    ...fields,
    id: crypto.randomUUID(),
    events: [{ type: 'review', actor, at: new Date().toISOString(), note: '' }],
  }
  if (existing && (!list.includes(existing) || existing.kind !== kind || !canRevise(existing.versions.at(-1))))
    throw Error('请先完成现有审核与交付流程')
  const next = existing
    ? list.map((b) => (b === existing ? { ...b, versions: [...b.versions, v] } : b))
    : [...list, { kind, preset, id: crypto.randomUUID(), versions: [v] }]
  validateBoards(next)
  return next
}
export function decideBoard(list, id, versionId, type, note, actor) {
  const board = list.find((b) => b.id === id),
    v = board?.versions.at(-1)
  if (!v || v.id !== versionId || !transitions[boardStatus(v)].includes(type)) throw Error('版本或审核状态已发生变化')
  if (['rejected', 'returned'].includes(type) && !note.trim()) throw Error('请填写退回原因')
  const next = list.map((b) =>
    b !== board
      ? b
      : {
          ...b,
          versions: b.versions.map((r) =>
            r !== v
              ? r
              : { ...r, events: [...r.events, { type, actor, at: new Date().toISOString(), note: note.trim() }] },
          ),
        },
  )
  validateBoards(next)
  return next
}
