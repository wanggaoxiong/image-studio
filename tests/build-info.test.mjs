import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectBuildInfo, writeBuildInfo } from '../scripts/generate-build-info.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('collectBuildInfo captures repository metadata and Image Studio brand identity', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const info = collectBuildInfo(root)
  assert.equal(info.name, 'image-studio')
  assert.equal(info.productName, 'Image Studio')
  assert.equal(info.version, pkg.version)
  assert.equal(info.repository, 'wanggaoxiong/image-studio')
  if (fs.existsSync(path.join(root, '.git')) || process.env.BUILD_GIT_COMMIT_SHA || process.env.GITHUB_SHA) {
    assert.match(info.gitCommitSha, /^[a-f0-9]{40}$/)
  } else {
    assert.equal(info.gitCommitSha, '', 'source bundles must not invent a Git revision')
  }
  assert.equal(info.gitShortSha, info.gitCommitSha.slice(0, 7))
  assert.ok(Number.isFinite(Date.parse(info.buildTime)))
})

test('collectBuildInfo degrades gracefully without .git (minimal source bundle build)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-studio-build-info-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'image-studio',
    version: '1.5.0',
    build: { productName: 'Image Studio' },
  }))
  const { path: written, info } = writeBuildInfo(dir, { env: {} })
  assert.equal(fs.existsSync(written), true)
  assert.equal(info.name, 'image-studio')
  assert.equal(info.version, '1.5.0')
  assert.equal(info.gitTag, '')
  assert.equal(info.gitCommitSha, '')
  assert.equal(info.gitShortSha, '')
  assert.equal(info.branch, '')
  assert.equal(info.channel, 'dev')
  assert.equal(info.repository, 'wanggaoxiong/image-studio')
})

test('collectBuildInfo infers release and prerelease channels from tag overrides', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-studio-build-channel-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'image-studio', version: '1.6.0' }))
  const rel = collectBuildInfo(dir, {
    useGit: false,
    env: { BUILD_GIT_TAG: 'v1.6.0', GITHUB_SHA: '0123456789abcdef0123456789abcdef01234567' },
  })
  assert.equal(rel.channel, 'release')
  assert.equal(rel.gitTag, 'v1.6.0')
  assert.equal(rel.gitShortSha, '0123456')

  const pre = collectBuildInfo(dir, {
    useGit: false,
    env: { BUILD_GIT_TAG: 'v1.6.0-rc.1' },
  })
  assert.equal(pre.channel, 'prerelease')
})
