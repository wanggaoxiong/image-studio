// Synthetic executable exercises the desktop bridge and real process boundary, not image quality.
import { licenseFixture } from '../fixtures/license.mjs'
import { loadPlaywright, electronOptions } from './runtime.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { installModel, registerEngine } from '../../desktop/lib/native-engine.mjs'
import { writeSyntheticModel } from '../fixtures/native-model.mjs'
import { samplePngBase64 } from '../fixtures/sample-png.mjs'

if (process.platform === 'win32') throw new Error('Synthetic executable requires POSIX')
const pw = await loadPlaywright()
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-native-ui-'))
let app, page
try {
  const command = path.join(dir, 'sd-cli')
  await fs.writeFile(command, `#!${process.execPath}\nconst fs = require('node:fs'); if (!fs.existsSync('prompt.txt')) process.exit(2); fs.writeFileSync(process.argv[process.argv.indexOf('-o')+1],Buffer.from('${samplePngBase64}','base64'))`, { mode: 0o700 })
  await registerEngine(dir, command, () => true)
  await installModel(dir, await writeSyntheticModel(dir))
  const opts = electronOptions(dir)
  const { key, issue } = licenseFixture()
  opts.env.STUDIO_LICENSE_PUBLIC_KEY = key
  await fs.writeFile(path.join(dir, 'studio-license.json'), issue())
  opts.env.STUDIO_OFFLINE = '1'
  opts.env.IMAGE_STUDIO_MASTER_KEY = 'synthetic-test-only'.repeat(2)
  app = await pw._electron.launch(opts)
  page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (r.status() >= 400) errors.push(`${r.url()}: ${r.status()}`) })
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await click('新建项目开始')
  assert.equal(await page.locator('.settings-modal').count(), 0)
  await click('系统与治理菜单')
  await click('服务管理中心')
  await click('暂停接单')
  await click('恢复接单')
  await page.locator('.service-center select').first().selectOption('native')
  await click('检测硬件')
  await page.locator('.service-center').getByText(/GB 内存/).waitFor()
  await click('检测模型')
  await click('启用所选模型')
  await page.locator('.service-center').getByText(/当前：native/).waitFor()
  await page.locator('.service-center .td-close-btn').click()
  await page.getByRole('button', { name: /^文生图：/ }).click()
  const submitted = page.waitForResponse(r => new URL(r.url()).pathname === '/api/jobs' && r.request().method() === 'POST')
  await page.getByRole('button', { name: /^开始文生图 · 自有推理/ }).click()
  await page.locator('.completion-notice').waitFor({ timeout: 20000 })
  const { jobId } = await (await submitted).json()
  const data = await page.evaluate(async jobId => {
    const { token } = await (await fetch('/api/session')).json()
    const headers = { 'x-image-studio-token': token }
    return (await fetch(`/api/jobs/${jobId}`, { headers })).json()
  }, jobId)
  assert.equal(data.result.cost.chargedMicros, 0)
  assert.equal(data.result.cost.keyTrack, 'byom')
  assert.equal(data.status, 'succeeded')
  assert.deepEqual(errors, [])
  console.log('Verified offline Electron → native fixture → persisted PNG with no platform debit')
} catch (error) {
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(-1400))
  throw error
} finally { await app?.close(); await fs.rm(dir, { force: true, recursive: true }) }
