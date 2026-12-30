import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveIntermediateVersions, unarchiveVersion } from '../web/shared/version-lifecycle.mjs'
import { followJob } from '../web/src/jobRecovery.mjs'

test('archive protects concurrent branch leaves, approved milestones and active selection', () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({
    id,
    createdAt: `2026-12-0${i + 1}`,
    parentResultId: [null, 'a', 'b', 'c', 'b', 'e'][i],
    starred: i === 0,
  }))
  const result = archiveIntermediateVersions(rows, {}, ['c'])
  assert.deepEqual(
    result.entries.filter((r) => r.archived).map((r) => r.id),
    ['b', 'e'],
  )
  assert.equal(archiveIntermediateVersions(result.entries, {}, ['c']).archivedCount, 0)
  assert.equal(unarchiveVersion(result.entries[1]).archived, false)
  assert.equal(unarchiveVersion({ archived: true }).archived, true)
})
test('config errors distinguish unavailable studio from API response, retry reacquires session', async (t) => {
  const { apiFetch } = await import('../web/src/api.js?safety')
  let n = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (++n === 1 || n === 3) throw new TypeError('Failed to fetch')
    if (url === '/api/session') return Response.json({ token: 'ok' })
    return Response.json({ error: '鉴权未通过' }, { status: 400 })
  })
  for (let i = 0; i < 2; i++) await assert.rejects(apiFetch('/api/config/test'), { code: 'STUDIO_UNREACHABLE' })
  assert.equal((await (await apiFetch('/api/config/test')).json()).error, '鉴权未通过')
  assert.equal(n, 5)
})
test('never import a mismatched receipt on read-only job recovery', async () => {
  for (const job of [
    { jobId: 'other', result: {} },
    { jobId: 'expected', result: { jobId: 'other' } },
  ]) {
    await assert.rejects(
      followJob({
        jobId: 'expected',
        key: 'a',
        wait: async () => {},
        read: async () => ({ ...job, status: 'succeeded' }),
      }),
      { code: 'JOB_UNCONFIRMED' },
    )
  }
})
