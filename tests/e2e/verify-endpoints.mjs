import { loadPlaywright, electronOptions } from './runtime.mjs'
import { connectionMenu, connectionSettings } from './studio-ui.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomBytes } from 'node:crypto'

const { _electron } = await loadPlaywright()
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-endpoints-'))
const opts = electronOptions(dir)
Object.assign(opts.env, { IMAGE_STUDIO_MASTER_KEY:randomBytes(32).toString('hex'), AZURE_OPENAI_API_KEY:'',
  AZURE_OPENAI_BASE_URL:'', STUDIO_OFFLINE:'0', LOCK_SERVER_CONFIG:'0' })
const errors = []
let app, page
const click = name => page.getByRole('button', { name, exact:true }).click()
const current = model => page.locator('.connection-menu').filter({ hasText:model }).waitFor()
const add = async (baseUrl, model) => {
  await page.locator('[name=image-tools-endpoint]').fill(baseUrl)
  await page.locator('[name=image-tools-api-key]').fill('local-test-only')
  await page.locator('[name=image-tools-model]').fill(model)
  await click('保存并设为当前')
  await current(model)
}
const flare = 'gpt-image-2.6-flare', sun = 'gpt-image-2.6-sunburst'
const resource = 'studio-creative-team-swedencentral.services.ai.azure.com'
async function verifyGroups(container) {
  const group = container.locator(`[aria-label="${resource}"]`)
  assert.equal(await group.locator('.endpoint-model').count(), 2)
  assert.equal(await group.locator('.endpoint-heading').getAttribute('title'), resource)
  assert.equal(await group.locator('.endpoint-address').evaluate(el => getComputedStyle(el).whiteSpace), 'nowrap')
  assert.ok(await container.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  assert.equal(await group.locator('.endpoint-model-copy').filter({ hasText:sun }).innerText(), sun)
  assert.equal(await container.locator('.endpoint-current').count(), 1)
}
try {
  app = await _electron.launch(opts)
  page = await app.firstWindow()
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(8500)
  await click('新建项目开始')
  await page.locator('[name=image-tools-model]').fill('gpt-image-')
  const expected = [flare, sun, 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2']
  for (const selector of ['#image-model-options', 'select[aria-label="实际模型"]']) {
    const values = await page.locator(selector).evaluate(el => Array.from(el.options, option => option.value))
    assert.deepEqual(values.filter(id => id.startsWith('gpt-image-')), expected, selector)
  }
  await page.locator('[name=image-tools-endpoint]').fill(`https://${resource}`)
  await page.locator('.endpoint-path-note').filter({ hasText:'/openai/v1' }).waitFor()
  await add(`https://${resource}`, flare)
  await page.getByRole('button',{ name:/^文生图：/ }).click()
  await page.getByLabel('输出质量', { exact:true }).selectOption('xhigh')
  await page.getByLabel('输出尺寸', { exact:true }).selectOption('3840x2160')
  await page.getByLabel('输出背景', { exact:true }).selectOption('transparent')
  await connectionMenu(page)
  await click('同端点添加模型')
  await click(sun)
  await click('添加并设为当前')
  await current(sun)
  await connectionSettings(page)
  await click('新建')
  await add('https://two.example.invalid/openai/v1','gpt-image-2')
  await connectionSettings(page)
  const list = page.locator('.settings-profile-list')
  await verifyGroups(list)
  await list.locator('.settings-profile-item').filter({ hasText:sun }).click()
  assert.match(await list.locator('[aria-pressed=true]').innerText(), /sunburst/)
  assert.equal(await list.locator('[aria-pressed=true] .endpoint-current').count(), 0)
  assert.equal(await list.locator(`[aria-label="${resource}"] .endpoint-add`).count(), 1)
  if (process.env.STUDIO_QA_DIR) await page.locator('.settings-dialog').screenshot({ path:path.join(process.env.STUDIO_QA_DIR, 'endpoint-settings.png'), scale:'css' })
  await click('关闭连接设置')
  await connectionMenu(page)
  const menu = page.locator('.endpoint-menu')
  assert.equal(await menu.locator('.endpoint-group').count(), 2)
  await verifyGroups(menu)
  assert.ok(!(await menu.innerText()).includes('local-test-only'))
  if (process.env.STUDIO_QA_DIR) await menu.screenshot({ path:path.join(process.env.STUDIO_QA_DIR, 'endpoint-menu.png'), scale:'css' })
  for (const model of [flare,sun]) {
    await connectionMenu(page)
    await menu.locator('button').filter({ hasText:model }).click()
    await current(model)
    assert.equal(await page.getByText(/模型能力未识别/).count(),0)
    assert.equal(await page.getByLabel('输出尺寸', { exact:true }).inputValue(),'3840x2160')
    assert.equal(await page.getByLabel('输出质量', { exact:true }).inputValue(),'xhigh')
    assert.equal(await page.getByLabel('输出背景', { exact:true }).inputValue(),'transparent')
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1240,820))
  await page.waitForFunction(() => window.innerWidth <= 1240)
  await page.reload()
  await current(sun)
  assert.deepEqual(errors, [])
  console.log('Verified add at same endpoint, cross-endpoint selection, both 2.6 presets, parameter retention and reload')
} finally { await app?.close(); await fs.rm(dir,{ recursive:true, force:true }) }
