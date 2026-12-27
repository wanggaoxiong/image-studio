// Guardian Sidecar Self-Healing Updater for Image Studio (Phase 3).
// Replaces blind Watchtower updates with:
// 1) Internal HMAC-SHA256 authentication + strict anti-proxy-header spoofing rejection;
// 2) Pre-upgrade SQLite WAL checkpoint hook;
// 3) Bounded async job state machine (<100ms HTTP 202 response + polling);
// 4) Multi-round health & version verification after switch;
// 5) Automatic rollback to `prevDigest` on probe failure + persistent `bad_digest` quarantine!

import { availableReleases } from '../web/shared/releases.mjs'
import { createServer, request as httpRequest } from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { signGuardianRequest, verifyGuardianSignature } from '../desktop/lib/guardian-hmac.mjs'

export { signGuardianRequest, verifyGuardianSignature }

function defaultState(initialDigest = 'ghcr.io/wanggaoxiong/image-studio:stable') {
  return {
    currentDigest: initialDigest,
    prevDigest: '',
    lastHealthyAt: new Date().toISOString(),
    badDigests: {}, // { [digest]: { failedAt, reason } }
    history: [],
  }
}

function runCommand(cmd, args, timeoutMs = 120_000, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error(`${cmd} timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    child.stdout.on('data', (d) => { stdout += d })
    child.stderr.on('data', (d) => { stderr += d })
    child.on('error', (err) => { clearTimeout(timer); reject(err) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve({ stdout: stdout.trim(), stderr: stderr.trim() })
      else reject(new Error(`${cmd} ${args.join(' ')} exited ${code}: ${stderr.trim() || stdout.trim()}`))
    })
  })
}

/**
 * Pure-Node Docker Engine HTTP API / `docker-socket-proxy` Switcher (`node:24-bookworm-slim` compatible — 0 `docker` CLI needed!).
 * Connects ONLY to a restricted `docker-socket-proxy` (`DOCKER_API_URL=http://docker-socket-proxy:2375`) or Unix socket (`DOCKER_SOCKET_PATH`),
 * pulls the target image, clones the active container config, keeps the previous container for rollback until health is verified.
 */
export function createDockerApiImageSwitcher({
  dockerApiUrl = process.env.DOCKER_API_URL || '',
  dockerSocketPath = process.env.DOCKER_SOCKET_PATH || '/var/run/docker.sock',
  containerName = process.env.GUARDIAN_TARGET_CONTAINER || 'image-studio',
} = {}) {
  function dockerCall(method, apiPath, bodyObj = null, timeoutMs = 120_000) {
    return new Promise((resolve, reject) => {
      const payload = bodyObj !== null ? JSON.stringify(bodyObj) : ''
      const opts = dockerApiUrl
        ? (() => {
            const u = new URL(apiPath, dockerApiUrl)
            return {
              hostname: u.hostname,
              port: u.port || 2375,
              path: `${u.pathname}${u.search}`,
              method,
            }
          })()
        : {
            socketPath: dockerSocketPath,
            path: apiPath,
            method,
          }

      opts.headers = {
        Host: 'docker',
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
      }

      const req = httpRequest(opts, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          if (res.statusCode >= 200 && res.statusCode < 300) {
            let json = null
            try { json = text ? JSON.parse(text) : {} } catch { json = { raw: text } }
            resolve({ status: res.statusCode, data: json, text })
          } else {
            reject(new Error(`Docker API ${method} ${apiPath} HTTP ${res.statusCode}: ${text.slice(0, 240)}`))
          }
        })
      })
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Docker API ${method} ${apiPath} timed out`))
      })
      req.on('error', reject)
      if (payload) req.write(payload)
      req.end()
    })
  }

  return async function switchContainerViaDockerApi(targetImage) {
    // 1. Pull target image via Docker Engine API
    const pull = await dockerCall('POST', `/images/create?fromImage=${encodeURIComponent(targetImage)}`, null, 180_000)
    for (const line of pull.text.trim().split('\n')) {
      if (!line) continue
      const progress = JSON.parse(line)
      if (progress.error || progress.errorDetail) throw new Error('目标镜像拉取失败，未停止原容器。')
    }

    // 2. Inspect running target container to preserve exact Env, HostConfig, Mounts & Networking
    const inspected = await dockerCall('GET', `/containers/${encodeURIComponent(containerName)}/json`)
    const cur = inspected.data
    const backupName = `${containerName}-prev-guardian`

    // Keep the stopped container until the application, version and SQLite probes pass.
    // A leftover backup may be the only good copy after a crash; never delete it on startup.
    const original = `/containers/${encodeURIComponent(containerName)}`
    const previous = `/containers/${encodeURIComponent(backupName)}`
    const start = () => dockerCall('POST', `${original}/start`)
    const restore = async () => {
      await dockerCall('POST', `${previous}/rename?name=${encodeURIComponent(containerName)}`)
      await start()
    }
    await dockerCall('POST', `${original}/stop?t=10`)
    try { await dockerCall('POST', `${original}/rename?name=${encodeURIComponent(backupName)}`) }
    catch (error) { await start(); throw error }
    let candidateId
    async function rollback() {
      if (candidateId) await dockerCall('DELETE', `/containers/${encodeURIComponent(candidateId)}?force=true`)
      await restore()
    }
    try {
      const networks = Object.fromEntries(Object.entries(cur.NetworkSettings?.Networks || {}).map(([key, info]) =>
        [key, { Aliases: info.Aliases || [containerName] }]))
      const created = await dockerCall('POST', `/containers/create?name=${encodeURIComponent(containerName)}`, {
        ...cur.Config, Image: targetImage, HostConfig: cur.HostConfig, NetworkingConfig: { EndpointsConfig: networks },
      })
      candidateId = created.data.Id || containerName
      await start()
      return {
        switchedTo: targetImage, previousImage: cur.Config.Image,
        driver: dockerApiUrl ? 'docker-socket-proxy' : 'docker-unix-socket', rollback,
        commit: () => dockerCall('DELETE', previous),
      }
    } catch (error) {
      await rollback()
      throw error
    }
  }
}

export function createGuardianController(options = {}) {
  const stateFile = options.stateFile || process.env.GUARDIAN_STATE_FILE || path.resolve(process.cwd(), '.local', 'guardian-state.json')
  const sharedSecret = String(options.sharedSecret ?? process.env.GUARDIAN_SHARED_SECRET ?? '').trim()
  const appBaseUrl = String(options.appBaseUrl || process.env.GUARDIAN_TARGET_URL || 'http://127.0.0.1:8798').replace(/\/+$/, '')
  const repository = options.repository || process.env.BUILD_REPOSITORY || 'wanggaoxiong/image-studio'
  const probeRounds = Number.isFinite(options.probeRounds) ? Math.max(1, options.probeRounds) : 3
  const probeIntervalMs = Number.isFinite(options.probeIntervalMs) ? Math.max(10, options.probeIntervalMs) : 1200
  const fetchImpl = options.fetchFn || globalThis.fetch
  const autoPollRelease = Boolean(options.autoPollRelease ?? (process.env.GUARDIAN_AUTO_POLL_RELEASE === '1'))
  const autoPollIntervalMs = Number(options.autoPollIntervalMs || process.env.GUARDIAN_POLL_INTERVAL_MS || 300_000)

  // Pluggable executor: prefers Docker HTTP API (`DOCKER_API_URL` via docker-socket-proxy) inside slim containers,
  // falls back to host `docker compose` CLI when running directly on Ubuntu host, or custom test switcher.
  const applyImageSwitch = options.applyImageSwitch || (
    (process.env.DOCKER_API_URL || fs.existsSync('/var/run/docker.sock'))
      ? createDockerApiImageSwitcher(options.dockerOptions || {})
      : async (targetImage) => {
          const composeDir = options.composeDir || process.cwd()
          await runCommand('docker', ['pull', targetImage], 180_000)
          await runCommand('docker', ['compose', 'up', '-d', '--no-deps', '--no-build', 'image-studio'], 60_000, { cwd: composeDir, env: { ...process.env, IMAGE_STUDIO_IMAGE: targetImage } })
          return { switchedTo: targetImage, composeDir }
        }
  )

  const initialImage = options.initialDigest || process.env.GUARDIAN_INITIAL_IMAGE || undefined
  function loadState() {
    try {
      return { ...defaultState(initialImage), ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) }
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Guardian 状态不可读，请检查持久卷。')
      return defaultState(initialImage)
    }
  }

  function saveState(next) {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true, mode: 0o700 })
    const tmp = `${stateFile}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, stateFile)
    return next
  }

  let state = loadState()
  const jobs = new Map()
  let activeJobId = null
  let releaseCache = { fetchedAt: 0, payload: null }

  async function runHealthProbes(target) {
    const expected = target?.match(/:v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/)?.[1]
    for (let i = 0; i < probeRounds; i += 1) {
      try {
        const res = await fetchImpl(`${appBaseUrl}/api/health?deep=1`, {
          headers: {
            'X-Guardian-Internal': '1',
            ...(sharedSecret ? { 'X-Guardian-Probe-Mac': sha256Short(sharedSecret) } : {}),
          },
          signal: AbortSignal.timeout(3500),
        })
        if (res.ok) {
          const data = await res.json().catch(() => ({}))
          if (data.ok === true && data.dbHealthy === true && (!expected || String(data.version).replace(/^v/, '') === expected)) {
            return { healthy: true, round: i + 1, version: data.version || '' }
          }
        }
      } catch {
        // Retry next probe round
      }
      if (i < probeRounds - 1) {
        await new Promise((r) => setTimeout(r, probeIntervalMs))
      }
    }
    return { healthy: false }
  }

  function sha256Short(val) {
    return crypto.createHash('sha256').update(String(val)).digest('hex').slice(0, 16)
  }

  async function checkpoint(resume = false) {
    if (!sharedSecret) {
      throw new Error('缺少升级检查配置。')
    }
    const ts = String(Date.now())
    const body = resume ? '{"resume":true}' : '{}'
    const sig = signGuardianRequest(sharedSecret, ts, 'POST', '/api/internal/checkpoint', body)
    const res = await fetchImpl(`${appBaseUrl}/api/internal/checkpoint`, {
      method: 'POST', body, signal: AbortSignal.timeout(20_000),
      headers: { 'Content-Type': 'application/json', 'X-Guardian-Timestamp': ts, 'X-Guardian-Signature': sig },
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || data.ok !== true) throw new Error(data.reason === 'IN_FLIGHT'
      ? '仍有任务、写入或预留，未切换镜像。' : '升级前检查未通过，未切换镜像。')
  }

  async function checkLatestReleases({ force = false } = {}) {
    if (!force && releaseCache.payload && Date.now() - releaseCache.fetchedAt < 300_000) {
      return releaseCache.payload
    }
    try {
      const res = await fetchImpl(`https://api.github.com/repos/${repository}/releases?per_page=100`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Image-Studio-Guardian/1.0' },
        signal: AbortSignal.timeout(6000),
      })
      if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`)
      const items = await res.json()
      const releases = (Array.isArray(items) ? items : []).filter(rel => !rel.draft).map((rel) => ({
        tag: rel.tag_name,
        name: rel.name || rel.tag_name,
        prerelease: Boolean(rel.prerelease),
        publishedAt: rel.published_at,
        htmlUrl: rel.html_url,
        bodyExcerpt: String(rel.body || '').slice(0, 600),
        suggestedImage: `ghcr.io/${repository}:${rel.tag_name}`,
        quarantined: Boolean(state.badDigests[`ghcr.io/${repository}:${rel.tag_name}`]),
      }))
      releaseCache = { fetchedAt: Date.now(), payload: { ok: true, repository, releases, checkedAt: new Date().toISOString() } }
      return releaseCache.payload
    } catch (error) {
      return {
        ok: false,
        repository,
        releases: [],
        error: error.message || '无法连接 GitHub Releases',
        checkedAt: new Date().toISOString(),
      }
    }
  }

  function startTransitionJob(action, targetDigest, { clearQuarantine = false } = {}) {
    if (activeJobId) {
      throw Object.assign(new Error(`已有升级/回滚任务正在执行 (${activeJobId})。`), { status: 409 })
    }
    if (process.env.GUARDIAN_UPGRADES_ENABLED === '0') {
      throw Object.assign(new Error('当前部署未启用镜像切换，请由宿主机执行升级。'), { status: 409 })
    }
    const cleanTarget = String(targetDigest || '').trim()
    if (!cleanTarget) {
      throw Object.assign(new Error('目标镜像标签或 Digest 不能为空。'), { status: 400 })
    }
    if (clearQuarantine && state.badDigests[cleanTarget]) {
      delete state.badDigests[cleanTarget]
      saveState(state)
    }
    if (state.badDigests[cleanTarget]) {
      throw Object.assign(
        new Error(`目标镜像 (${cleanTarget}) 位于故障隔离黑名单 (bad_digest)：${state.badDigests[cleanTarget].reason}。请发布新版本或显式解除隔离。`),
        { status: 400 },
      )
    }

    const jobId = `grd_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`
    const job = {
      id: jobId,
      action,
      targetDigest: cleanTarget,
      previousDigest: state.currentDigest,
      status: 'running', // running | succeeded | rolled_back | failed
      stage: 'checkpointing',
      logs: [`[${new Date().toISOString()}] 启动 ${action}: ${state.currentDigest} -> ${cleanTarget}`],
      startedAt: new Date().toISOString(),
      finishedAt: null,
    }

    // Store the transition before touching the app; on sidecar restart do not auto-repeat it.
    state = saveState({ ...state, pending: { id: jobId, action, from: state.currentDigest, to: cleanTarget, startedAt: job.startedAt } })
    jobs.set(jobId, job)
    if (jobs.size > 100) jobs.delete(jobs.keys().next().value)
    activeJobId = jobId
    ;(async () => {
      let transition, switched = false
      let previous = state.currentDigest
      try {
        await checkpoint()
        job.stage = 'switching'
        job.logs.push('检查点通过，切换镜像…')
        transition = await applyImageSwitch(cleanTarget)
        switched = true
        previous = transition?.previousImage || previous
        job.previousDigest = previous
        job.stage = 'probing'
        const probe = await runHealthProbes(cleanTarget)
        if (!probe.healthy) throw new Error('目标版本或数据库探活未通过')
        job.verifiedVersion = probe.version
        job.status = 'succeeded'
        job.stage = 'verified'
        state = { ...state, prevDigest: previous !== cleanTarget ? previous : state.prevDigest,
          currentDigest: cleanTarget, lastHealthyAt: new Date().toISOString() }
        job.logs.push(`已验证 ${cleanTarget}，运行版本 ${probe.version}。`)
      } catch (error) {
        job.logs.push(error.message)
        // Keep the job non-terminal until rollback and post-rollback probes finish.
        job.stage = switched ? 'unverified' : job.stage === 'checkpointing' ? 'preflight_failed' : 'switch_failed'
        if (switched) {
          state.badDigests[cleanTarget] = { failedAt: new Date().toISOString(), reason: error.message }
          if (transition?.rollback || previous && previous !== cleanTarget) {
            try {
              job.stage = 'rolling_back'
              if (transition?.rollback) await transition.rollback()
              else await applyImageSwitch(previous)
              const health = await runHealthProbes(previous)
              if (health.healthy) {
                job.status = 'rolled_back'; job.stage = 'recovered'
                state.currentDigest = previous
                state.lastHealthyAt = new Date().toISOString()
                job.logs.push(`已恢复并验证 ${previous}。`)
              } else {
                job.stage = 'rollback_unverified'
                job.logs.push('回滚后未通过探活，需人工检查。')
              }
            } catch (rollbackError) { job.stage = 'rollback_failed'; job.logs.push(rollbackError.message) }
          }
        } else if (job.stage === 'switch_failed') {
          await checkpoint(true).catch(() => job.logs.push('无法提前解除维护，请人工确认。'))
        }
      } finally {
        if (job.status === 'running') job.status = 'failed'
        job.finishedAt = new Date().toISOString()
        const entry = { at: job.finishedAt, action, from: previous, to: cleanTarget, outcome: job.status, stage: job.stage, verifiedVersion: job.verifiedVersion }
        const degraded = ['rollback_unverified','rollback_failed','unverified','switch_failed'].includes(job.stage)
        state = saveState({ ...state, pending: null, manualReview: degraded || (state.manualReview && job.stage === 'preflight_failed'),
          lastJob: job, history: [entry, ...(state.history || []).slice(0, 29)] })
        if (job.status === 'succeeded' && transition?.commit) {
          try { await transition.commit() } catch { job.logs.push('上版容器未清理，下次升级前请核实。') }
        }
        activeJobId = null
      }
    })().catch(() => {
      job.status = 'failed'; job.stage = 'state_write_failed'; state.manualReview = true; activeJobId = null
      job.logs.push('升级状态无法持久化，请人工核对。')
    })

    return job
  }

  async function pollAndAutoUpgradeOnce() {
    if (activeJobId) return { skipped: 'busy' }
    const rel = await checkLatestReleases({ force: true })
    if (!rel.ok || !rel.releases?.length) return { skipped: 'no_releases' }
    const installed = state.currentDigest.split(':').at(-1)
    const [latest] = availableReleases(rel.releases, installed)
    if (!latest?.suggestedImage) return { skipped: 'no_verified_upgrade' }
    // Never re-enter a quarantined broken digest (prevents Watchtower-style infinite crash loop!)
    if (state.badDigests[latest.suggestedImage]) return { skipped: 'quarantined_bad_digest', digest: latest.suggestedImage }
    if (state.pending || state.manualReview) return { skipped: 'manual_review' }
    const job = startTransitionJob('auto-upgrade', latest.suggestedImage)
    return { triggered: true, jobId: job.id, targetDigest: latest.suggestedImage }
  }

  let pollTimer = null
  if (autoPollRelease) {
    pollTimer = setInterval(() => { pollAndAutoUpgradeOnce().catch(() => {}) }, Math.max(15_000, autoPollIntervalMs))
    pollTimer.unref?.()
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  function getStatus() {
    return {
      upgradesEnabled: process.env.GUARDIAN_UPGRADES_ENABLED !== '0',
      manualReview: Boolean(state.manualReview || state.pending && !activeJobId),
      interrupted: !activeJobId ? state.pending || null : null,
      lastJob: state.lastJob || null,
      currentDigest: state.currentDigest,
      prevDigest: state.prevDigest,
      lastHealthyAt: state.lastHealthyAt,
      autoPollRelease,
      badDigests: state.badDigests,
      history: (state.history || []).slice(0, 15),
      activeJob: activeJobId ? jobs.get(activeJobId) : null,
    }
  }

  function getJob(jobId) {
    return jobs.get(String(jobId || '').trim()) || (state.lastJob?.id === jobId ? state.lastJob : null)
  }

  return {
    getStatus,
    getJob,
    checkLatestReleases,
    pollAndAutoUpgradeOnce,
    stopPolling,
    startUpgrade: (targetDigest, opts) => startTransitionJob('upgrade', targetDigest, opts),
    startRollback: (opts) => {
      if (!state.prevDigest) {
        throw Object.assign(new Error('尚无上一版本健康镜像记录 (prevDigest)，无法执行回滚。'), { status: 400 })
      }
      return startTransitionJob('rollback', state.prevDigest, opts)
    },
  }
}

export function createGuardianHttpServer(options = {}) {
  const secret = String(options.sharedSecret ?? process.env.GUARDIAN_SHARED_SECRET ?? '').trim()
  const controller = createGuardianController({ ...options, sharedSecret: secret })

  const send = (res, status, payload) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(payload))
  }

  const server = createServer(async (req, res) => {
    // Reject any request carrying public reverse-proxy forwarding headers (internal-only sidecar!).
    if (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers.forwarded) {
      send(res, 403, { error: 'Guardian Sidecar 拒绝包含公网代理转发头的请求。' })
      return
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (req.method === 'GET' && url.pathname === '/healthz') {
      send(res, 200, { ok: true, currentDigest: controller.getStatus().currentDigest })
      return
    }

    let rawBody = ''
    for await (const chunk of req) {
      rawBody += chunk
      if (rawBody.length > 65536) { send(res, 413, { error: 'Payload too large' }); return }
    }

    if (!verifyGuardianSignature(secret, req.headers['x-guardian-timestamp'], req.headers['x-guardian-signature'], req.method, url.pathname, rawBody)) {
      send(res, 401, { error: 'Guardian HMAC 签名校验未通过。' })
      return
    }

    try {
      if (req.method === 'GET' && url.pathname === '/internal/status') {
        send(res, 200, controller.getStatus()); return
      }
      if (req.method === 'GET' && url.pathname === '/internal/releases') {
        const force = url.searchParams.get('force') === '1'
        send(res, 200, await controller.checkLatestReleases({ force })); return
      }
      if (req.method === 'GET' && url.pathname.startsWith('/internal/jobs/')) {
        const jobId = decodeURIComponent(url.pathname.slice('/internal/jobs/'.length))
        const job = controller.getJob(jobId)
        if (!job) { send(res, 404, { error: '未找到对应升级任务。' }); return }
        send(res, 200, job); return
      }
      if (req.method === 'POST' && url.pathname === '/internal/upgrade') {
        const body = JSON.parse(rawBody || '{}')
        const job = controller.startUpgrade(body.targetDigest, { clearQuarantine: Boolean(body.clearQuarantine) })
        send(res, 202, job); return
      }
      if (req.method === 'POST' && url.pathname === '/internal/rollback') {
        const job = controller.startRollback()
        send(res, 202, job); return
      }
      send(res, 404, { error: 'Unknown guardian endpoint' })
    } catch (error) {
      send(res, error.status || 500, { error: error.message || 'Sidecar internal error' })
    }
  })

  return { server, controller }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = process.env.GUARDIAN_HOST || '127.0.0.1'
  const port = Number(process.env.GUARDIAN_PORT || 8799)
  const { server } = createGuardianHttpServer()
  server.listen(port, host, () => {
    console.log(`[guardian-sidecar] Ready on http://${host}:${server.address().port}`)
  })
}
