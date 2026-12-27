import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { inspectLicense } from './entitlements.mjs'

export function reject(message, status = 400) { throw Object.assign(new Error(message), { status }) }
export function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function licenseOrders(db, publicKey, search = '') {
  const orders = db.prepare(`SELECT id AS orderId, subject, edition, expires_at AS expiresAt, state, previous, kind,
    seats, created_at AS createdAt, actor FROM desktop_orders WHERE instr(subject, ?) OR instr(id, ?)
    ORDER BY rowid DESC LIMIT 100`).all(search, search)
  const devices = db.prepare('SELECT id,last_seen AS lastSeen,linked_at AS linkedAt FROM desktop_devices WHERE order_id=?')
  for (const order of orders) if (order.kind === 'online') order.devices = devices.all(order.orderId)
  return { orders, canVerify: Boolean(publicKey) }
}

export function manageOrder(db, input, actor, publicKey, now = Date.now()) {
  return transaction(db, () => {
    const { action, orderId, subject, edition, expiresAt, previous = '', kind = 'offline' } = input
    if (typeof orderId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{5,79}$/.test(orderId)) reject('请使用 6–80 位字母、数字、横线或下划线作为订单号')
    const find = id => db.prepare('SELECT * FROM desktop_orders WHERE id=?').get(id)
    const row = find(orderId)
    if (action === 'create') {
      if (row) reject('订单号已使用', 409)
      const seats = kind === 'online' ? input.seats : 1
      if (!Number.isInteger(seats) || seats < 1 || seats > 100 || !['online','offline'].includes(kind) || !['pro','enterprise'].includes(edition) || typeof subject !== 'string' || !subject.trim() || subject.length > 160 ||
        typeof previous !== 'string' || (expiresAt !== null && (typeof expiresAt !== 'string' || !(Date.parse(expiresAt) > now) || new Date(expiresAt).toISOString() !== expiresAt))) reject('请核对客户编号、版本及未来截止时间')
      const count = id => db.prepare('SELECT COUNT(*) n FROM desktop_devices WHERE order_id=?').get(id).n
      if (previous) {
        const old = find(previous)
        if (count(previous) > seats || old?.state !== 'issued' || old.kind !== kind || old.subject !== subject.trim() || old.edition !== edition || !old.expires_at ||
            (expiresAt && Date.parse(expiresAt) <= Date.parse(old.expires_at))) reject('请核对原订单、客户、版本及延期时间', 409)
        if (db.prepare("SELECT 1 FROM desktop_orders WHERE previous=? AND state!='closed'").get(previous)) reject('原订单已有续单',409)
      }
      db.prepare(`INSERT INTO desktop_orders(id,subject,edition,expires_at,state,previous,kind,seats,actor,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(orderId,subject.trim(),edition,expiresAt,kind === 'online' ? 'issued' : 'pending',previous,kind,seats,actor,now)
      if (previous && kind === 'online') {
        db.prepare('UPDATE desktop_devices SET order_id=? WHERE order_id=?').run(orderId,previous)
        db.prepare('DELETE FROM activation_codes WHERE order_id=?').run(previous)
        db.prepare("UPDATE desktop_orders SET state='closed' WHERE id=?").run(previous)
      }
      return { orderId }
    }
    if (!row || row.state === 'closed') reject('订单不存在或已关闭', 404)
    if (row.kind === 'online' && action === 'code') {
      if (row.expires_at && Date.parse(row.expires_at) <= now) reject('订单已到期',409)
      if (db.prepare('SELECT count(*) n FROM desktop_devices WHERE order_id=?').get(orderId).n >= row.seats) reject('设备席位已满',409)
      const code = randomBytes(24).toString('base64url')
      db.prepare('INSERT OR REPLACE INTO activation_codes VALUES(?,?,?)').run(orderId,digest(code),now+900000)
      return {code}
    }
    if (row.kind === 'online' && action === 'unbind') {
      if (!db.prepare('DELETE FROM desktop_devices WHERE order_id=? AND id=?').run(orderId,input.deviceId).changes) reject('设备未绑定',404)
      return { orderId }
    }
    if (action === 'close') {
      db.prepare('DELETE FROM desktop_devices WHERE order_id=?').run(orderId)
      db.prepare('DELETE FROM activation_codes WHERE order_id=?').run(orderId)
      db.prepare("UPDATE desktop_orders SET state='closed' WHERE id=?").run(orderId)
      return { orderId }
    }
    if (action === 'download' && row.state === 'issued' && row.envelope) return JSON.parse(row.envelope)
    if (row.kind !== 'offline' || row.state !== 'pending') reject('此订单不能签发',409)
    const order = { orderId, subject:row.subject, edition:row.edition, expiresAt:row.expires_at }
    if (action === 'export') return order
    if (action !== 'issue') reject('不支持的订单操作')
    if (!publicKey) reject('后台尚未配置发行公钥',503)
    const { payload, signature } = input.envelope || {}
    if (typeof payload !== 'string' || payload.length > 4096 || typeof signature !== 'string' || signature.length > 128) reject('请上传有效授权文件')
    const license = inspectLicense({payload,signature}, publicKey, now)
    const signed = JSON.parse(payload)
    if (license.status !== 'active' || Object.entries(order).some(([key,value]) => signed[key] !== value)) reject('签名订单与待签发内容不一致或已过期',409)
    db.prepare("UPDATE desktop_orders SET state='issued', envelope=? WHERE id=?").run(JSON.stringify({payload,signature}),orderId)
    return { orderId }
  })
}

const digest = value => createHash('sha256').update(value).digest('hex')
// The desktop generates and seals a credential before redeeming the single-use code.
// Replaying the same request after a lost response does not allocate a second seat.
export function deviceRequest(db, { action, code, token }, now = Date.now()) {
  if (!['activate','refresh','release'].includes(action) || typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) reject('设备请求无效')
  const hash = digest(token)
  return transaction(db, () => {
    if (action === 'release') {
      db.prepare('DELETE FROM desktop_devices WHERE digest=?').run(hash)
      return { status:'released' }
    }
    let device = db.prepare('SELECT * FROM desktop_devices WHERE digest=?').get(hash)
    if (!device && action === 'activate') {
      if (typeof code !== 'string' || !/^[\w-]{32}$/.test(code)) reject('激活码格式错误')
      const match = db.prepare('SELECT order_id FROM activation_codes WHERE digest=? AND until_ms>?').get(digest(code),now)
      if (!match) reject('激活码无效、已使用或已过期',403)
      const order = db.prepare('SELECT seats FROM desktop_orders WHERE id=?').get(match.order_id)
      if (db.prepare('SELECT COUNT(*) n FROM desktop_devices WHERE order_id=?').get(match.order_id).n >= order.seats) reject('设备席位已满',409)
      device = { id:randomUUID(), order_id:match.order_id }
      db.prepare('INSERT INTO desktop_devices VALUES(?,?,?,?,?)').run(device.id,device.order_id,hash,now,now)
      db.prepare('DELETE FROM activation_codes WHERE order_id=?').run(device.order_id)
    }
    if (!device) throw Object.assign(Error('设备已解绑或尚未激活'),{status:403,code:'UNBOUND'})
    const order = db.prepare("SELECT * FROM desktop_orders WHERE id=? AND kind='online' AND state='issued'").get(device.order_id)
    if (!order || (order.expires_at && Date.parse(order.expires_at) <= now)) reject('授权已到期或已关闭',403)
    db.prepare('UPDATE desktop_devices SET last_seen=? WHERE id=?').run(now,device.id)
    return { status:'active', deviceId:device.id, edition:order.edition, expiresAt:order.expires_at }
  })
}
