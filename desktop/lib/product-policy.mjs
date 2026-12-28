// Derive on the trusted side. Never accept client-supplied roles, tiers or capability flags.
export function productPolicy({ mode, license, auth, period, managementHost = true }) {
  const desktop = mode === 'desktop'
  const privateWeb = mode === 'web'
  const cloud = mode === 'saas'
  const ws = auth?.activeWorkspace
  const paid = desktop && license?.status === 'active' && ['pro','enterprise'].includes(license.edition)
  const signedIn = Boolean(auth?.user && !auth.user.mustChangePassword)
  const privateOwner = privateWeb && signedIn && auth.user.role === 'owner'
  const platform = cloud && signedIn && auth.user.isPlatformSuperadmin === true && managementHost
  const workspace = cloud && signedIn && ws?.status === 'active' && Boolean(ws.id)
  const enterprise = privateWeb || (workspace && ws.planTier === 'enterprise') || (paid && license.edition === 'enterprise')
  const edition = enterprise ? 'Enterprise' : desktop ? (paid ? 'Local Pro' : 'Local Free') : cloud ? 'Cloud Pro' : 'Unknown'
  const writable = workspace && period?.status !== 'read_only' && ['owner','admin','creator'].includes(ws.memberRole)
  const manager = writable && ['owner','admin'].includes(ws.memberRole)
  const production = paid || (privateWeb && signedIn && ['owner','admin','creator'].includes(auth.user.role)) ||
    (writable && ['seed','pro','team','enterprise'].includes(ws.planTier))
  return {
    edition, deployment: desktop ? 'Desktop' : privateWeb ? 'Private' : cloud ? 'SaaS' : 'Unknown',
    workspaceId: ws?.id || '',
    ...(workspace ? { planTier: ws.planTier } : {}),
    platform, service: desktop || platform || (privateOwner && managementHost),
    privateMembers: privateWeb && managementHost && signedIn && ['owner','admin'].includes(auth.user.role),
    brand: enterprise && (desktop || privateOwner || (manager && ws.whiteLabelEnabled === true)),
    workspaceAdmin: workspace && ['owner','admin'].includes(ws.memberRole),
    manageMembers: manager,
    sharedByok: manager && ws.allowTenantByok === true,
    sso: enterprise && manager,
    native: paid, batch: production, compare: production,
    ...(desktop ? { licenseStatus: license?.status || 'community', expiresAt: license?.expiresAt || null } : {}),
  }
}

export function requireFeature(allowed, message = '当前版本、部署或角色不支持此操作。') {
  if (allowed !== true) throw Object.assign(new Error(message), { status: 403 })
}

export function checkGeneration(policy, body, route, engine) {
  if (engine === 'native') requireFeature(policy.native, '原生引擎需要有效的本机专业授权。可在服务管理中心停用。')
  if (body.commerceBatch === true) requireFeature(policy.batch, '当前版本不支持电商批量生产。')
  if (route === '/api/images/compare') requireFeature(policy.compare, '当前版本不支持多模型对比。')
  if (Number.parseInt(String(body.n), 10) > 1 || Number(body.n) > 1) {
    requireFeature(policy.batch, '当前版本每次仅支持生成一张图片。')
  }
}

const desktopService = new Set(['activation','local-model','service','service-audit','releases'])
const privateService = new Set(['service','service-audit','overview','ledger.csv','telemetry','upgrade','rollback','releases'])
export function allowAdminRoute(policy, route) {
  const action = route.slice('/api/admin/'.length)
  if (policy.platform) return true // Existing route-specific RBAC still applies.
  if (policy.deployment === 'Desktop') return policy.service && desktopService.has(action)
  if (policy.deployment === 'Private') {
    if (action === 'users' || action.startsWith('users/')) return policy.privateMembers
    return policy.service && (privateService.has(action) || action.startsWith('jobs/'))
  }
  return false
}
