// Isolated desktop UI test. An unprovisioned packaged build must stay Free even with a test key in the process environment.
import { loadPlaywright, electronOptions } from './runtime.mjs'
import { licenseFixture } from '../fixtures/license.mjs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

const { _electron } = await loadPlaywright()
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-editions-'))
const { key, issue } = licenseFixture()
const opts = electronOptions(dir)
Object.assign(opts.env, { STUDIO_OFFLINE:'1', IMAGE_STUDIO_MASTER_KEY:randomBytes(32).toString('hex'), STUDIO_LICENSE_PUBLIC_KEY:key })
const errors = []
let app, page
const click = name => page.getByRole('button', { name, exact:true }).click()
const menu = async label => {
  await click('系统与治理菜单')
  const popup = page.locator('.toolbar-popover:visible').first()
  await popup.getByText(label, { exact:false }).waitFor()
  const text = await popup.innerText()
  assert.doesNotMatch(text, /运营驾驶舱|算力定价|源码编译/)
  assert.equal(text.includes('企业品牌与换肤'), label === 'Enterprise')
}
async function start() {
  app = await _electron.launch(opts)
  page = await app.firstWindow()
  page.on('pageerror', err => errors.push(err.message))
  page.setDefaultTimeout(10000)
  await page.locator('.compact-brand-img').waitFor()
}
const logoContains = hex => page.waitForFunction(c => decodeURIComponent(document.querySelector('.compact-brand-img').src).includes(c), hex)
try {
  await start()
  await click('新建项目开始')
  await menu('Local Free')
  await click('个人外观')
  await page.locator('[title="温润琥珀"]').click()
  await click('保存外观')
  await logoContains('#D46B3E')
  await assert.rejects(page.evaluate(() => window.desktopBridge.native('hardware')), /专业授权/)
  await menu('Local Free')
  await click('服务管理中心')
  await page.locator('.service-center').getByText('Local Free').waitFor()
  assert.equal(await page.locator('option[value="native"]').count(), 0)
  await click('关闭')
  await app.close(); app = null
  await fs.writeFile(path.join(dir, 'studio-license.json'), issue('enterprise'))
  await start()
  await logoContains('#D46B3E')
  if (opts.args.length === 0) {
    await menu('Local Free')
    console.log('Verified packaged Free, personal accent restart and pinned license boundary')
  } else {
    await menu('Enterprise')
    await click('企业品牌与换肤')
    await page.getByAltText('画布叠影').click()
    const previews = () => page.locator('.logo-theme-card img,.logo-candidate-grid img').evaluateAll(images => images.map(img => img.src))
    const before = await previews()
    await page.locator('.brand-swatch-dot[title="温润琥珀"]').click()
    const after = await previews()
    assert.equal(after.length, 10)
    assert.ok(after.every((src, i) => src !== before[i] && decodeURIComponent(src).includes('#D46B3E')))
    await page.route('**/api/brand', route => route.fulfill({ status:503, json:{ error:'模拟失败' } }), { times:1 })
    await click('保存品牌')
    await page.getByText(/保存失败：模拟失败/).waitFor()
    assert.equal(await page.getByText(/品牌已保存/).count(), 0)
    await click('保存品牌')
    await page.getByText(/品牌已保存/).waitFor()
    await page.locator('.logo-studio-dialog .td-close-btn').click()
    await app.close(); app = null
    await start()
    await menu('Enterprise')
    await click('企业品牌与换肤')
    assert.deepEqual(await previews(), after)
    console.log('Verified Free and Enterprise UI, ten accent previews, save failure, retry and persistence')
  }
  assert.deepEqual(errors, [])
} finally { await app?.close(); await fs.rm(dir, { recursive:true, force:true }) }
