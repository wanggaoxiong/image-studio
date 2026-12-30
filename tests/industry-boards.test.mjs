import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { createAuthRbacController } from '../desktop/lib/auth-rbac.mjs'
import { boardStatus, submitBoard, decideBoard, validateBoards } from '../web/shared/industry-boards.mjs'
import { buildLibrary, searchAssets } from '../web/shared/asset-library.mjs'
import { productionReport } from '../web/shared/production-report.mjs'
import { recoverWorkspace, sanitizeWorkspace } from '../web/shared/project-schema.mjs'
const img = 'data:image/jpeg;base64,/9j/AA=='
const form = {
  title: '春日套餐',
  subtitle: '虹桥店',
  detail: '28 元 / 份',
  assignee: '门店一组',
  sourceName: 'photo.jpg',
  src: img,
  master: img,
}
function decide(list, status, note = '', actor = 'reviewer') {
  return decideBoard(list, list[0].id, list[0].versions.at(-1).id, status, note, actor)
}
test('industry presets, decision order, revision ancestry and feedback are validated on save and reload', () => {
  assert.throws(() => submitBoard([], 'menu', 'listing', form, 'maker'))
  const v1 = submitBoard([], 'menu', 'dine-in', form, 'maker')
  assert.throws(() => decide(v1, 'accepted'))
  assert.throws(() => decide(v1, 'rejected', '   '))
  assert.throws(() => submitBoard(v1, 'menu', 'dine-in', form, 'maker', v1[0]))
  const sent = decide(decide(v1, 'approved'), 'sent')
  const returned = decide(sent, 'returned', '调整价格')
  const v2 = submitBoard(returned, 'menu', 'dine-in', { ...form, detail: '26 元 / 份' }, 'maker', returned[0])
  assert.throws(() => decideBoard(v2, v2[0].id, v1[0].versions[0].id, 'approved', '', 'reviewer'))
  const accepted = decide(decide(decide(v2, 'approved'), 'sent'), 'accepted')
  const ws = recoverWorkspace({ boards: accepted })
  assert.deepEqual(ws.boards[0].versions.map(boardStatus), ['returned', 'accepted'])
  const { rows } = buildLibrary(ws)
  const stats = productionReport(buildLibrary(ws)).industries[0]
  assert.equal(stats.versions, 2)
  assert.equal(stats.count, 1)
  assert.equal(stats.accepted, 1)
  assert.equal(stats.rework, 0)
  assert.equal(searchAssets(rows, 'accepted', '春日套餐').length, 1)
  assert.equal(searchAssets(rows, 'history', '调整价格')[0].version, 1)
  const bad = structuredClone(accepted)
  bad[0].versions[1].events.splice(1, 1)
  assert.throws(() => sanitizeWorkspace({ boards: bad }))
  assert.throws(() => validateBoards([...accepted, ...accepted]))
  assert.equal(boardStatus(v1[0].versions[0]), 'review')
})
test('shared industry jobs enforce server roles, actor, project revision, audit and immutable masters', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'board-team-'))
  const db = createStudioDatabases(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const store = createAuthRbacController(db)
  const logs = []
  const maker = { actor: 'maker', role: 'creator' }
  const admin = { actor: 'reviewer', role: 'admin', audit: (id, e) => logs.push([id, e.type]) }
  const input = { id: 'team-order', visibility: 'workspace', role: 'owner' }
  const save = (workspace, access = maker, ws = 'team') =>
    store.saveWebProject(access.actor, { ...input, workspace }, sanitizeWorkspace, ws, access)
  const boards = submitBoard([], 'property', 'listing', form, 'maker')
  input.revision = save({ boards }).revision
  assert.throws(() => save({ boards }, admin, 'elsewhere'), { status: 403 })
  assert.throws(() => save({ boards, assetLibrary: { brand: '覆盖品牌' } }), { status: 403 })
  assert.throws(() => save({ boards: decide(boards, 'approved', '', 'maker') }), { status: 403 })
  assert.throws(() => save({ boards: decide(boards, 'approved', '', 'maker') }, admin), { status: 403 })
  for (const action of ['trash', 'set-visibility', 'purge'])
    assert.throws(() => store.mutateWebProject('maker', { ...input, action }, 'team', maker), { status: 403 })
  const approved = decide(boards, 'approved')
  const saved = save({ boards: approved }, admin)
  assert.throws(() => save({ boards }), { status: 409 })
  input.revision = saved.revision
  assert.deepEqual(logs, [['team-order', 'board_approved']])
  for (const alter of [
    (v) => v.events.pop(),
    (v) => (v.events[0].note = '修改'),
    (v) => (v.master = 'data:image/jpeg;base64,AAAA'),
  ]) {
    const copy = structuredClone(approved)
    alter(copy[0].versions[0])
    assert.throws(() => save({ boards: copy }, admin), { status: 403 })
  }
  assert.throws(() => save({}, admin), { status: 403 })
  assert.deepEqual(store.loadWebProject('maker', input.id, 'team').workspace.boards, approved)
  assert.deepEqual(logs, [['team-order', 'board_approved']])
})
