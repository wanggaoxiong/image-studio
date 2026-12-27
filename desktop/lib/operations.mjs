// Report configuration names and counts only. Never include settings or customer data.
export function deploymentChecks(env) {
  const errors = [], warnings = []
  const get = key => String(env[key] || '').trim()
  const saas = get('STUDIO_MODE') === 'saas'
  if (get('STUDIO_ENTERPRISE_IMAGES_URL')) {
    if (get('IMAGE_STUDIO_MASTER_KEY').length < 32 || !get('DATA_DIR')) errors.push('企业部署需要主密钥及持久化数据目录')
    if (get('STUDIO_MODE') !== 'web' || get('SEED_DEMO_DATA') === '1' || get('STUDIO_OTP_DEV_SANDBOX') === '1') errors.push('企业网关仅允许正式 web 模式')
  }
  if (get('DATABASE_URL')) errors.push('当前版本仅连接 SQLite，不能通过 DATABASE_URL 切换数据库')
  if (saas) {
    if (get('IMAGE_STUDIO_MASTER_KEY').length < 32) errors.push('请配置至少 32 字符的独立 IMAGE_STUDIO_MASTER_KEY')
    if (get('STUDIO_OTP_DEV_SANDBOX') === '1' || get('SEED_DEMO_DATA') === '1') errors.push('正式环境须停用测试验证码和演示数据')
    if (!get('OTP_WEBHOOK_URL')) warnings.push('请在控制台确认验证码投递渠道可用')
    if (!get('PAYMENT_WEBHOOK_SECRET')) warnings.push('未配置自动充值回调')
    const paymentKey = get('PAYMENT_WEBHOOK_SECRET')
    if (paymentKey && (paymentKey.length < 32 || [get('IMAGE_STUDIO_MASTER_KEY'),get('GUARDIAN_SHARED_SECRET')].includes(paymentKey))) errors.push('支付回调需独立的至少 32 字符密钥')
    if (!get('DATA_DIR')) errors.push('请指定挂载持久卷的 DATA_DIR')
    if (get('ALLOWED_HOSTS').split(',').some(host => host.trim() === '*')) errors.push('请明确列出允许访问的主机名')
  }
  if (get('TRUST_CLOUDFLARE_TUNNEL') === '1') {
    const hosts = ['APP_PUBLIC_HOST','SHARE_PUBLIC_HOST','OPS_ADMIN_HOST'].map(k => get(k).toLowerCase())
    if (new Set(hosts).size !== 3 || hosts.some(host => !/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(host))) {
      errors.push('请分别设置不同的工作台、分享和运营域名（不含协议和路径）')
    }
  }
  if (get('GUARDIAN_SIDECAR_URL') && (get('GUARDIAN_SHARED_SECRET').length < 32 || get('GUARDIAN_SHARED_SECRET') === get('IMAGE_STUDIO_MASTER_KEY'))) {
    errors.push('Guardian 需要独立的至少 32 字符共享密钥')
  }
  const storage = ['ENDPOINT','BUCKET','ACCESS_KEY_ID','SECRET_ACCESS_KEY'].map(k => get(`R2_${k}`) || get(`S3_${k}`))
  if (storage.some(Boolean) && (!storage.every(Boolean) || !storage[0].startsWith('https://'))) {
    errors.push('对象存储参数不完整或未使用 HTTPS，不应静默退回本地盘')
  } else if (!storage[0]) warnings.push('仅本机存储，请同时备份 SQLite 和 blobs 目录')
  return { ok: !errors.length, errors, warnings }
}

export function operationSummary(db, now = Date.now()) {
  const since = new Date(now - 86400_000).toISOString()
  const jobs = db.prepare(`SELECT
    count(*) FILTER (WHERE status IN ('running','queued')) activeJobs,
    count(*) FILTER (WHERE error_code = 'RECONCILIATION_REQUIRED') needsReview,
    count(*) FILTER (WHERE finished_at >= ? AND error_code = 'CANCELLED') stopped,
    count(*) FILTER (WHERE finished_at >= ? AND status = 'failed' AND error_code != 'CANCELLED') failed
    FROM generation_jobs`).get(since, since)
  const ledger = db.prepare(`SELECT
    count(*) FILTER (WHERE status = 'reserved') reservations,
    count(*) FILTER (WHERE status = 'reserved' AND created_at < ?) staleReservations,
    count(*) FILTER (WHERE status = 'settled' AND settled_at >= ? AND image_count < requested_image_count) partial,
    coalesce(sum(billable_image_count) FILTER (WHERE status = 'settled' AND settled_at >= ?),0) billedImages
    FROM usage_ledger`).get(new Date(now - 900_000).toISOString(), since, since)
  return { ...jobs, ...ledger, schema: db.prepare('SELECT max(version) v FROM schema_migrations').get().v }
}

export function prepareUpgrade(studioDb, pendingWrites) {
  const { activeJobs, reservations } = operationSummary(studioDb.coreDb)
  if (pendingWrites || activeJobs || reservations) return { ok: false, reason: 'IN_FLIGHT' }
  const check = studioDb.checkpointAll()
  return check.ok ? { ok: true } : { ok: false, reason: 'CHECKPOINT_FAILED' }
}

// Stop admission first. HTTP completion alone doesn't cover detached 202 jobs.
export function createLifecycle({ pending, checkpoint, close, exit, timeoutMs = 30_000 }) {
  let paused = false, stopping = false
  function shutdown() {
    if (stopping) return
    stopping = true
    const deadline = Date.now() + timeoutMs
    let closed = false
    close(() => { closed = true })
    function check() {
      if (closed && !pending()) {
        try { return exit(checkpoint().ok ? 0 : 1) } catch { return exit(1) }
      }
      if (Date.now() >= deadline) return exit(1)
      setTimeout(check, 100)
    }
    check()
  }
  return {
    shutdown, pause(value) { paused = value },
    get accepting() { return !paused && !stopping },
    get state() { return stopping ? 'stopping' : !paused ? 'running' : pending() ? 'draining' : 'paused' },
  }
}
