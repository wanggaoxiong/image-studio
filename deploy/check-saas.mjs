// Read-only preflight: does not connect to the network or open/migrate a tenant database.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deploymentChecks } from '../desktop/lib/operations.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
export function preflight(env, base = root) {
  const { errors, warnings } = deploymentChecks(env)
  if (env.STUDIO_MODE !== 'saas' || env.STUDIO_STRICT_DEPLOY !== '1') errors.push('需要 STUDIO_MODE=saas 和 STUDIO_STRICT_DEPLOY=1')
  const hosts = ['APP_PUBLIC_HOST','OPS_ADMIN_HOST','SHARE_PUBLIC_HOST'].map(k => (env[k] || '').trim().toLowerCase())
  if (new Set(hosts).size !== 3 || hosts.some(h => !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$/.test(h))) {
    errors.push('请配置三个独立域名：APP_PUBLIC_HOST、OPS_ADMIN_HOST、SHARE_PUBLIC_HOST')
  }
  const data = env.DATA_DIR || ''
  if (!path.isAbsolute(data) || !path.isAbsolute(env.CONFIG_PATH || '') || path.dirname(env.CONFIG_PATH) !== path.resolve(data)) {
    errors.push('CONFIG_PATH 须位于持久化数据目录 DATA_DIR 中，二者均用绝对路径')
  } else {
    try {
      if (!fs.statSync(data).isDirectory()) throw Error()
      fs.accessSync(data,fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK)
      if (['.snapshot-incomplete','studio-snapshot.json'].some(f => fs.existsSync(path.join(data,f)))) errors.push('禁止直接使用备份或不完整的恢复目录')
    } catch { errors.push('数据目录不存在或当前运行用户不能读写') }
  }
  const studio = env.STATIC_DIR || path.join(base,'web/dist')
  const ops = env.OPS_STATIC_DIR || path.resolve(studio,'../ops-dist')
  for (const [name, folder, prefix] of [['工作台',studio,'/'],['运营后台',ops,'/ops/']]) {
    try {
      const html = fs.readFileSync(path.join(folder,'index.html'),'utf8')
      const references = Array.from(html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g), m => m[1])
      if (!references.some(s=>s.endsWith('.js')) || references.some(s => !s.startsWith(prefix+'assets/') || s.includes('..') ||
        !fs.statSync(path.join(folder,s.slice(prefix.length))).isFile())) throw Error()
    } catch { errors.push(`${name}入口或静态资源缺失，请核对构建目录`) }
  }
  try {
    const info = JSON.parse(fs.readFileSync(env.BUILD_INFO_PATH || path.join(base,'build-info.json'),'utf8'))
    const pkg = JSON.parse(fs.readFileSync(path.join(base,'package.json'),'utf8'))
    if (!info.version || info.version !== pkg.version || info.licensePreview) errors.push('构建信息与服务版本不匹配，或使用了桌面验收包')
    if (info.version?.includes('-')) warnings.push('预发布版本仅用于预发验收，不是正式发行版')
  } catch { errors.push('缺少有效的构建信息') }
  return { ok: !errors.length, errors, warnings }
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = preflight(process.env)
  console.log(JSON.stringify(result,null,2))
  if (!result.ok) process.exitCode = 1
}
