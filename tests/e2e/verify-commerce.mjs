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
    STATIC_DIR: process.env.STUDIO_TEST_DIST,
    OPS_STATIC_DIR: process.env.STUDIO_TEST_OPS_DIST,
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
  // Accept the commerce confirmation steps inside this isolated, mocked run only.
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const dialog = document.querySelector('dialog.studio-dialog[open]')
      if (!dialog || dialog.getAttribute('aria-label') === '多模态识别设置' || window.holdConfirmation) return
      dialog.querySelector('.sd-primary')?.click()
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'aria-label'] })
  })
  const director = []
  await page.route('**/api/commerce/director', async (route) => {
    if (route.request().method() === 'GET') return route.continue()
    const request = route.request().postDataJSON()
    director.push(request)
    if (request.mode === 'storyboard')
      return route.fulfill({
        json: {
          category: 'shoes',
          summary: '用穿搭和细节说明通勤搭配',
          evidence: '图 1 可见侧标与外底分色',
          feature: '双色鞋底',
          frames: [
            { kind: 'main', purpose: '呈现完整轮廓', brief: '展示外侧，保留透气织纹' },
            { kind: 'wear', purpose: '展示通勤穿搭', brief: '侧面平拍，前脚踩实' },
            { kind: 'feature', purpose: '突出可见分色', brief: '浅灰台面，保留上方留白' },
          ],
        },
      })
    await route.fulfill({
      json: {
        verdict: 'fix',
        summary: '需核对轮廓',
        evidence: '侧标附近有偏差',
        brief: '保留侧标，复原鞋带',
        feature: '',
      },
    })
  })
  await page.goto(`http://127.0.0.1:${readyPort}/ops/`)
  await page.getByPlaceholder('如 admin').fill('preview')
  await page.getByPlaceholder('至少 8 位字符').fill(randomBytes(24).toString('hex') + 'Z!')
  await click('完成创建')
  await page.getByLabel(/主空间 套餐档位/).selectOption('pro')
  await page.getByText(/已更新客户套餐/).waitFor()
  await page.getByRole('tab', { name: /电商交付/ }).click()
  await page.getByText(/托管 0 批/).waitFor()
  await page.getByLabel('Amazon US 边长').fill('1800')
  await page.getByLabel(/Shopify 实拍图格式/).selectOption('png')
  await click('发布交付规则')
  await page.getByText('已发布第 2 版').waitFor()
  await shot('rules')
  await click('← 工作台')
  await click('关闭连接设置')
  await page.locator('button.connection-menu').click()
  await click('多模态识别设置')
  const settingsDialog = page.getByRole('dialog', { name: '多模态识别设置' })
  await settingsDialog.getByLabel('视觉 Endpoint').fill('https://vision.invalid')
  await settingsDialog.getByLabel('识别与策划模型').fill('vision-plan')
  await settingsDialog.getByLabel('审核模型（可选）').fill('vision-review')
  await settingsDialog.getByLabel('视觉 API Key').fill('synthetic-test-credential')
  await shot('vision-settings')
  await click('测试识别')
  await settingsDialog.getByText(/不发送项目素材/).waitFor()
  await settingsDialog.getByRole('button', { name: '返回', exact: true }).click()
  await click('保存并启用')
  await settingsDialog.waitFor({ state: 'detached' })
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
    const bg = canvas.toDataURL()
    g.fillStyle = '#001935'
    g.fillRect(0, 0, 1280, 510)
    g.fillStyle = '#fff'
    g.fillText('SALE / ADVERTISING', 230, 110)
    const poster = canvas.toDataURL()
    g.clearRect(0, 0, 1280, 1280)
    g.fillStyle = '#102630'
    g.fillRect(200, 80, 880, 1120)
    return { src, second, bg, poster, alpha: canvas.toDataURL() }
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
  // Explicitly opt into local processing for the original no-AI delivery scenario.
  for (const i of [1, 0]) {
    await page.locator('.cm-list button').nth(i).click()
    assert.equal(await page.getByLabel('生产方式', { exact: true }).inputValue(), 'professional')
    const settings = page.locator('.cm-settings details').first()
    if (!(await settings.evaluate((el) => el.open))) await settings.locator('summary').click()
    for (const name of ['白底主图', '透明底图', '细节特写']) await page.getByLabel(name + '方式').selectOption('local')
  }
  await click('生成样张')
  await page.getByRole('button', { name: '确认实物一致并定稿' }).waitFor()
  assert.equal(await page.locator('.cm-groups button').count(), 2)
  assert.equal(await page.locator('.cm-queue button').count(), 3)
  assert.equal(await page.getByRole('button', { name: '下一张待审 →' }).count(), 0)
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
  await page.locator('.cm-settings details').first().locator('summary').click()
  // New products default to direct studio shots; explicitly select the free-to-recompose path.
  for (const i of [1, 0]) {
    await page.locator('.cm-list button').nth(i).click()
    assert.equal(await page.getByLabel('静物摄影方式').inputValue(), 'edit')
    await page.getByLabel('静物摄影方式').selectOption('composite')
  }
  await click('批量生产 (2)')
  await page.getByText(/完成 2 张 · 异常 0/).waitFor({ timeout: 30000 })
  await page.getByText(/已返回结果实扣 15\.75 点/).waitFor()
  assert.equal(
    await page
      .locator('.cm-bottom')
      .getByText(/不扣算力/)
      .count(),
    0,
  )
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
  // Recompose using the original job. Even a different project's cached success must be refused.
  const original = requests[0]
  let matchingPlate = false
  await page.route('**/api/jobs/fixture-1', (route) =>
    route.fulfill({
      json: {
        status: 'succeeded',
        mode: 'generate',
        jobId: 'fixture-1',
        idempotencyKey: original.idempotencyKey,
        projectId: matchingPlate ? original.projectId : 'wrong-project',
        result: { images: [{ dataUrl: fixture.bg }] },
      },
    }),
  )
  await click('调整本款设置')
  await page.getByLabel('商品落地位置').selectOption('85')
  await click('对比审核')
  await click('复用原底片 · 不扣算力')
  await page.getByText(/找不到匹配的背景底片/).waitFor()
  matchingPlate = true
  await click('复用原底片 · 不扣算力')
  await page.getByText(/已使用原底片重新合成/).waitFor()
  assert.equal(requests.length, 2)
  await click('确认实物一致并定稿')
  await page.getByText('2 / 8 定稿').waitFor()
  await page.getByLabel('审核图位').selectOption('alpha')
  await click('深底检查')
  assert.equal(await page.locator('.cm-pair').getAttribute('data-dark'), 'true')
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
  await click('交付记录')
  const supplement = page.waitForEvent('download', { timeout: 60000 })
  await click('仅导出变化文件')
  const supplementPath = await (await supplement).path()
  const delta = await JSZip.loadAsync(await readFile(supplementPath))
  const additions = JSON.parse(await delta.file('manifest.json').async('string'))
  assert.equal(additions.files.length, 13)
  assert.equal(additions.delta, true)
  for (const file of manifest.files) assert.equal(delta.file(file.path), null)
  if (process.env.STUDIO_QA_DIR) await copyFile(supplementPath, join(process.env.STUDIO_QA_DIR, 'delta-delivery.zip'))
  await click('生产矩阵')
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
  await click('套图工作台')
  await page.getByRole('checkbox', { name: /Amazon US/ }).uncheck()
  await page.getByText('8 / 8 定稿').waitFor()
  await click('交付记录')
  await page.getByText(/V3 · 完整交付/).waitFor()
  await click('仅导出变化文件')
  await page.getByText(/没有需要补交的文件/).waitFor({ timeout: 60000 })
  await shot('deliveries')
  // SKU delivery scope applies to masters, actual platform files, checks and omissions.
  await page.evaluate(() => {
    window.holdConfirmation = true
  })
  const exportDialog = page.getByRole('dialog', { name: '导出定稿', exact: true })
  await click('导出定稿 ZIP')
  await exportDialog.getByRole('button', { name: '清空' }).click()
  assert.ok(await exportDialog.locator('.sd-primary').isDisabled())
  await click('仅当前款')
  const chosenSku = await exportDialog.locator('label[data-selected=true] b').innerText()
  await shot('sku-export')
  await click('内部母图')
  const internalDownload = page.waitForEvent('download')
  await click('下载内部母图 ZIP')
  const internal = await JSZip.loadAsync(await readFile(await (await internalDownload).path()))
  const internalReport = JSON.parse(await internal.file('manifest.json').async('string'))
  assert.equal(internalReport.purpose, 'internal')
  assert.equal(internalReport.files.length, 4)
  assert.ok(
    internalReport.files.every(
      (f) => f.sku === chosenSku && f.path.startsWith('internal-masters/') && internal.file(f.path),
    ),
  )
  assert.ok(
    (await internal.file(internalReport.files.find((f) => f.ai).path).async('nodebuffer')).includes(
      'compositeWithTrainedAlgorithmicMedia',
    ),
  )
  await click('导出定稿 ZIP')
  await click('整套已定稿')
  assert.equal(await exportDialog.locator('input:checked').count(), 2)
  await click('仅当前款')
  // Put a real dark pixel patch into just the first Shopify file before encoding.
  await page.evaluate(() => {
    const orig = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      if (this.width === 2048 && args[1] === 'image/png') {
        HTMLCanvasElement.prototype.toBlob = orig
        const ctx = this.getContext('2d')
        ctx.fillStyle = 'black'
        ctx.fillRect(0, 0, 6, 6)
      }
      return orig.apply(this, args)
    }
  })
  await click('预检并导出')
  const blocked = page.getByRole('dialog', { name: '部分文件未通过预检' })
  await blocked.getByText('主图边框不是纯白').waitFor({ timeout: 30000 })
  await blocked.getByText(`${chosenSku} · 白底主图 · Shopify`).waitFor()
  await shot('preflight')
  const passing = page.waitForEvent('download')
  await click('仅导出通过项 (6)')
  const scoped = await JSZip.loadAsync(await readFile(await (await passing).path()))
  const selected = JSON.parse(await scoped.file('manifest.json').async('string'))
  assert.equal(selected.number, 4)
  assert.deepEqual(selected.skus, [chosenSku])
  assert.equal(selected.files.length, 6)
  assert.ok(selected.files.every((f) => f.sku === chosenSku && scoped.file(f.path)))
  assert.equal(scoped.file(`shopify/${chosenSku}/${chosenSku}_main.png`), null)
  assert.deepEqual(selected.omitted, [
    { sku: chosenSku, kind: 'main', platform: 'Shopify', reason: '主图边框不是纯白' },
  ])
  await page.getByText(/8 张定稿 · 1 份待预检/).waitFor()
  await page.evaluate(() => {
    window.holdConfirmation = false
  })
  const retry = page.waitForEvent('download', { timeout: 60000 })
  await click('仅导出变化文件')
  const retried = await JSZip.loadAsync(await readFile(await (await retry).path()))
  const retryReport = JSON.parse(await retried.file('manifest.json').async('string'))
  assert.deepEqual(
    retryReport.files.map((f) => f.path),
    [`shopify/${chosenSku}/${chosenSku}_main.png`],
  )
  await click('套图工作台')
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
  await page.getByLabel('视角 1', { exact: true }).selectOption('sole')
  await page.getByLabel('视角 2', { exact: true }).selectOption('side')
  await page.getByRole('checkbox', { name: /穿搭/ }).check()
  await page.getByRole('combobox', { name: '模特', exact: true }).selectOption('female')
  await page.getByLabel('穿搭方案').selectOption('sport')
  await page.locator('.cm-gallery button').filter({ hasText: '穿搭' }).click()
  await click('生产此图')
  await page.getByRole('button', { name: '确认实物一致并定稿' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '确认实物一致并定稿' }).isEnabled(), false)
  assert.match(requests[2].prompt, /成年女性.*慢跑/)
  assert.equal(requests[2].kind, 'edit')
  assert.equal(requests[2].images.length, 2)
  await click('退回返工')
  await page.getByLabel('退回原因').selectOption('文字或商标不一致')
  await click('确认退回这一张')
  await page.getByText(/返工记录/).waitFor()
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
  // Switch a scene only, not the wear shot. No generation until explicit confirmation.
  await page.unroute('**/api/jobs')
  await page.route('**/api/jobs', async (route) => {
    const body = route.request().postDataJSON()
    requests.push(body)
    await route.fulfill({
      json: { status: 'succeeded', result: { jobId: 'edit-scene', images: [{ dataUrl: fixture.src }] } },
    })
  })
  await click('调整本款设置')
  await page.getByRole('checkbox', { name: /生活场景/ }).check()
  assert.equal(await page.getByLabel('生活场景方式').inputValue(), 'edit')
  assert.equal(await page.getByLabel('静物摄影方式').inputValue(), 'composite')
  await page.locator('.cm-settings details').first().locator('summary').click()
  await page.getByLabel('静物摄影方式').selectOption('edit')
  await page.getByLabel('静物摄影方案').selectOption('outdoor')
  await page.getByLabel('生活场景方案').selectOption('track')
  await page.locator('.cm-designs').scrollIntoViewIfNeeded()
  await shot('shot-designs')
  await page.locator('summary').filter({ hasText: '静物摄影 · 提示词' }).click()
  await page.getByLabel('静物摄影补充要求').fill('浅灰岩板，侧面柔光')
  const preview = await page.locator('details[open] .cm-prompt-preview').textContent()
  assert.equal(requests.length, count)
  await page.getByLabel('模型请求尺寸').selectOption('2048')
  await click('对比审核')
  await page.getByLabel('审核图位').selectOption('still')
  await click('重新生产')
  await page.getByText(/实际模型返回 1280 px/).waitFor()
  const edited = requests.at(-1)
  assert.equal(edited.kind, 'edit')
  assert.equal(edited.images.length, 2)
  assert.equal(edited.size, '2048x2048')
  assert.equal(edited.prompt, preview)
  assert.match(edited.prompt, /浅灰岩板，侧面柔光/)
  assert.match(edited.prompt, /鞋头弧度/)
  assert.match(edited.prompt, /图1：侧面/)
  assert.match(edited.prompt, /户外细纹石面/)
  assert.deepEqual(
    edited.images.map((f) => f.name),
    ['product-side.png', 'product-sole.png'],
  )
  await click('对照素材 1 · 鞋底')
  await page.getByText(/鞋底 · 辅助对照/).waitFor()
  await click('对照素材 2 · 侧面')
  await page.locator('.cm-director summary').click()
  await click('对照原图审查')
  await page.getByText('需核对轮廓').waitFor()
  const multi = director.pop()
  assert.equal(multi.images.length, 3)
  assert.match(multi.description, /图3（最后一张）/)
  assert.match(multi.description, /严禁出现人物/)
  await page.locator('.cm-references').scrollIntoViewIfNeeded()
  await shot('multi-angle')
  assert.ok(edited.expectedMaxTotalMicros > requests[0].expectedMaxTotalMicros)
  await page.getByRole('button', { name: '选择商标或细节位置' }).waitFor()
  await page.getByRole('button', { name: '选择商标或细节位置' }).press('ArrowRight')
  await page.getByText(/选区明显变化像素/).waitFor()
  await shot('inspection')
  const proofDownload = page.waitForEvent('download')
  await click('导出审核样张')
  const proof = await readFile(await (await proofDownload).path())
  assert.ok(proof.includes('trainedAlgorithmicMedia'))
  assert.equal(await page.getByRole('button', { name: '确认实物一致并定稿' }).isEnabled(), false)
  await page.getByRole('checkbox', { name: /我已核对 AI/ }).check()
  await click('确认实物一致并定稿')
  await page.getByRole('button', { name: '撤销定稿' }).waitFor()
  assert.equal(requests.length, count + 1)
  await click('套图工作台')
  await page.locator('summary').filter({ hasText: '生活场景 · 提示词' }).click()
  await page.getByLabel('生活场景补充要求').fill('模特穿运动裤在街角迈步')
  await page
    .locator('.cm-designs')
    .getByText(/忽略整条补充要求/)
    .waitFor()
  assert.doesNotMatch(
    await page
      .locator('details')
      .filter({ has: page.getByLabel('生活场景补充要求') })
      .locator('.cm-prompt-preview')
      .innerText(),
    /模特穿运动裤/,
  )
  await page.getByLabel('生活场景补充要求').fill('')
  await click('生产矩阵')
  await click('本款精简上架 · 3 图')
  await page.getByRole('button', { name: '跟随任务单图位' }).waitFor()
  await click('套图工作台')
  assert.equal(await page.locator('.cm-gallery button').count(), 3)
  await click('跟随任务单图位')
  await page.locator('.cm-gallery button').nth(5).waitFor()
  assert.equal(requests.length, count + 1)
  await page.locator('summary').filter({ hasText: '任务单 · 首批套图' }).click()
  await page.getByLabel('任务单名称').fill('鞋靴验收')
  await click('按方案新建')
  await page.getByText('从一件商品开始').waitFor()
  await shot('plans')
  await page.getByRole('button', { name: /鞋靴精简上架/ }).click()
  assert.equal(await page.getByRole('checkbox', { name: /白底主图|静物摄影|穿搭/, checked: true }).count(), 3)
  assert.ok(!(await page.getByRole('checkbox', { name: /生活场景/ }).isChecked()))
  await page.getByRole('button', { name: /鞋靴上新/ }).click()
  assert.equal(await page.getByLabel('新商品分类').inputValue(), 'shoes')
  const shoeChooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '每图一款' }).first().click()
  await (await shoeChooser).setFiles([file('SHOE-01.png')])
  assert.equal(await page.getByLabel('指定样张').inputValue(), 'scene')
  assert.equal(await page.getByLabel('生产方式', { exact: true }).inputValue(), 'professional')
  assert.equal(await page.getByLabel('白底主图方式').inputValue(), 'edit')
  await page.getByLabel('生产方式', { exact: true }).selectOption('economy')
  assert.equal(await page.getByRole('button', { name: '生成样张' }).isEnabled(), false)
  await page.getByLabel('生产方式', { exact: true }).selectOption('professional')
  await page.getByLabel('指定样张').selectOption('detail')
  assert.equal(await page.getByRole('button', { name: '生成样张' }).isEnabled(), true)
  await page.locator('.cm-settings details').first().locator('summary').click()
  await page.getByLabel('细节特写方式').selectOption('local')
  assert.equal(await page.getByRole('button', { name: '生成样张' }).isEnabled(), false)
  const detailView = page.waitForEvent('filechooser')
  await click('＋ 补充视角')
  await (await detailView).setFiles([file('SHOE-01__detail.png')])
  await page.getByLabel('视角 2', { exact: true }).selectOption('detail')
  await click('生成样张')
  await page.getByRole('button', { name: '确认实物一致并定稿' }).waitFor()
  assert.equal(await page.getByLabel('审核图位').inputValue(), 'detail')
  assert.equal(requests.length, count + 1)
  await click('套图工作台')
  await page.getByRole('checkbox', { name: /生活场景/ }).check()
  await click('生产矩阵')
  let batchPosts = 0,
    jobs = []
  await page.route('**/api/commerce/batches', async (route) => {
    batchPosts++
    const body = route.request().postDataJSON()
    assert.ok(body.expectedMaxTotalMicros > 0)
    assert.equal(
      body.expectedMaxTotalMicros,
      body.rows.reduce((sum, row) => sum + row.expectedMaxTotalMicros, 0),
    )
    jobs = body.rows.map(({ attempt }, i) => ({
      jobId: 'hosted-' + i,
      idempotencyKey: attempt,
      projectId: body.projectId,
      status: 'succeeded',
    }))
    await route.fulfill({ status: 202, json: { jobs } })
  })
  await page.getByRole('button', { name: /托管 AI 图位/ }).click()
  await page.getByText(/云端已接单/).waitFor()
  assert.equal(jobs.length, 4)
  await shot('hosted')
  assert.equal(await page.getByRole('button', { name: /批量生产/ }).isEnabled(), false)
  await page.reload()
  await click('关闭连接设置')
  await click('电商视觉中心')
  await click('生产矩阵')
  await page.route('**/api/jobs?key=*', (route) => route.fulfill({ json: { jobs } }))
  await page.route('**/api/jobs/hosted-*', (route) => {
    const job = jobs.find((j) => route.request().url().endsWith(j.jobId))
    return route.fulfill({ json: { ...job, result: { jobId: job.jobId, images: [{ dataUrl: fixture.src }] } } })
  })
  await click(`同步云端结果 (${jobs.length})`)
  await page.getByText(new RegExp(`完成 ${jobs.length} 张 · 异常 0`)).waitFor({ timeout: 45000 })
  assert.equal(batchPosts, 1)
  await click('对比审核')
  await page.getByLabel('审核图位').selectOption('main')
  await page
    .locator('.cm-pair')
    .getByText(/白底主图 · 待审核 · AI 直出/)
    .waitFor()
  assert.equal(await page.getByRole('button', { name: '确认实物一致并定稿' }).isEnabled(), false)
  await page.evaluate(() => {
    // Never write to the user's real clipboard or invoke a native share sheet.
    const inspect = async (blob) => {
      const image = await createImageBitmap(blob)
      const info = [blob.type, image.width, image.height, (await blob.text()).includes('trainedAlgorithmicMedia')]
      image.close()
      return info
    }
    Object.defineProperties(navigator, {
      clipboard: {
        configurable: true,
        value: {
          write: async ([item]) => {
            window.proofCopy = await inspect(await item.getType('image/png'))
          },
        },
      },
      canShare: { configurable: true, value: ({ files }) => files?.length === 1 },
      share: {
        configurable: true,
        value: async ({ files, url }) => {
          window.proofShare = [!!url, ...(await inspect(files[0]))]
        },
      },
    })
  })
  await click('复制样张')
  await page.locator('.cm-proof-note').filter({ hasText: '已复制' }).waitFor()
  await shot('proof-tools')
  assert.deepEqual(await page.evaluate(() => window.proofCopy), ['image/png', 1024, 1024, true])
  await click('系统分享')
  await page.locator('.cm-proof-note').filter({ hasText: '已交给系统分享' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.proofShare), [false, 'image/jpeg', 1024, 1024, true])
  await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: () => false }))
  await click('系统分享')
  await page.locator('.cm-proof-note').filter({ hasText: '不支持分享图片' }).waitFor()
  await page.getByLabel('样张分享与导出格式').selectOption('png')
  const pngDownload = page.waitForEvent('download')
  await click('导出审核样张')
  const pngBytes = await readFile(await (await pngDownload).path())
  assert.ok(pngBytes.includes('trainedAlgorithmicMedia'))
  assert.equal(pngBytes.toString('ascii', 1, 4), 'PNG')
  await page.getByLabel('样张分享与导出格式').selectOption('jpeg')
  const aiProof = page.waitForEvent('download')
  await click('导出审核样张')
  assert.ok((await readFile(await (await aiProof).path())).includes('trainedAlgorithmicMedia'))
  assert.equal(requests.length, count + 1)
  await click('套图工作台')
  await page.locator('summary').filter({ hasText: '任务单 · 鞋靴验收' }).click()
  await click('归档')
  await page.getByText(/任务单已归档/).waitFor()
  await page.getByLabel('切换任务单').selectOption('original')
  await page.getByText('2 SKU', { exact: true }).waitFor()
  await click('交付记录')
  await page.getByText(/V3 · 完整交付/).waitFor()
  // Reproduce a legacy project: complex poster, two failed cutouts, a center crop and three completed edits.
  await click('套图工作台')
  const order = page.locator('.cm-order')
  if (!(await order.evaluate((el) => el.open))) await order.locator('summary').click()
  await page.getByLabel('任务单名称').fill('复杂背景')
  await click('按方案新建')
  await page.getByText('从一件商品开始').waitFor()
  await page.getByLabel('新商品分类').selectOption('shoes')
  const posterChooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '每图一款' }).first().click()
  await (await posterChooser).setFiles(file('POSTER.png', fixture.poster))
  await page.locator('.cm-gallery button').nth(5).waitFor()
  assert.equal(await page.locator('.cm-gallery button').filter({ hasText: 'AI 直出' }).count(), 6)
  await page.locator('.cm-settings details').first().locator('summary').click()
  for (const name of ['白底主图', '透明底图', '细节特写']) await page.getByLabel(name + '方式').selectOption('local')
  const edits = []
  let opaque = true
  await page.unroute('**/api/jobs')
  await page.route('**/api/jobs', async (route) => {
    const body = route.request().postDataJSON()
    edits.push(body)
    const alpha = body.background === 'transparent'
    const dataUrl = alpha && !opaque ? fixture.alpha : fixture.src
    await route.fulfill({
      json: {
        status: 'succeeded',
        result: {
          jobId: 'poster-' + edits.length,
          images: [{ dataUrl }],
          cost: { billingSource: 'platform', chargedMicros: 10000 },
        },
      },
    })
  })
  await page.evaluate(() => {
    window.holdConfirmation = true
  })
  await click('批量生产 (6)')
  const production = page.getByRole('dialog', { name: '确认生产' })
  await production.getByText('预计费用').waitFor()
  assert.match(await production.innerText(), /6 张母图 · 3 次生图调用/)
  await shot('production-confirm')
  await page.keyboard.press('Escape')
  await production.waitFor({ state: 'detached' })
  assert.equal(edits.length, 0)
  await page.evaluate(() => {
    window.holdConfirmation = false
  })
  await click('批量生产 (6)')
  await page.getByText(/完成 4 张 · 异常 2/).waitFor({ timeout: 45000 })
  assert.equal(edits.length, 3)
  await shot('poster-before')
  await click('改用 AI 直出 (3)')
  assert.equal(edits.length, 3)
  assert.equal(await page.getByLabel('生产方式', { exact: true }).inputValue(), 'professional')
  await shot('poster-ready')
  await click('批量生产 (3)')
  await page.getByText(/完成 2 张 · 异常 1/).waitFor({ timeout: 45000 })
  assert.equal(edits.length, 6)
  assert.ok(edits.every((body) => body.kind === 'edit' && body.images.length === 1 && body.prompt.includes('海报标题')))
  assert.ok(edits.every((body) => body.images[0].dataUrl === edits[0].images[0].dataUrl))
  assert.match(edits[3].prompt, /纯白底主图/)
  assert.equal(edits[4].background, 'transparent')
  assert.match(edits[5].prompt, /微距/)
  await page.locator('.cm-gallery button').filter({ hasText: '缺少有效透明背景' }).click()
  await page.getByText(/平台实扣 1 点/).waitFor()
  opaque = false
  await click('生产此图')
  await page.getByText(/已检查真实透明通道/).waitFor()
  assert.equal(edits.length, 7)
  await page.getByRole('checkbox', { name: /我已核对 AI/ }).check()
  await click('确认实物一致并定稿')
  await page.getByText('1 / 6 定稿').waitFor()
  const alphaDownload = page.waitForEvent('download')
  await click('导出定稿 ZIP')
  const alphaZip = await JSZip.loadAsync(await readFile(await (await alphaDownload).path()))
  const alphaPng = await alphaZip.file('assets/POSTER/POSTER_alpha.png').async('nodebuffer')
  assert.equal(alphaPng.readUInt32BE(16), 2048)
  assert.ok(alphaPng.includes('trainedAlgorithmicMedia'))
  const alphaManifest = JSON.parse(await alphaZip.file('manifest.json').async('string'))
  assert.equal(alphaManifest.files[0].processing, 'edit')
  assert.equal(alphaManifest.files[0].ai, true)
  // The production batch and SKU constrain navigation, even if other jobs have pending work.
  const scope = page.getByLabel('生产批次', { exact: true })
  await scope.selectOption({ index: 1 })
  assert.equal(await page.locator('.cm-queue button').count(), 2)
  await scope.selectOption('')
  const work = page.getByLabel('审核作业', { exact: true })
  const posterId = await work.inputValue()
  await work.selectOption('original')
  await page.locator('.cm-groups button').filter({ hasText: 'BOT-02' }).click()
  await page.locator('.cm-main h2').filter({ hasText: 'BOT-02' }).waitFor()
  await page.getByLabel('审核作业', { exact: true }).selectOption(posterId)
  await page.locator('.cm-main h2').filter({ hasText: 'POSTER' }).waitFor()
  await page.getByLabel('审核图位').selectOption('detail')
  await page.locator('.cm-director summary').click()
  await click('对照原图审查')
  await page.getByText('需核对轮廓').waitFor()
  assert.equal(director[0].mode, 'review')
  assert.equal(director[0].images.length, 2)
  assert.notEqual(director[0].images[0], director[0].images[1])
  assert.ok(director[0].images.every((src) => src.startsWith('data:image/jpeg;base64,')))
  assert.equal(await page.getByRole('button', { name: '确认实物一致并定稿' }).isEnabled(), false)
  await shot('director-review')
  await page.getByLabel('返工建议').fill('保持侧标和鞋带纹理')
  await click('退回并写入修改要求')
  await page.locator('.cm-pair [data-state=rejected]').waitFor()
  assert.equal(edits.length, 7)
  await click('重新生产')
  await page.locator('.cm-pair [data-state=review]').waitFor()
  assert.match(edits.at(-1).prompt, /保持侧标和鞋带纹理/)
  await click('套图工作台')
  await page.locator('.cm-director summary').click()
  await page.getByLabel('创作目标').selectOption({ index: 1 })
  await click('识别商品并策划此图')
  await click('采纳本图拍摄要求')
  await page.getByText(/已采用本图拍摄要求/).waitFor()
  assert.equal(director[1].mode, 'plan')
  assert.match(director[1].description, /广告点击/)
  assert.equal(edits.length, 8)
  await page.getByLabel('新商品分类').selectOption('goods')
  const nextFiles = page.waitForEvent('filechooser')
  await click('每图一款')
  await (await nextFiles).setFiles([file('CITY.png'), file('OTHER.png', fixture.second)])
  await page.locator('.cm-main h2').filter({ hasText: 'CITY' }).waitFor()
  await page.locator('.cm-board summary').click()
  await page.locator('.cm-board').getByText('vision-plan', { exact: true }).waitFor()
  await click('多模态识别设置')
  await settingsDialog.getByText('已配置独立视觉连接').waitFor()
  assert.equal(await settingsDialog.getByLabel('视觉 API Key').inputValue(), '')
  assert.equal(await settingsDialog.getByLabel('审核模型（可选）').inputValue(), 'vision-review')
  await settingsDialog.getByRole('button', { name: '取消' }).click()
  await click('广告点击')
  await page.getByLabel('目标客户与拍摄意图').fill('通勤跑鞋')
  await click('识别并策划整套')
  await page.getByText('用穿搭和细节说明通勤搭配', { exact: false }).waitFor()
  assert.equal(director[2].mode, 'storyboard')
  assert.equal(director[2].images.length, 1)
  assert.match(director[2].description, /通勤跑鞋/)
  await page.getByLabel('确认改为鞋靴').check()
  await page.getByRole('button', { name: '采纳本款分镜 (2)' }).waitFor()
  await page.getByLabel(/我已核实此卖点/).check()
  await page.getByLabel('穿搭 / 上脚分镜').fill('主脚触地，保留原色鞋带')
  await page.locator('.cm-board').scrollIntoViewIfNeeded()
  await shot('storyboard')
  await click('采纳本款分镜 (3)')
  await page.getByText(/已采纳本款分镜/).waitFor()
  assert.equal(edits.length, 8)
  assert.equal(await page.locator('.cm-gallery button').count(), 3)
  await click('仅生产本款 (3)')
  await page.getByText(/完成 3 张 · 异常 0/).waitFor({ timeout: 45000 })
  assert.match(edits.at(-2).prompt, /主脚触地，保留原色鞋带/)
  assert.match(edits.at(-1).prompt, /双色鞋底/)
  await click('对比审核')
  await click('预审待审图 (3)')
  await page.getByText(/已保存 3 条建议/).waitFor({ timeout: 30000 })
  assert.equal(director.length, 6)
  assert.ok(
    director.slice(-3).every((d) => d.mode === 'review' && d.images.length === 2 && d.description.includes('通勤跑鞋')),
  )
  assert.equal(await page.locator('.cm-queue .cm-verdict').count(), 3)
  await page.locator('.cm-main').evaluate((el) => {
    el.scrollTop = 0
  })
  await shot('audits')
  await page.reload()
  await click('关闭连接设置')
  await click('电商视觉中心')
  await click('对比审核')
  await page.locator('.cm-groups button').filter({ hasText: 'CITY' }).click()
  await page.getByLabel('筛选图位').selectOption('flagged')
  assert.equal(await page.locator('.cm-queue .cm-verdict').count(), 3)
  assert.equal(await page.getByRole('button', { name: '预审待审图 (0)' }).isEnabled(), false)
  assert.equal(await page.getByRole('button', { name: '确认实物一致并定稿' }).isEnabled(), false)
  assert.equal(edits.length, 11)
  assert.equal(director.length, 6)
  await page.getByLabel('预审范围').selectOption('all')
  await page.getByRole('button', { name: '预审待审图 (4)' }).waitFor()
  await page.getByLabel('审核图位').selectOption('feature')
  await page.getByRole('checkbox', { name: /我已核对 AI/ }).check()
  await click('确认实物一致并定稿')
  await page.getByText('2 / 14 定稿').waitFor()
  const setDownload = page.waitForEvent('download')
  await click('导出定稿 ZIP')
  const setZip = await JSZip.loadAsync(await readFile(await (await setDownload).path()))
  const setManifest = JSON.parse(await setZip.file('manifest.json').async('string'))
  assert.ok(setManifest.files.some((f) => f.path.includes('CITY_feature.')))
  assert.deepEqual(
    setManifest.omitted.filter((f) => f.sku === 'CITY').map((f) => f.kind),
    ['main', 'wear'],
  )
  await click('套图工作台')
  await page.locator('.cm-list button').filter({ hasText: 'OTHER' }).click()
  await page.locator('.cm-board summary').click()
  await click('使用手动模板')
  await click('采纳本款分镜 (3)')
  await page.getByText(/已采纳本款分镜/).waitFor()
  assert.equal(director.length, 6)
  assert.equal(edits.length, 11)
  assert.deepEqual(errors, [])
  console.log(
    'Commerce: 2 SKUs, review, cloud reload, mocked AI recovery, 7 partial / 13 delta / 20 full files, hosted reload, rule change, poster upgrade native alpha export, per-SKU storyboard, shot designs, multi-view review, scoped masters, partial preflight, delta retry and custom shot export OK',
  )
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
