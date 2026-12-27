// Offline issuer on a controlled signing host. Not shipped in the desktop or Web runtime.
import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspectLicense } from '../desktop/lib/entitlements.mjs'

export function issueLicense(order, privateKey, publicPem, now = Date.now()) {
  const { orderId, subject, edition, expiresAt } = order
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{5,79}$/.test(orderId)) throw Error('订单编号须为 6–80 位字母、数字、横线或下划线')
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 160 || !['pro','enterprise'].includes(edition)) throw Error('请指定客户编号与 pro 或 enterprise 档位')
  if (expiresAt !== null && (typeof expiresAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(expiresAt) ||
    !(Date.parse(expiresAt) > now) || new Date(expiresAt).toISOString() !== (expiresAt.includes('.') ? expiresAt : expiresAt.replace('Z','.000Z')))) {
    throw Error('expiresAt 必须为将来的 UTC 时间，永久授权须显式填写 null')
  }
  if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519' || !publicPem.startsWith('-----BEGIN PUBLIC KEY-----') ||
    !createPublicKey(privateKey).equals(createPublicKey(publicPem))) throw Error('签发密钥与发行公钥不匹配')
  const payload = JSON.stringify({ product:'image-studio', orderId, subject:subject.trim(), edition, expiresAt, issuedAt:new Date(now).toISOString() })
  const envelope = { payload, signature:sign(null,Buffer.from(payload),privateKey).toString('base64') }
  inspectLicense(envelope, publicPem, now)
  return envelope
}

const home = fileURLToPath(new URL('../',import.meta.url))
export function issueOrder(keyPath, publicPath, orderPath, archive) {
  const outside = file => {
    const rel = path.relative(home, fs.realpathSync(file))
    if (!rel.startsWith('..'+path.sep) && !path.isAbsolute(rel)) throw Error('签发文件和订单库必须放在仓库外')
  }
  for (const file of [keyPath, orderPath, archive]) outside(file)
  const stat=fs.lstatSync(keyPath)
  if (!stat.isFile() || (process.platform !== 'win32' && (stat.mode & 0o077))) throw Error('签名文件仅允许所有者访问')
  const order=JSON.parse(fs.readFileSync(orderPath,'utf8'))
  const envelope=issueLicense(order,createPrivateKey(fs.readFileSync(keyPath)),fs.readFileSync(publicPath,'utf8'),Date.now())
  const name=`license-${order.orderId}.json`
  fs.writeFileSync(path.join(archive,name),JSON.stringify(envelope,null,2),{mode:0o600,flag:'wx',flush:true})
  return name
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 6) throw Error('用法：node scripts/issue-license.mjs 签名文件 发行公钥 订单.json 已存在的订单库目录')
    console.log('已签发并回验：',issueOrder(...process.argv.slice(2)))
  } catch (error) {
    console.error(error.code === 'EEXIST' ? '订单已签发，未覆盖原文件。' : error.code || error instanceof SyntaxError ? '请核对签发材料、文件格式与目录权限。' : error.message)
    process.exitCode=1
  }
}
