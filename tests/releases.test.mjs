import test from 'node:test'
import assert from 'node:assert/strict'
import { availableReleases } from '../web/shared/releases.mjs'

test('release channels compare numeric tags and never recommend drafts, malformed tags or downgrades', () => {
  const releases = ['v2.1.0','v2.0.1','v2.10.0-rc.2','v2.10.0-beta.10','v2.10.0-rc.11','v2.9.0','v3.0.0/path','v2.0.0'].map(tag => ({tag}))
  releases.push({tag:'v9.0.0',draft:true},{tag:'v3.0.0',prerelease:true})
  assert.deepEqual(availableReleases(releases,'2.0.1').map(r => r.tag),['v2.9.0','v2.1.0'])
  assert.deepEqual(availableReleases(releases,'2.9.0','beta').map(r => r.tag),['v3.0.0','v2.10.0-rc.11','v2.10.0-rc.2','v2.10.0-beta.10'])
  assert.equal(availableReleases(releases,'2.9.0-rc.2')[0].tag,'v2.9.0')
  assert.deepEqual(availableReleases(releases,'latest'),[])
})
