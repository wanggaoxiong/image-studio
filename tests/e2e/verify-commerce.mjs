// Isolated SaaS with real project saves and local image processing. Never call a paid model.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { root, loadPlaywright } from './runtime.mjs'
const JSZip = createRequire(join(root, 'web/package.json'))('jszip')
const { chromium } = await loadPlaywright()
const dir = await mkdtemp(join(tmpdir(), 'commerce-ui-'))
const child = fork(join(root, 'desktop/server.mjs'), [], {
  cwd: root,
  env: {
    HOST: '127.0.0.1',
    PORT: '0',
    STUDIO_MODE: 'saas',
    DATA_DIR: dir,
    CONFIG_PATH: join(dir, 'config.json'),
    IMAGE_STUDIO_MASTER_KEY: randomBytes(32).toString('hex'),
  },
})
let browser, page
const errors = []
const click = (name) => page.getByRole('button', { name, exact: true }).click()
const shot = async (name) => {
  if (process.env.STUDIO_QA_DIR) await page.screenshot({ path: join(process.env.STUDIO_QA_DIR, `${name}.png`) })
}
try {
  const [{ readyPort }] = await once(child, 'message', { signal: AbortSignal.timeout(12000) })
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_BROWSER || chromium.executablePath(),
  })
  page = await browser.newPage({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  page.on('dialog', (d) => d.accept())
  await page.goto(`http://127.0.0.1:${readyPort}/ops/`)
  await page.getByPlaceholder('如 admin').fill('preview')
  await page.getByPlaceholder('至少 8 位字符').fill(randomBytes(24).toString('hex') + 'Z!')
  await click('完成创建')
  await page.getByLabel(/主空间 套餐档位/).selectOption('pro')
  await page.getByText(/已更新客户套餐/).waitFor()
  await page.getByRole('tab', { name: /电商交付/ }).click()
  await page.getByLabel('Amazon US 边长').fill('1800')
  await page.getByLabel(/Shopify 实拍图格式/).selectOption('png')
  await click('发布交付规则')
  await page.getByText('已发布第 2 版').waitFor()
  await shot('rules')
  await click('← 工作台')
  await click('关闭连接设置')
  await click('电商视觉中心')
  const fixture = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1280
    const g = canvas.getContext('2d')
    g.fillStyle = '#fff'
    g.fillRect(0, 0, 1280, 1280)
    const base = (color) => {
      const fill = g.createLinearGradient(408, 0, 880, 0)
      fill.addColorStop(0, color)
      fill.addColorStop(0.3, '#80ada9')
      fill.addColorStop(0.88, color)
      fill.addColorStop(1, '#1e4849')
      g.fillStyle = fill
    }
    base('#2f7372')
    g.beginPath()
    g.roundRect(410, 270, 460, 815, 90)
    g.fill()
    g.fillStyle = '#1a3534'
    g.beginPath()
    g.roundRect(475, 172, 330, 146, 32)
    g.fill()
    g.textAlign = 'center'
    g.font = 'bold 55px sans-serif'
    g.fillStyle = '#fff'
    g.fillText('NORTH', 640, 666)
    g.font = '24px sans-serif'
    g.fillText('OUTDOOR  /  01', 640, 720)
    const src = canvas.toDataURL()
    base('#91442b')
    g.beginPath()
    g.roundRect(410, 320, 460, 765, 90)
    g.fill()
    g.fillStyle = '#fff'
    g.fillText('OUTDOOR  /  02', 640, 720)
    const second = canvas.toDataURL()
    g.fillStyle = '#f3ede4'
    g.fillRect(0, 0, 1280, 1280)
    g.fillStyle = '#dccfbf'
    g.fillRect(0, 800, 1280, 480)
    return { src, second, bg: canvas.toDataURL() }
  })
  const file = (name, data = fixture.src) => ({
    name,
    mimeType: 'image/png',
    buffer: Buffer.from(data.split(',')[1], 'base64'),
  })
  await page.getByText('1800 px', { exact: true }).waitFor()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '每图一款' }).first().click()
  await (await chooser).setFiles([file('BOT-01.png'), file('BOT-02.png', fixture.second)])
  await page.getByText('2 SKU', { exact: true }).waitFor()
  await click('生成样张')
  await page.getByRole('button', { name: '确认实物一致并定稿' }).waitFor()
  await shot('review')
  await click('确认实物一致并定稿')
  await page.getByText('1 / 6 定稿').waitFor()
  await click('套图工作台')
  await click('批量生产 (5)')
  await page.getByText(/完成 5 张 · 异常 0/).waitFor({ timeout: 45000 })
  await shot('gallery')
  await click('生产矩阵')
  await shot('matrix')
  await click('返回创作台')
  await page.reload()
  await click('关闭连接设置')
  await click('电商视觉中心')
  await page.getByText('1 / 6 定稿').waitFor()
  const requests = []
  await page.route('**/api/jobs', async (route) => {
    const body = route.request().postDataJSON()
    requests.push(body)
    await route.fulfill({
      json: {
        status: 'succeeded',
        result: {
          jobId: 'fixture-' + requests.length,
          images: [{ dataUrl: fixture.bg }],
          cost: { billingSource: 'platform', chargedMicros: 78750 },
        },
      },
    })
  })
  await page.getByRole('checkbox', { name: /静物摄影/ }).check()
  await click('批量生产 (2)')
  await page.getByText(/完成 2 张 · 异常 0/).waitFor({ timeout: 30000 })
  await page.getByText(/成功项实扣 15\.75 点/).waitFor()
  assert.equal(await page.locator('.cm-bottom').getByText(/不扣算力/).count(), 0)
  assert.equal(requests.length, 2)
  assert.ok(
    requests.every(
      (r) => r.commerceBatch && !r.images && r.kind === 'generate' && Number.isSafeInteger(r.expectedMaxTotalMicros),
    ),
  )
  assert.notEqual(requests[0].idempotencyKey, requests[1].idempotencyKey)
  await page.locator('.cm-gallery button').filter({ hasText: '静物摄影' }).click()
  await page.getByText(/平台实扣 7\.875 点/).waitFor()
  await click('确认实物一致并定稿')
  await page.getByText('2 / 8 定稿').waitFor()
  await page.getByLabel('审核图位').selectOption('alpha')
  await click('确认实物一致并定稿')
  await page.getByText('3 / 8 定稿').waitFor()
  const download = page.waitForEvent('download')
  await click('导出定稿 ZIP')
  const saved = await (await download).path()
  if (process.env.STUDIO_QA_DIR) await copyFile(saved, join(process.env.STUDIO_QA_DIR, 'partial-delivery.zip'))
  const zip = await JSZip.loadAsync(await readFile(saved))
  const manifest = JSON.parse(await zip.file('manifest.json').async('string'))
  assert.equal(manifest.revision, 2)
  assert.equal(manifest.files.find((r) => r.platform === 'Amazon US').width, 1800)
  assert.equal(
    manifest.files.find((r) => r.platform === 'Shopify' && r.kind === 'main').path,
    'shopify/BOT-01/BOT-01_main.png',
  )
  assert.equal(manifest.files.length, 7)
  assert.equal(manifest.omitted.length, 5)
  for (const record of manifest.files) {
    const data = await zip.file(record.path).async('nodebuffer')
    assert.equal(data.length, record.bytes)
    if (record.ai) assert.ok(data.includes('compositeWithTrainedAlgorithmicMedia'))
    if (record.kind === 'alpha') assert.equal(data.readUInt32BE(16), 2048)
  }
  for (let n = 4; n <= 8; n++) {
    await click('生产矩阵')
    await page.locator('.cm-table [data-state=review]').first().click()
    await click('确认实物一致并定稿')
    await page.getByText(`${n} / 8 定稿`).waitFor()
  }
  const complete = page.waitForEvent('download', { timeout: 60000 })
  await click('导出定稿 ZIP')
  const completePath = await (await complete).path()
  const full = await JSZip.loadAsync(await readFile(completePath))
  const report = JSON.parse(await full.file('manifest.json').async('string'))
  assert.equal(report.files.length, 20)
  assert.deepEqual(report.omitted, [])
  assert.equal(new Set(report.files.map((r) => r.path)).size, 20)
  for (const record of report.files) assert.ok(full.file(record.path))
  assert.notDeepEqual(
    await full.file('amazon/BOT-01/BOT-01_main.jpg').async('nodebuffer'),
    await full.file('amazon/BOT-02/BOT-02_main.jpg').async('nodebuffer'),
  )
  if (process.env.STUDIO_QA_DIR) await copyFile(completePath, join(process.env.STUDIO_QA_DIR, 'example-delivery.zip'))
  await page.getByRole('checkbox', { name: /Amazon US/ }).uncheck()
  await page.getByText('2 / 8 定稿').waitFor()
  await page.setViewportSize({ width: 760, height: 860 })
  await shot('compact')
  assert.equal(await page.locator('.cm-shell').evaluate((el) => el.scrollWidth > el.clientWidth + 1), false)
  assert.equal(requests.length, 2)
  await page.setViewportSize({ width: 1440, height: 960 })
  await click('套图工作台')
  await page.locator('.cm-list button').first().click()
  await page.getByLabel('类目', { exact: true }).selectOption('shoes')
  const addView = page.waitForEvent('filechooser')
  await click('＋ 补充视角')
  await (await addView).setFiles([file('BOT-01__side.png')])
  await page.getByLabel('视角 2', { exact: true }).selectOption('side')
  await page.getByRole('checkbox', { name: /穿搭/ }).check()
  await page.locator('.cm-gallery button').filter({ hasText: '穿搭' }).click()
  await click('生产此图')
  await page.getByRole('button', { name: '确认实物一致并定稿' }).waitFor()
  assert.equal(requests[2].kind, 'edit')
  assert.equal(requests[2].images.length, 2)
  await click('退回返工')
  await click('重新生产')
  await click('恢复上一版')
  await page.locator('.cm-pair [data-state=rejected]').waitFor()
  // A received but unreadable result must be reconciled by GET, not another paid POST.
  let submitted
  await page.route('**/api/jobs', async (route) => {
    requests.push(route.request().postDataJSON())
    const { idempotencyKey, projectId } = requests.at(-1)
    submitted = { jobId: 'recover-1', idempotencyKey, projectId, status: 'succeeded' }
    await route.fulfill({ json: { ...submitted, result: { jobId: submitted.jobId, images: [] } } })
  })
  await page.route('**/api/jobs?key=*', async (route) => {
    assert.equal(new URL(route.request().url()).searchParams.get('key'), submitted.idempotencyKey)
    await route.fulfill({ json: { jobs: [submitted] } })
  })
  await page.route('**/api/jobs/recover-1', async (route) =>
    route.fulfill({ json: { ...submitted, result: { jobId: submitted.jobId, images: [{ dataUrl: fixture.bg }] } } }),
  )
  await click('重新生产')
  await page.getByRole('button', { name: '找回原任务' }).waitFor()
  const count = requests.length
  await click('找回原任务')
  await page.getByRole('button', { name: '确认实物一致并定稿' }).waitFor()
  assert.equal(requests.length, count)
  assert.deepEqual(errors, [])
  console.log('Commerce: 2 SKUs, review, cloud reload, mocked AI recovery, 7 partial / 20 full files, rule change OK')
} catch (e) {
  if (page) {
    await shot('error')
    console.error((await page.locator('body').innerText()).slice(-950))
  }
  throw e
} finally {
  await browser?.close()
  if (child.connected) {
    const done = once(child, 'exit')
    child.send('studio:shutdown')
    await done
  }
  await rm(dir, { recursive: true, force: true, maxRetries: 4 })
}
