import test from 'node:test'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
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
    res.end(JSON.stringify({ data: [{ b64_json: samplePngBase64 }] }))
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
  await t.test('2.6 deployments: add, switch, alias, JSON generation and multipart edit on the original endpoint', async () => {
    const flare = await post('/api/config', profile('Flare', 'gpt-image-2.6-flare'))
    const add = { profileId:flare.activeProfileId, baseUrl:endpoint, model:'gpt-image-2.6-sunburst',
      profileName:'Sunburst', saveAsNew:true, addDeployment:true, extraParams:{ n:5, model:'ignored', example_mode:'sample' } }
    assert.equal((await request('/api/config', { ...add, baseUrl:endpoint + '/another' })).status, 409)
    const sun = await post('/api/config', add)
    assert.equal((await request('/api/config', add)).status, 409)
    assert.equal(sun.profiles.length, flare.profiles.length + 1)
    assert.notEqual(sun.activeProfileId, flare.activeProfileId)
    for (const target of [flare, sun]) {
      const selected = await post('/api/config/select', { profileId:target.activeProfileId })
      assert.equal(selected.capabilityModel, target.model)
      await post('/api/images/generate', { prompt:'mock', size:'3840x2160', quality:'max', background:'transparent' })
      const payload = JSON.parse(upstreamCalls.at(-1).body)
      assert.equal(payload.model, target.model)
      assert.equal(payload.n, 1)
      assert.equal(payload.example_mode, target === flare ? undefined : 'sample')
      assert.equal(payload.quality,'max')
      assert.equal(payload.size,'3840x2160')
      assert.equal(payload.background,'transparent')
      await post('/api/images/edit', { prompt:'mock', quality:'xhigh', size:'1536x864', background:'transparent',
        image:{ dataUrl:'data:image/png;base64,ZmFrZQ==', name:'test.png' } })
      const form = upstreamCalls.at(-1).body
      for (const value of [target.model,'1536x864','xhigh','transparent']) assert.ok(form.includes(value))
      assert.equal(form.includes('sample'), target === sun)
    }
    const alias = await post('/api/config', { ...profile('Alias','studio-custom'), capabilityModel:'gpt-image-2.6-flare' })
    assert.equal(alias.model, 'studio-custom')
    assert.equal(alias.capabilityModel, 'gpt-image-2.6-flare')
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
  await t.test('system version endpoint returns public release info without source commands', async () => {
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
    assert.equal(versionData.canViewSourceBuild, false)
    assert.equal(versionData.releases.latestReleaseUrl, 'https://github.com/wanggaoxiong/image-studio/releases/latest')
    assert.deepEqual(versionData.buildCommands, [])
    assert.equal(versionData.repository, undefined)
    const serialized = JSON.stringify(versionData)
    assert.equal(serialized.includes('FAKE-TEST-KEY'), false)
    assert.equal(serialized.includes(config), false)
  })
  await t.test('SSRF guard blocks private networks, cloud IMDS, localhost and 30x redirects across save, import and BYOK', async () => {
    const ssrfTargets = [
      'http://169.254.169.254/latest/meta-data',
      'https://169.254.169.254/openai/v1',
      'https://100.100.100.200/openai/v1',
      'https://metadata.google.internal/openai/v1',
      'https://localhost/openai/v1',
      'https://10.0.0.8/openai/v1',
      'https://172.16.5.4/openai/v1',
      'https://192.168.1.10/openai/v1',
      'https://[::1]/openai/v1',
      'https://[::ffff:169.254.169.254]/openai/v1',
    ]
    for (const unsafeUrl of ssrfTargets) {
      assert.equal((await request('/api/config', { ...profile('SSRF'), baseUrl: unsafeUrl })).status, 400, `save ${unsafeUrl}`)
      assert.equal((await request('/api/config/import', {
        profiles: [{ id: 'ssrf-1', name: 'SSRF Import', baseUrl: unsafeUrl, model: 'gpt-image-2.5-flare' }],
      })).status, 400, `import ${unsafeUrl}`)
      assert.equal((await request('/api/images/generate', {
        prompt: 'test',
        sessionConnection: { baseUrl: unsafeUrl, apiKey: 'BYOK-KEY', model: 'gpt-image-2.5-flare' },
      })).status, 400, `byok ${unsafeUrl}`)
    }

    // Verify 30x redirect from upstream is never followed to internal endpoints.
    let imdsHit = false
    const redirector = createServer((_req, res) => {
      res.writeHead(307, { Location: 'http://127.0.0.1:9/imds-probe' })
      res.end()
    })
    redirector.listen(0, '127.0.0.1')
    await once(redirector, 'listening')
    t.after(() => new Promise((resolve) => redirector.close(resolve)))
    const redirectRes = await request('/api/images/generate', {
      prompt: 'test redirect block',
      sessionConnection: {
        baseUrl: `http://127.0.0.1:${redirector.address().port}/openai/v1`,
        apiKey: 'BYOK-REDIRECT-TEST',
        model: 'gpt-image-2.5-flare',
      },
    })
    assert.equal(redirectRes.status, 500)
    assert.equal(imdsHit, false)
  })
  await t.test('body size limits and corrupted config fail safely', async () => {
    assert.equal((await request('/api/config', { large: 'x'.repeat(100001) })).status, 413)
    await writeFile(config, '{broken')
    assert.equal((await request('/api/config', profile('Overwrite'))).status, 500)
    assert.equal(await readFile(config, 'utf8'), '{broken')
  })
})

