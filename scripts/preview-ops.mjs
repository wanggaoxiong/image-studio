// Isolate the local trial from desktop profiles, external integrations and production secrets.
import { spawn } from 'node:child_process'
import { electronExecutable } from './lib/tooling.mjs'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
const root = fileURLToPath(new URL('../', import.meta.url))
const data = join(root, '.local', 'ops-preview')
mkdirSync(data, { recursive: true, mode: 0o700 })
const key = join(data, 'preview.key')
if (!existsSync(key)) writeFileSync(key, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
const port = Number(process.env.STUDIO_PREVIEW_PORT || 8898)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('STUDIO_PREVIEW_PORT 需为 1024–65535')
const system = {}
for (const name of ['SystemRoot','WINDIR','HOME','USERPROFILE','TMP','TEMP','TMPDIR','PATH','LANG']) {
  if (process.env[name]) system[name] = process.env[name]
}
if (process.argv.includes('--desktop')) {
  const desktop = join(root,'.local','desktop-preview')
  mkdirSync(desktop,{recursive:true,mode:0o700})
  for (const name of ['APPDATA','LOCALAPPDATA','DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS']) {
    if (process.env[name]) system[name] = process.env[name]
  }
  const child = spawn(electronExecutable(root),[root],{stdio:'inherit',env:{...system,
    IMAGE_STUDIO_USER_DATA_DIR:desktop, STUDIO_ACTIVATION_ORIGIN:`http://127.0.0.1:${port}`}})
  child.on('exit',code => { process.exitCode = code ?? 1 })
} else {
  for (const name of ['STUDIO_VISION_ENDPOINT','STUDIO_VISION_MODEL','STUDIO_VISION_KEY','STUDIO_VISION_AUTH','STUDIO_VISION_REVIEW_MODEL']) {
    if (process.env[name]) system[name] = process.env[name]
  }
  process.env = { ...system, HOST:'127.0.0.1', PORT:String(port), STUDIO_MODE:'saas', DATA_DIR:data,
    CONFIG_PATH:join(data,'config.json'), IMAGE_STUDIO_MASTER_KEY:readFileSync(key,'utf8'),
    STUDIO_OTP_DEV_SANDBOX:'1', PAYMENT_WEBHOOK_SECRET:randomBytes(32).toString('hex') }
  console.log(`本机验收 · 后台 http://127.0.0.1:${port}/ops/ · 工作台 http://127.0.0.1:${port}/\n首次打开后台请创建管理员；数据保留在 .local/ops-preview。Ctrl+C 停止。`)
  await import('../desktop/server.mjs')
}
