import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { recoverWorkspace } from '../web/shared/project-schema.mjs'
import { emptyFilter, historyRows, isVisibleWork } from '../web/shared/creator-history.mjs'
import { archiveIntermediateVersions, splitClearableHistory, unarchiveVersion } from '../web/shared/version-lifecycle.mjs'
import { jobPreviews } from '../web/shared/job-previews.mjs'
import { assertDeliverable } from '../web/src/artwork.mjs'

const version = (id, parentResultId) => ({
  id, parentResultId, batchId:'one', type:'generate', filename:`${id}.png`, afterUrl:`data:image/png;base64,${id}`,
  thumbnailUrl:'data:image/png;base64,thumb', beforeUrl:'before', requestMaskUrl:'mask', inputImages:[{url:'before'}],
})

test('archive protects all batch candidates, branch tips, active result and milestones; restores original including mask', () => {
  const a = version('a'), b = version('b')
  assert.equal(archiveIntermediateVersions([a,b], {a:'tiny'}).archivedCount, 0)
  const input = [a, b, version('active','a'), version('branch','active'), version('sibling','a'),
    {...version('approved'),starred:true}, version('after','approved'), {...version('trash','b'),deletedAt:'today'}]
  const { entries, archivedCount } = archiveIntermediateVersions(input, {}, ['active'])
  assert.equal(archivedCount, 1)
  assert.equal(isVisibleWork(entries[0]), false)
  assert.deepEqual(entries.slice(1), input.slice(1))
  assert.equal(archiveIntermediateVersions(entries, {}, ['active']).archivedCount, 0)
  const reopened = recoverWorkspace({history:JSON.parse(JSON.stringify(entries))}).history[0]
  assert.throws(() => assertDeliverable(reopened), /归档/)
  const restored = unarchiveVersion(reopened)
  assertDeliverable(restored)
  for (const key of ['afterUrl','beforeUrl','thumbnailUrl','requestMaskUrl','inputImages']) assert.deepEqual(restored[key], a[key])
  const legacy = {...a, afterUrl:a.thumbnailUrl, archived:true}
  assert.throws(() => assertDeliverable(unarchiveVersion(legacy)), /归档/)
})

test('single-image search finds earlier attempts by local date, name, model or prompt without selecting siblings', () => {
  const draft = {...version('draft'), subjectId:'main', createdAt:new Date(2026,11,28,0,15), draftPrompt:'湖面', parameters:{model:'Flare'}}
  const approved = {...version('approved'), subjectId:'main', createdAt:new Date(2026,11,29,22,51), starred:true}
  const items = [approved,draft]
  assert.deepEqual(historyRows(items)[0].entries, [approved])
  for (const patch of [{day:'2026-12-28'}, {query:'湖面'}, {query:'flare'}, {query:'Draft.PNG'}]) {
    assert.deepEqual(historyRows(items,{...emptyFilter,...patch})[0].entries,[draft])
  }
  assert.deepEqual(historyRows(items,{...emptyFilter,starred:true}).map(row=>row.id),['approved'])
  const split = splitClearableHistory([...items,{...version('snapshot'),finalSnapshot:{afterUrl:'final'}}])
  assert.deepEqual(split.movedToTrash.map(item=>item.id),['draft'])
  assert.deepEqual(split.starredKeep.map(item=>item.id),['approved','snapshot'])
})

test('job thumbnails require exact identity, omit hidden works and never fetch an external URL', () => {
  const lookup = jobPreviews({history:[{...version('exact'),jobId:'one',attemptId:'a'},
    {...version('hidden'),jobId:'two',archived:true}, {id:'external',jobId:'three',afterUrl:'https://example.invalid/test.png'}]})
  assert.equal(lookup({jobId:'one'}).id, 'exact')
  assert.equal(lookup({jobId:'other',idempotencyKey:'a'}), undefined)
  assert.equal(lookup({jobId:'two'}), undefined)
  assert.equal(lookup({jobId:'three'}), undefined)
})

test('job status is filtered before paging, scoped to user, workspace and project; trace pagination is stable on ties', t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'creator-pages-'))
  const db = createStudioDatabases(dataDir)
  t.after(() => {db.close();rmSync(dataDir,{recursive:true,force:true})})
  const scope = {userId:'alice', workspaceId:'home', projectId:'p'}
  const {job} = db.createOrReusePersistentJob({...scope, idempotencyKey:'first'})
  db.cancelPersistentJob(job.jobId, scope.userId, scope.workspaceId)
  for (let i=0; i<31; i++) db.createOrReusePersistentJob({...scope,idempotencyKey:`request-${i}`})
  for (const other of [{userId:'eve'}, {workspaceId:'other'}, {projectId:'other'}]) db.createOrReusePersistentJob({...scope,...other})
  assert.deepEqual(db.listPersistentJobs({...scope,status:'failed'}).map(x => x.jobId),[job.jobId])
  assert.equal(db.listPersistentJobs({...scope,status:'active',includeNext:true}).length,31)
  assert.equal(db.listPersistentJobs({...scope,status:'active',offset:30}).length,1)
  assert.equal(db.listPersistentJobs({...scope,key:'first',status:'active'})[0].jobId,job.jobId)
  for (let i=0; i<9; i++) db.recordRequestTrace({ traceId:`trace-${i}`, statusCategory:'ok' })
  db.telemetryDb.prepare('UPDATE telemetry_request_traces SET created_at = ?').run(new Date().toISOString())
  const filter = {limit:5, category:'ok', search:'trace-', days:1, includeStats:false}
  const first = db.queryRequestTraces(filter)
  const second = db.queryRequestTraces({...filter,...first.next})
  assert.equal(first.items.length, 5)
  assert.equal(second.next, null)
  assert.equal(new Set([...first.items,...second.items].map(x=>x.traceId)).size, 9)
  assert.equal(db.queryRequestTraces({...filter,category:'upstream_error'}).items.length,0)
})