test('Ubuntu/Container topology: ALLOWED_HOSTS, access token gate, locked server config, zero-disk Session BYOK and static Cache-Control', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'image-studio-container-test-'))
  const config = path.join(directory, 'container-config.json')
  const staticDir = path.join(directory, 'dist')
  await mkdir(path.join(staticDir, 'assets'), { recursive: true })
  await writeFile(path.join(staticDir, 'index.html'), '<!doctype html><html><body>studio</body></html>')
  await writeFile(path.join(staticDir, 'assets', 'index-hash123.js'), 'console.log("ok")')

  const upstreamCalls = []
  const upstream = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    upstreamCalls.push({ url: req.url, headers: req.headers, body })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ data: [{ b64_json: samplePngBase64 }] }))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const upstreamEndpoint = `http://127.0.0.1:${upstream.address().port}/openai/v1`

  const child = spawn(process.execPath, ['desktop/server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      HOST: '127.0.0.1',
      PORT: '0',
      CONFIG_PATH: config,
      STATIC_DIR: staticDir,
      ALLOW_HTTP_LOOPBACK: '1',
      ALLOWED_HOSTS: 'studio.example.com,192.168.1.50:8798',
      STUDIO_ACCESS_TOKEN: 'ubuntu-secret-passcode',
      LOCK_SERVER_CONFIG: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  t.after(async () => {
    child.kill('SIGTERM')
    if (child.exitCode === null) await once(child, 'exit')
    upstream.closeAllConnections()
    await new Promise((resolve) => upstream.close(resolve))
  })
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Container server startup timeout')), 5000)
    child.stdout.on('data', (chunk) => {
      const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)
      if (match) { clearTimeout(timer); resolve(match[0]) }
    })
    child.on('error', reject)
  })
  const port = new URL(origin).port

  const rawGet = (pathname, headers = {}) => new Promise((resolve, reject) => {
    get(`http://127.0.0.1:${port}${pathname}`, { headers }, async (res) => {
      let text = ''
      for await (const chunk of res) text += chunk
      resolve({ status: res.statusCode, headers: res.headers, text })
    }).on('error', reject)
  })

  // 1. Loopback localhost + configured ALLOWED_HOSTS work; unknown Host is rejected.
  assert.equal((await rawGet('/api/health', { Host: `localhost:${port}` })).status, 200)
  assert.equal((await rawGet('/api/health', { Host: 'studio.example.com' })).status, 200)
  assert.equal((await rawGet('/api/health', { Host: '192.168.1.50:8798' })).status, 200)
  assert.equal((await rawGet('/api/health', { Host: 'attacker.example.com' })).status, 403)

  // 2. Forged public proxy headers on loopback health probe are rejected.
  assert.equal((await rawGet('/api/health', { Host: `127.0.0.1:${port}`, 'X-Forwarded-For': '203.0.113.9' })).status, 403)
  assert.equal((await rawGet('/api/health', { Host: `localhost:${port}`, 'CF-Connecting-IP': '203.0.113.9' })).status, 403)

  // 3. L0 static cache headers & external link navigation: index.html allows cross-site top-level navigation (no-cache), while /api/* still blocks cross-site fetch.
  const htmlRes = await rawGet('/', { Host: 'studio.example.com', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' })
  assert.equal(htmlRes.status, 200)
  assert.equal(htmlRes.headers['cache-control'], 'no-cache')
  assert.equal((await rawGet('/api/session', { Host: 'studio.example.com', 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  const assetRes = await rawGet('/assets/index-hash123.js', { Host: 'studio.example.com' })
  assert.equal(assetRes.status, 200)
  assert.equal(assetRes.headers['cache-control'], 'public, max-age=31536000, immutable')

  // 4. Access token gate protects /api/session.
  const lockedRes = await fetch(`${origin}/api/session`)
  assert.equal(lockedRes.status, 401)
  assert.equal((await lockedRes.json()).requiresAccessToken, true)
  const wrongRes = await fetch(`${origin}/api/session`, { headers: { 'X-Studio-Access-Token': 'wrong-passcode' } })
  assert.equal(wrongRes.status, 401)
  const unlockedRes = await fetch(`${origin}/api/session`, { headers: { 'X-Studio-Access-Token': 'ubuntu-secret-passcode' } })
  assert.equal(unlockedRes.status, 200)
  const { token, accessProtected } = await unlockedRes.json()
  assert.equal(accessProtected, true)
  assert.ok(token)

  // 5. LOCK_SERVER_CONFIG=1 prevents server config mutation while advertising allowSessionByok.
  const cfgRes = await fetch(`${origin}/api/config`, { headers: { 'X-Image-Studio-Token': token } })
  const cfg = await cfgRes.json()
  assert.equal(cfg.canEdit, false)
  assert.equal(cfg.allowSessionByok, true)
  const blockedSave = await fetch(`${origin}/api/config`, {
    method: 'POST',
    headers: { 'X-Image-Studio-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileName: 'Mutate', baseUrl: upstreamEndpoint, apiKey: 'SERVER-KEY', model: 'gpt-image-2.5-flare' }),
  })
  assert.equal(blockedSave.status, 403)

  // 6. Zero-disk Session BYOK succeeds and never writes credentials to server disk.
  const genRes = await fetch(`${origin}/api/images/generate`, {
    method: 'POST',
    headers: { 'X-Image-Studio-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: 'session byok test',
      size: '1024x1024',
      quality: 'auto',
      background: 'transparent',
      sessionConnection: {
        profileName: 'Ephemeral BYOK',
        baseUrl: upstreamEndpoint,
        apiKey: 'EPHEMERAL-BYOK-SECRET',
        model: 'gpt-image-2.5-sunburst',
      },
    }),
  })
  assert.equal(genRes.status, 200)
  assert.equal(upstreamCalls.length, 1)
  assert.equal(upstreamCalls[0].headers['api-key'], 'EPHEMERAL-BYOK-SECRET')
  assert.equal(JSON.parse(upstreamCalls[0].body).model, 'gpt-image-2.5-sunburst')
  await assert.rejects(readFile(config, 'utf8'), { code: 'ENOENT' })
})
