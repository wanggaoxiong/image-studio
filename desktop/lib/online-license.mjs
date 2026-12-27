import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { openSecret, sealSecret } from './secret-vault.mjs'

export function effectiveLicense(local, lease, now = Date.now()) {
  if (!lease || lease.until <= now || (lease.expiresAt && Date.parse(lease.expiresAt) <= now) ||
      (local.status === 'active' && (local.edition === 'enterprise' || lease.edition === 'pro'))) return local
  return { edition:lease.edition, expiresAt:lease.expiresAt, status:'active', online:true }
}

export function onlineClient({ root, origin, notify, fetcher = fetch }) {
  const url = new URL(origin)
  if (origin !== url.origin || !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))) throw Error('激活服务地址无效')
  const file = path.join(root,'studio-seat.enc')
  const vault = {keyDir:root}
  let lease = null, busy = false
  function update(next) { lease = next; notify?.(next) }
  function state() {
    return { linked:fs.existsSync(file), deviceId:lease?.deviceId, origin, active:Boolean(effectiveLicense({},lease).online) }
  }
  async function request(action, code) {
    if (busy) throw Object.assign(Error('请稍后再试'),{status:409})
    if (!['activate','refresh','release'].includes(action)) throw Object.assign(Error('设备操作无效'),{status:400})
    busy = true
    try {
      if (action === 'activate') {
        if (fs.existsSync(file)) throw Object.assign(Error('请先解绑当前设备'),{status:409})
        const token = randomBytes(32).toString('base64url')
        fs.writeFileSync(file,sealSecret(JSON.stringify({origin,token}),vault),{flag:'wx',mode:0o600,flush:true})
      }
      if (!fs.existsSync(file)) return
      const saved = JSON.parse(openSecret(fs.readFileSync(file,'utf8'),vault))
      if (saved.origin !== origin) {
        if (action === 'release') { fs.unlinkSync(file); update(null); return }
        throw Object.assign(Error('激活地址已变更，请联系原后台解绑后移除本地记录'),{status:409})
      }
      const response = await fetcher(`${origin}/api/activation`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action,token:saved.token,code})})
      const data = await response.json()
      if (!response.ok) {
        if ([400,403,409].includes(response.status)) {
          update(null)
          if (action === 'activate' || data.errorCode === 'UNBOUND') fs.rmSync(file,{force:true})
        }
        throw Object.assign(Error(data.error || '激活验证失败'),{status:response.status})
      }
      if (action === 'release' && data.status === 'released') { update(null); fs.rmSync(file,{force:true}); return }
      if (data.status !== 'active' || !['pro','enterprise'].includes(data.edition) || typeof data.deviceId !== 'string' ||
          !(data.expiresAt === null || (typeof data.expiresAt === 'string' && Date.parse(data.expiresAt) > Date.now()))) throw Error('无效响应')
      update({ edition:data.edition, deviceId:data.deviceId, expiresAt:data.expiresAt, until:Date.now()+300000 })
    } catch (error) {
      if (error.status) throw error
      throw Object.assign(Error('无法核验在线授权，请检查网络后刷新。'),{status:503})
    } finally { busy = false }
  }
  return { request, state, current:local => effectiveLicense(local,lease) }
}
