import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, symlink } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer, get } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
test('isolated API integration (no real cloud requests)', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'image-new-api-test-'))
  const config = path.join(directory, 'config.json')
  const buildInfoFile = path.join(directory, 'build-info.json')
  await writeFile(buildInfoFile, JSON.stringify({
    name: 'image-studio',
    productName: 'Image Studio',
    version: '1.5.0',
    gitTag: 'v1.5.0',
    gitCommitSha: '0123456789abcdef0123456789abcdef01234567',
    gitShortSha: '0123456',
    branch: 'main',
    buildTime: '2026-12-06T08:00:00.000Z',
    channel: 'release',
    repository: 'wanggaoxiong/image-studio',
  }))
  const staticDir = path.join(directory, 'dist')
  await mkdir(staticDir)
  await mkdir(path.join(directory, 'dist-private'))
  await writeFile(path.join(staticDir, 'index.html'), '<html>test</html>')
  await writeFile(path.join(directory, 'dist-private/probe'), 'not public')
  if (process.platform !== 'win32') await symlink(path.join(directory, 'dist-private/probe'), path.join(staticDir, 'linked'))
  const upstreamCalls = []
  const upstream = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    upstreamCalls.push({ url: req.url, headers: req.headers, body })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ data: [{ b64_json: 'ZmFrZQ==' }] }))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const endpoint = `http://127.0.0.1:${upstream.address().port}/openai/v1`
  const child = spawn(process.execPath, ['desktop/server.mjs'], {
    cwd: root, env: { PATH: process.env.PATH, HOST: '127.0.0.1', PORT: '0',
      CONFIG_PATH: config, BUILD_INFO_PATH: buildInfoFile, STATIC_DIR: staticDir, ALLOW_HTTP_LOOPBACK: '1', MAX_BODY_BYTES: '100000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  t.after(async () => {
    child.kill('SIGTERM')
    if (child.exitCode === null) await once(child, 'exit')
    upstream.closeAllConnections()
    await new Promise((resolve) => upstream.close(resolve))
  })
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timeout')), 5000)
    child.stdout.on('data', (chunk) => {
      const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)
      if (match) { clearTimeout(timer); resolve(match[0]) }
    })
    child.on('error', reject)
  })
  const token = (await (await fetch(`${origin}/api/session`)).json()).token
  const request = (route, body, extra = {}) => fetch(origin + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'X-Image-New-Token': token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const post = async (route, body) => {
    const response = await request(route, body)
    const result = await response.json()
    assert.equal(response.status, 200, JSON.stringify(result))
    return result
  }
  const profile = (name, model = 'gpt-image-2.5-flare') => ({
    profileName: name, model, apiKey: 'FAKE-TEST-KEY', baseUrl: endpoint,
  })
  await t.test('auth, Origin, Host and cross-site bootstrap protection', async () => {
    assert.equal((await fetch(`${origin}/api/config/export`)).status, 401)
    const cross = await request('/api/config/export', undefined, { Origin: 'https://untrusted.example' })
    assert.equal(cross.status, 403)
    assert.equal(cross.headers.get('access-control-allow-origin'), null)
    assert.equal((await fetch(`${origin}/api/session`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403)
    const spoofedHostStatus = await new Promise((resolve, reject) => {
      get(`${origin}/api/session`, { headers: { Host: 'untrusted.example' } }, (response) => {
        response.resume()
        resolve(response.statusCode)
      }).on('error', reject)
    })
    assert.equal(spoofedHostStatus, 403)
  })
  await t.test('static boundaries cover encoded traversal and symlinks', async () => {
    assert.equal((await fetch(`${origin}/..%2fdist-private/probe`)).status, 403)
    if (process.platform !== 'win32') assert.equal((await fetch(`${origin}/linked`)).status, 403)
    assert.equal((await fetch(origin)).status, 200)
  })
  let a, b, c
  await t.test('profile create, inactive deletion and secret-free export', async () => {
    a = await post('/api/config', profile('A'))
    b = await post('/api/config', profile('B'))
    c = await post('/api/config', profile('C'))
    await post('/api/config/select', { profileId: b.activeProfileId })
    const deleted = await post('/api/config/delete', { profileId: c.activeProfileId })
    assert.equal(deleted.activeProfileId, b.activeProfileId)
    const exported = await (await request('/api/config/export')).json()
    assert.equal(exported.profiles.every((p) => p.apiKey === ''), true)
    assert.equal(JSON.stringify(exported).includes('FAKE-TEST-KEY'), false)
  })
  await t.test('imports map active IDs and deduplicate matching entries', async () => {
    const imported = await post('/api/config/import', {
      activeProfileId: 'external-a',
      profiles: [
        { ...profile('Imported A'), id: 'external-a' },
        { ...profile('Imported B'), id: 'external-b' },
        { ...profile('Imported A'), id: 'duplicate-a' },
      ],
    })
    assert.equal(imported.activeProfileName, 'Imported A')
    assert.equal(imported.profiles.filter((p) => p.name === 'Imported A').length, 1)
  })
  await t.test('generation and multipart edit preserve 2.5 settings, aliases and PNG', async () => {
    for (const model of ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst']) {
      await post('/api/config', { ...profile(model), model: 'custom-deployment', capabilityModel: model, saveAsNew: true })
      await post('/api/images/generate', { prompt: 'test', size: '3840x2160', quality: 'max', background: 'transparent' })
      const json = JSON.parse(upstreamCalls.at(-1).body)
      assert.equal(json.model, 'custom-deployment')
      assert.equal(json.size, '3840x2160')
      assert.equal(json.quality, 'max')
      assert.equal(json.background, 'transparent')
      assert.equal(json.output_format, 'png')
      await post('/api/images/edit', { prompt: 'test', size: '1536x864', quality: 'xhigh', background: 'transparent',
        image: { dataUrl: 'data:image/png;base64,ZmFrZQ==', name: 'test.png' } })
      const multipart = upstreamCalls.at(-1).body
      for (const value of ['custom-deployment', 'xhigh', 'transparent', '1536x864']) assert.ok(multipart.includes(value))
      assert.equal(multipart.includes('input_fidelity'), false)
    }
  })
  await t.test('invalid output options are rejected before contacting upstream', async () => {
    const before = upstreamCalls.length
    for (const size of ['3840x3840', '1025x1024', '3840x1024', '256x256']) {
      assert.equal((await request('/api/images/generate', { size, prompt: 'test' })).status, 400)
    }
    await post('/api/config', profile('Legacy', 'gpt-image-2'))
    assert.equal((await request('/api/images/generate', { background: 'transparent', prompt: 'test' })).status, 400)
    assert.equal((await request('/api/images/generate', { quality: 'max', prompt: 'test' })).status, 400)
    assert.equal(upstreamCalls.length, before)
  })
  await t.test('recognized deployment IDs override stale manual capabilities', async () => {
    const saved = await post('/api/config', {
      ...profile('Auto detected', ' gpt-image-2 '),
      capabilityModel: 'gpt-image-2.5-sunburst',
    })
    assert.equal(saved.model, 'gpt-image-2')
    assert.equal(saved.capabilityModel, 'gpt-image-2')
    assert.equal((await request('/api/images/generate', { background: 'transparent', prompt: 'test' })).status, 400)
  })
  await t.test('form download requires a valid token and keeps binary content', async () => {
    const form = new URLSearchParams({ filename: 'test.png', mimeType: 'image/png', base64Data: 'ZmFrZQ==', sessionToken: token })
    const response = await fetch(`${origin}/api/download-file`, { method: 'POST', body: form })
    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'fake')
    form.delete('sessionToken')
    assert.equal((await fetch(`${origin}/api/download-file`, { method: 'POST', body: form })).status, 401)
  })
  await t.test('system version endpoint returns build metadata, release links and commands without secrets', async () => {
    assert.equal((await fetch(`${origin}/api/system/version`)).status, 401)
    const cross = await fetch(`${origin}/api/system/version`, {
      headers: { 'X-Image-Studio-Token': token, Origin: 'https://untrusted.example' },
    })
    assert.equal(cross.status, 403)
    const response = await fetch(`${origin}/api/system/version`, {
      headers: { 'X-Image-Studio-Token': token },
    })
    assert.equal(response.status, 200)
    const versionData = await response.json()
    assert.equal(versionData.name, 'image-studio')
    assert.equal(versionData.productName, 'Image Studio')
    assert.equal(versionData.version, '1.5.0')
    assert.equal(versionData.gitTag, 'v1.5.0')
    assert.equal(versionData.gitShortSha, '0123456')
    assert.equal(versionData.repository, 'wanggaoxiong/image-studio')
    assert.equal(versionData.releases.latestReleaseUrl, 'https://github.com/wanggaoxiong/image-studio/releases/latest')
    assert.deepEqual(
      versionData.buildCommands.map((item) => item.id),
      ['mac-arm64', 'mac-x64', 'win-x64', 'win-arm64', 'ubuntu-selfhost'],
    )
    const serialized = JSON.stringify(versionData)
    assert.equal(serialized.includes('FAKE-TEST-KEY'), false)
    assert.equal(serialized.includes(config), false)
  })
  await t.test('body size limits and corrupted config fail safely', async () => {
    assert.equal((await request('/api/config', { large: 'x'.repeat(100001) })).status, 413)
    await writeFile(config, '{broken')
    assert.equal((await request('/api/config', profile('Overwrite'))).status, 500)
    assert.equal(await readFile(config, 'utf8'), '{broken')
  })
})
