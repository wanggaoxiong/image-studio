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
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' })
  page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  page.on('dialog', (d) => d.accept())
  // Accept the commerce confirmation steps inside this isolated, mocked run only.
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const dialog = [...document.querySelectorAll('dialog.studio-dialog[open]')].at(-1)
      if (!dialog || dialog.querySelector('.pc-shell') || ['多模态识别设置','退回返工'].includes(dialog.getAttribute('aria-label')) || window.holdConfirmation) return
      dialog.querySelector('.sd-primary')?.click()
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'aria-label'] })
  })
  const director = []
  await page.route('**/api/commerce/director', async (route) => {
    if (route.request().method() === 'GET') return route.continue()
    const request = route.request().postDataJSON()
    if (request.mode === 'tags') {
      assert.equal(request.images.length, 1)
      return route.fulfill({ json: { tags: ['水瓶', '绿色'] } })
    }
    if (request.mode === 'search') {
      assert.deepEqual(request.images, [])
      return route.fulfill({ json: { tags: ['绿色'], filter: 'source' } })
    }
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
  await page.getByText(/已更新该空间的套餐/).waitFor()
  await page.getByRole('tab', { name: /电商交付/ }).click()
  await page.getByText(/托管 0 批/).waitFor()
  await page.getByLabel('Amazon US 边长').fill('1800')
  await page.getByLabel(/Shopify 实拍图格式/).selectOption('png')
  await click('发布交付规则')
  await page.getByText('已发布第 2 版').waitFor()
  await shot('rules')
  await click('← 工作台')
  const checkNav = async () => {
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.waitFor()
    const buttons = nav.getByRole('button')
    assert.deepEqual(await buttons.allTextContents(), ['创作台', '工作流', '资产库'])
    const bounds = await buttons.evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()))
    assert.ok(bounds.every(b => b.width > 0 && b.x >= 0 && b.right <= page.viewportSize().width))
    assert.ok(Math.abs((bounds[0].left + bounds[2].right) / 2 - page.viewportSize().width / 2) <= 1)
    assert.equal(await page.locator('.studio-appbar :is(.connection-menu,.usage-link)').count(), 0)
  }
  await checkNav()
  await page.locator('.generation-cost .usage-link').waitFor()
  await page.getByText(/生成服务未配置/).waitFor()
  assert.equal(await page.locator('.settings-dialog, .model-controls, .output-model-summary').count(), 0)
  assert.doesNotMatch(await page.locator('.task-panel').innerText(), /多模态识别|多模型对比|生图模型|gpt-image/i)
  await shot('studio')
  // A real save from another tab must not remount the editor underneath a comparison draft.
  const firstSave = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/web-projects'))
  await click('项目菜单')
  await click('保存项目')
  assert.ok((await firstSave).ok())
  const peer = await context.newPage()
  await peer.goto(page.url())
  await peer.locator('.generation-cost .usage-link').waitFor()
  await click('更多操作')
  await click('多模型对比竞技场')
  const draft = page.getByLabel('对比提示词')
  await draft.fill('尚未提交的盲测草稿')
  await page.locator('.arena-quote-detail').first().waitFor()
  await shot('arena-quote')
  let comparison
  await page.route('**/api/images/compare', async (r) => {
    comparison = r.request().postDataJSON()
    await r.fulfill({status:409, json:{error:'测试费率变更，请核对'}})
  })
  const displayedPrices = (await page.locator('.arena-model-card.selected .arena-price-tag').allTextContents()).map(text => Math.round(parseFloat(text) * 10000))
  await click('开始 2 模型横评')
  await page.getByText('测试费率变更，请核对').waitFor()
  assert.deepEqual(comparison.targets.map(t=>t.expectedMaxTotalMicros), displayedPrices)
  assert.equal(comparison.expectedMaxTotalMicros,displayedPrices.reduce((a,b)=>a+b))
  await peer.getByRole('button', { name: '项目菜单' }).click()
  await peer.getByRole('button', { name: '重命名项目' }).click()
  await peer.getByLabel('项目名称').fill('双标签测试单')
  await peer.getByRole('button', { name: '保存名称' }).click()
  await peer.locator('.rename-dialog').waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 730, height: 820 })
  await page.bringToFront()
  await page.setViewportSize({ width: 1440, height: 960 })
  assert.equal(await draft.inputValue(), '尚未提交的盲测草稿')
  const sync = page.waitForResponse((r) => r.url().includes('/api/web-projects/') && r.request().method() === 'GET')
  await page.locator('.arena-v2-dialog').getByRole('button', { name: '关闭', exact: true }).click()
  assert.ok((await sync).ok())
  await page.waitForFunction(() => document.title.includes('双标签测试单'))
  await peer.close()
  await click('算力余额与消费明细')
  const usageBox = await page.locator('.today-popover-panel').boundingBox()
  assert.ok(usageBox.y >= 0 && usageBox.y + usageBox.height <= page.viewportSize().height)
  await page.keyboard.press('Escape')
  await click('项目菜单')
  await page.getByLabel('切换工作空间').waitFor()
  await page.getByLabel('打开项目', { exact:true }).waitFor()
  await shot('project-menu')
  await page.keyboard.press('Escape')
  await click('系统与治理菜单')
  await shot('account')
  await click('切换暗房主题')
  await page.locator('html[data-theme=dark]').waitFor()
  await shot('studio-dark')
  await click('系统与治理菜单')
  await click('切换明亮主题')
  await page.setViewportSize({ width: 920, height: 680 })
  await checkNav()
  await page.locator('.sidebar-collapsed').waitFor()
  await click('系统与治理菜单')
  await click('生图模型设置')
  await page.getByLabel('模型 / Azure 部署名称', { exact: true }).waitFor()
  await click('关闭连接设置')
  await page.setViewportSize({ width: 1440, height: 960 })
  await click('系统与治理菜单')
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
  assert.equal(await page.locator('.model-controls').count(), 0)
  await click('工作流')
  await shot('workflow-menu')
  await click('全部工作流')
  await click('餐饮菜单')
  await click('外卖上新')
  await page.getByRole('button', { name: '进入餐饮菜单工作台' }).waitFor()
  await page.getByText(/餐盒规格/).waitFor()
  assert.equal(await page.getByRole('button', { name: '按方案新建作业' }).count(), 0)
  await click('房源展示')
  await click('软装示意')
  await page.getByText(/保留原始结构/).waitFor()
  await click('电商套图')
  await click('服装穿搭')
  await page.getByText(/平铺正背面/).waitFor()
  await shot('workflow-catalog')
  await click('返回创作台')
  await click('工作流')
  await click('电商套图')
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
  await page.getByLabel('同时保留原文件').check()
  // The catalog is workspace metadata, not a second copy of project images.
  const catalogDialog = page.locator('dialog:has(.pc-shell)')
  await click('空间商品库')
  await catalogDialog.getByRole('button',{name:'导入 CSV'}).waitFor()
  const uploadCsv = page.waitForEvent('filechooser')
  await click('导入 CSV')
  await (await uploadCsv).setFiles({name:'catalog.csv',mimeType:'text/csv',buffer:Buffer.from('SKU,商品名,类目,颜色,卖点\nBOT-01,户外水瓶,家居日用,绿色,便携\nBOT-02,随行水瓶,家居日用,棕色,防滑')})
  await click('确认导入 2 款')
  await catalogDialog.getByText(/已完成 2\/2/).waitFor()
  await shot('product-catalog')
  await catalogDialog.getByLabel('全选本页').check()
  await click('批量归档')
  await catalogDialog.getByText('2 款商品已归档').waitFor()
  await catalogDialog.locator('[data-state=archived]').nth(1).waitFor()
  await catalogDialog.getByLabel('全选本页').check()
  await click('批量恢复')
  await catalogDialog.locator('[data-state=active]').nth(1).waitFor()
  await catalogDialog.getByRole('button',{name:/BOT-01/}).click()
  await click('停售')
  await catalogDialog.getByRole('button',{name:/BOT-01.*停售/}).click()
  assert.equal(await catalogDialog.getByRole('button',{name:'配图加入本单'}).count(),0)
  await click('恢复在用')
  await catalogDialog.getByRole('button',{name:/BOT-01.*在用/}).click()
  const fromCatalog=page.waitForEvent('filechooser')
  await click('配图加入本单')
  await (await fromCatalog).setFiles([file('photo.png')])
  await page.getByText(/已关联空间商品库/).waitFor()
  await click('空间商品库')
  const chooser = page.waitForEvent('filechooser')
  await click('批量配图入单')
  await (await chooser).setFiles([file('BOT-02__front.png', fixture.second)])
  await page.getByText('2 SKU', { exact: true }).waitFor()
  // Explicitly opt into local processing for the original no-AI delivery scenario.
  for (const i of [1, 0]) {
    await page.locator('.cm-list button').nth(i).click()
    assert.equal(await page.getByLabel('生产方式', { exact: true }).inputValue(), 'professional')
    const settings = page.locator('.cm-settings details').first()
    if (!(await settings.evaluate((el) => el.open))) await settings.locator('summary').click()
    for (const name of ['白底主图', '透明底图', '细节特写']) await page.getByLabel(name + '方式').selectOption('local')
  }
  const approveButton = page.getByRole('button', { name: /^(通过并继续|确认定稿)$/ })
  const reviewOption = async (text) => {
    await click('更多审核操作')
    await page.locator('.cm-review-popover').getByRole('button', {name:text,exact:true}).click()
  }
  const approveHere = async () => {
    await approveButton.waitFor()
    if (await approveButton.innerText() === '通过并继续') await reviewOption('仅定稿当前图')
    else await click('确认定稿')
  }
  // A linked order must recheck the catalog, even for local production. Reactivation
  // alone must not silently substitute another revision into the saved order.
  const changeBottleState = async (label, status) => {
    await click('空间商品库')
    await catalogDialog.getByRole('button', {name: /BOT-01/}).click()
    await click(label)
    await catalogDialog.locator(`.pc-product:has([data-state=${status}])`).filter({hasText: 'BOT-01'}).waitFor()
    await catalogDialog.getByLabel('关闭对话框').click()
  }
  await changeBottleState('停售', 'paused')
  await click('生成样张')
  await page.locator('.cm-bottom [role=alert]').filter({hasText: /BOT-01 已停售/}).waitFor()
  await changeBottleState('恢复在用', 'active')
  await click('生成样张')
  await page.locator('.cm-bottom [role=alert]').filter({hasText: /商品资料已变更/}).waitFor()
  await click('空间商品库')
  await catalogDialog.getByRole('button', {name: /BOT-01/}).click()
  await click('同步到本单')
  await page.getByText(/已同步 BOT-01/).waitFor()
  await click('生成样张')
  await approveButton.waitFor()
  assert.equal(await page.locator('.cm-groups button').count(), 2)
  assert.equal(await page.locator('.cm-queue button').count(), 3)
  assert.equal(await page.getByRole('button', { name: '下一张待审' }).count(), 0)
  await shot('review')
  assert.equal(await page.locator('.cm-decisions .cm-danger:visible').count(), 0)
  await click('更多审核操作')
  await page.locator('.cm-review-popover').waitFor()
  await page.keyboard.press('a')
  await page.keyboard.press('Escape')
  await page.locator('.cm-review-popover').waitFor({ state: 'detached' })
  await page.getByText('0 / 6 定稿').waitFor()
  await page.keyboard.press('r')
  await page.getByRole('dialog', {name:'退回返工'}).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', {name:'退回返工'}).waitFor({state:'detached'})
  const manager = page.getByRole('dialog', { name: '管理与回收站' })
  const restoreBin = async () => {
    await click('管理与回收站')
    await click('回收站')
    await manager.getByLabel('全选本页').check()
    await click('恢复所选')
    await manager.getByText(/恢复所选完成/).waitFor()
    await manager.getByLabel('关闭对话框').click()
  }
  await reviewOption('删除成图')
  await page.getByText('暂无母图').waitFor()
  await restoreBin()
  await page.getByAltText('生产母图', {exact:true}).waitFor()
  await reviewOption('移除此图位')
  await page.getByText('0 / 5 定稿').waitFor()
  await restoreBin()
  await page.getByLabel('审核图位').selectOption('main')
  await page.getByText('0 / 6 定稿').waitFor()
  await approveHere()
  await page.getByText('1 / 6 定稿').waitFor()
  await click('生产矩阵')
  const chooseSku = (sku) => page.getByLabel('选择商品 ' + sku, { exact: true })
  await page.getByLabel('查找本单商品').fill('bot-02')
  assert.ok(await page.getByRole('button', {name:'生产所选'}).isDisabled())
  await click('选中全部匹配 (1)')
  assert.ok(await page.getByRole('button', {name:'导出所选 ZIP'}).isDisabled())
  await shot('selected-matrix')
  await page.setViewportSize({width:390,height:844})
  await shot('matrix-narrow')
  assert.ok(await page.locator('.cm-shell').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await page.setViewportSize({ width: 1440,height:960 })
  await click('生产所选 (3)')
  await page.getByText(/完成 3 张 · 异常 0/).waitFor({timeout:45000})
  await click('清除筛选')
  assert.ok(await page.getByRole('button', { name: '生产所选' }).isDisabled())
  assert.ok(await page.getByRole('button', { name: '导出所选 ZIP' }).isDisabled())
  assert.equal(await page.locator('.cm-table tbody tr').first().locator('[data-state=todo]').count(),2)
  await chooseSku('BOT-01').check()
  await page.evaluate(() => {window.holdConfirmation=true})
  await click('导出所选 ZIP')
  assert.deepEqual(await page.locator('.sd-skus label b').allTextContents(), ['BOT-01'])
  await page.keyboard.press('Escape')
  await page.evaluate(() => {window.holdConfirmation=false})
  await click('生产所选 (2)')
  await page.getByText(/完成 2 张 · 异常 0/).waitFor({ timeout: 45000 })
  await click('去审核 (2)')
  await page.locator('.cm-body[data-mode=review]').waitFor()
  assert.equal(await page.locator('.cm-groups button').count(),1)
  await page.getByRole('button',{name:'导出所选 ZIP'}).waitFor()
  await page.getByLabel('预审范围').selectOption('all')
  await click('查看整单')
  assert.equal(await page.getByLabel('预审范围').inputValue(), 'sku')
  assert.equal(await page.locator('.cm-groups button').count(),2)
  await page.getByRole('button',{name:'导出定稿 ZIP'}).waitFor()
  await click('套图工作台')
  await shot('gallery')
  await click('生产矩阵')
  await page.getByLabel('查找本单商品').fill('bot-02')
  assert.equal(await page.locator('.cm-table tbody tr').count(), 1)
  await page.getByLabel('按图位状态筛选商品').selectOption('failed')
  assert.equal(await page.locator('.cm-table tbody tr').count(), 0)
  await click('清除筛选')
  assert.equal(await page.locator('.cm-table tbody tr').count(), 2)
  await shot('matrix')
  await click('管理与回收站')
  await manager.getByLabel('BOT-02').check()
  await click('归档商品')
  await manager.getByText(/归档商品完成/).waitFor()
  await click('已归档商品')
  await manager.getByLabel('全选本页').check()
  await click('恢复所选')
  await manager.getByText(/恢复所选完成/).waitFor()
  await click('本单商品')
  await manager.getByLabel('BOT-02').check()
  await click('删除所选商品')
  await manager.getByText(/已移入回收站/).waitFor()
  await click('回收站')
  await manager.getByLabel('全选本页').check()
  await shot('commerce-bin')
  await click('恢复所选')
  await manager.getByText(/恢复所选完成/).waitFor()
  await manager.getByLabel('关闭对话框').click()
  assert.equal(await page.locator('.cm-table tbody tr').count(), 2)
  await click('跨单查商品')
  await page.getByLabel('跨单查找商品').fill('bot-02')
  await page.locator('.al-product').filter({ hasText: 'BOT-02' }).waitFor()
  assert.equal(await page.locator('.al-product').count(), 1)
  await shot('product-lookup')
  await page.getByRole('button', { name: /原图与版本/ }).click()
  await page.getByRole('button', { name: '返回商品查询' }).waitFor()
  assert.equal(await page.locator('.al-tile').count(), 4)
  await click('返回商品查询')
  assert.equal(await page.getByLabel('跨单查找商品').inputValue(), 'bot-02')
  await click('返回电商套图')
  await page.locator('.cm-body[data-mode="matrix"]').waitFor()
  await page.locator('.cm-shell').getByRole('button', { name: '资产库', exact: true }).click()
  const assets = page.locator('.al-shell')
  await assets.locator('.al-tile').first().waitFor()
  await assets.getByPlaceholder('多个标签用逗号隔开').fill('春季，户外')
  await click('添加标签')
  await assets.getByText('已保存到项目').waitFor()
  await assets.getByRole('searchbox').fill('春季')
  assert.equal(await assets.locator('.al-tile').count(), 1)
  await assets.getByRole('searchbox').fill('')
  const originalDownload = page.waitForEvent('download')
  await click('下载原始文件')
  assert.deepEqual(await readFile(await (await originalDownload).path()), file('BOT-01.png').buffer)
  await shot('library')
  await click('AI 建议标签')
  await assets.getByText(/识别建议已填入/).waitFor()
  assert.equal(await assets.getByPlaceholder('多个标签用逗号隔开').inputValue(), '水瓶，绿色')
  await click('添加标签')
  await assets.getByText('已保存到项目').waitFor()
  await assets.getByRole('searchbox').fill('找到绿色的产品原图')
  await click('AI 理解搜索')
  await assets.getByText(/已提取搜索条件/).waitFor()
  assert.equal(await assets.locator('.al-tile').count(), 1)
  await click('查找相似图 · 本地')
  await assets.getByText(/按本地色彩与构图/).waitFor()
  assert.equal(await assets.locator('.al-tile').count(), 7)
  await click('退出相似图')
  await click('作业台')
  await assets.getByText(/待审核 · 5/).waitFor()
  await assets.getByText('设置项目品牌规范').click()
  await assets.getByLabel('项目品牌规范').fill('不要改动外底分色')
  await click('保存品牌规范')
  await assets.getByText('已保存到项目').waitFor()
  await shot('workbench')
  await click('返回创作台')
  await page.reload()
  await click('资产库')
  await assets.getByRole('searchbox').fill('春季')
  assert.equal(await assets.locator('.al-tile').count(), 1)
  await click('返回创作台')
  await click('工作流')
  await page.locator('.iw-job').filter({ hasText: '继续审核' }).waitFor()
  await shot('workflow-recent')
  await page.locator('.iw-job').click()
  await page.locator('.cm-body[data-mode="review"]').waitFor()
  await approveButton.waitFor()
  const pendingShot = await page.getByLabel('审核图位').inputValue()
  await click('全部工作流')
  await click('返回电商套图')
  await page.locator('.cm-body[data-mode="review"]').waitFor()
  assert.equal(await page.getByLabel('审核图位').inputValue(), pendingShot)
  await click('套图工作台')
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
  await click('生产矩阵')
  await chooseSku('BOT-02').check()
  await page.evaluate(() => {window.holdConfirmation=true})
  await click('生产所选 (1)')
  const quoteDialog = page.getByRole('dialog', {name:'确认生产'})
  assert.match(await quoteDialog.innerText(), /生产商品：BOT-02/)
  assert.doesNotMatch(await quoteDialog.innerText(), /BOT-01/)
  await page.keyboard.press('Escape')
  await page.evaluate(() => {window.holdConfirmation=false})
  assert.equal(requests.length, 0)
  await chooseSku('BOT-02').uncheck()
  assert.ok(await page.getByRole('button', {name:'生产所选'}).isDisabled())
  await click('套图工作台')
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
  await approveHere()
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
  await reviewOption('调整本款设置')
  await page.getByLabel('商品落地位置').selectOption('85')
  await click('对比审核')
  await click('复用原底片 · 不扣算力')
  await page.getByText(/找不到匹配的背景底片/).waitFor()
  matchingPlate = true
  await click('复用原底片 · 不扣算力')
  await page.getByText(/已使用原底片重新合成/).waitFor()
  assert.equal(requests.length, 2)
  await approveHere()
  await page.getByText('2 / 8 定稿').waitFor()
  await page.getByLabel('审核图位').selectOption('alpha')
  await click('深底检查')
  assert.equal(await page.locator('.cm-pair').getAttribute('data-dark'), 'true')
  await approveHere()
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
    await page.getByLabel('全选本页商品').check()
    await page.locator('.cm-table [data-state=review]').first().click()
    const continues = (await approveButton.innerText()) === '通过并继续'
    const shotBefore = await page.getByLabel('审核图位').inputValue()
    await approveButton.click()
    await page.getByText(`${n} / 8 定稿`).waitFor()
    if (continues) assert.notEqual(await page.getByLabel('审核图位').inputValue(),shotBefore)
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
  await page.getByLabel('全选本页商品').check()
  const complete = page.waitForEvent('download', { timeout: 60000 })
  await click('导出所选 ZIP')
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
  const retainedDownload = page.waitForEvent('download')
  await click('下载留存原包 V3')
  assert.deepEqual(await readFile(await (await retainedDownload).path()), await readFile(completePath))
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
  assert.equal(await exportDialog.locator('.sd-skus input:checked').count(), 2)
  await click('仅当前款')
  // Put a real dark pixel patch into just the first Shopify file before encoding.
  const strict = exportDialog.getByLabel('本次严格校验全部主图')
  assert.equal(await strict.isChecked(), false)
  await strict.check()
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
  await blocked.getByText(/严格校验：主图外沿 4 px/).waitFor({ timeout: 30000 })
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
    {
      sku: chosenSku,
      kind: 'main',
      platform: 'Shopify',
      reason: '严格校验：主图外沿 4 px 有 32 个非纯白像素，最低通道值 0/255',
    },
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
  // An approved near-white master remains deliverable by default. Simulate the final file, not a model verdict.
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      if (this.width === 2048 && args[1] === 'image/png') {
        HTMLCanvasElement.prototype.toBlob = original
        const ctx = this.getContext('2d')
        ctx.fillStyle = '#fcfcfc'
        ctx.fillRect(0, 0, this.width, 4)
      }
      return original.apply(this, args)
    }
  })
  const withWarnings = page.waitForEvent('download', { timeout: 60000 })
  await click('导出定稿 ZIP')
  const warningZip = await JSZip.loadAsync(await readFile(await (await withWarnings).path()))
  const advisory = JSON.parse(await warningZip.file('manifest.json').async('string'))
  assert.equal(advisory.omitted.length, 0)
  assert.equal(advisory.files.length, 14)
  const warned = advisory.files.find((f) => f.visualWarnings?.length)
  assert.ok(warningZip.file(warned.path))
  assert.match(warned.visualWarnings[0], /252\/255/)
  await page.getByText(/视觉提醒 · 1 份/).waitFor()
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
  await approveButton.waitFor()
  assert.equal(await approveButton.isEnabled(), false)
  assert.match(requests[2].prompt, /成年女性.*慢跑/)
  assert.equal(requests[2].kind, 'edit')
  assert.equal(requests[2].images.length, 2)
  await click('退回返工')
  await shot('return-dialog')
  await page.getByLabel('退回原因').selectOption('文字或商标不一致')
  await click('确认退回这一张')
  await page.getByText(/返工记录/).waitFor()
  await click('重新生产')
  await reviewOption('恢复上一版')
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
  await approveButton.waitFor()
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
  await reviewOption('调整本款设置')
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
  assert.equal(await approveButton.isEnabled(), false)
  await page.getByRole('checkbox', { name: /我已核对 AI/ }).check()
  await approveHere()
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
  await click('展开两侧设置')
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
  await approveButton.waitFor()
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
  await click('工作流')
  await click('电商套图')
  await click('生产矩阵')
  await page.route('**/api/jobs?key=*', (route) => route.fulfill({ json: { jobs } }))
  await page.route('**/api/jobs/hosted-*', (route) => {
    const job = jobs.find((j) => route.request().url().endsWith(j.jobId))
    return route.fulfill({ json: { ...job, result: { jobId: job.jobId, images: [{ dataUrl: fixture.src }] } } })
  })
  await click(`同步云端结果 (${jobs.length})`)
  await page.getByText(new RegExp(`完成 ${jobs.length} 张 · 异常 0`)).waitFor({ timeout: 45000 })
  assert.equal(batchPosts, 1)
  await click('返回创作台')
  await page.route('**/api/jobs?projectId=*', route => route.fulfill({ json: {
    jobs: jobs.map(j => ({ ...j, stage: '已完成', createdAt: new Date().toISOString() })), more: false,
  } }))
  await click('系统与治理菜单')
  await page.getByRole('button', { name: /云端任务/ }).click()
  const cloud = page.locator('.cloud-jobs')
  await cloud.locator('.job-thumb img').first().waitFor()
  assert.equal(await cloud.locator('.job-thumb img').count(), 4)
  await shot('job-previews')
  await cloud.locator('.job-thumb').first().click()
  await cloud.getByAltText('第一张原始输出').waitFor()
  await cloud.getByRole('button', { name: '关闭' }).click()
  await page.unroute('**/api/jobs?projectId=*')
  await click('工作流')
  await click('电商套图')
  await click('对比审核')
  await page.getByLabel('审核图位').selectOption('main')
  await page
    .locator('.cm-pair')
    .getByText(/白底主图 · 待审核 · AI 直出/)
    .waitFor()
  assert.equal(await approveButton.isEnabled(), false)
  await page.setViewportSize({width:1280,height:910})
  const sidebar = page.locator('.cm-right')
  await shot('review-actions')
  assert.equal(await sidebar.locator('button:visible').count(),4)
  assert.equal(await sidebar.evaluate(el => el.scrollHeight > el.clientHeight + 1),false)
  await click('更多审核操作')
  const menu = page.locator('.cm-review-popover')
  await menu.getByRole('button',{name:'重新生产'}).waitFor()
  assert.ok(await menu.getByRole('button',{name:'仅定稿当前图'}).isDisabled())
  await shot('review-more')
  await page.keyboard.press('ArrowDown')
  assert.equal(await menu.locator('button:focus').innerText(),'重新生产')
  await page.keyboard.press('Escape')
  await click('下一张待审')
  assert.notEqual(await page.getByLabel('审核图位').inputValue(),'main')
  await page.getByText('0 / 5 定稿').waitFor()
  await page.getByLabel('审核图位').selectOption('main')
  await page.setViewportSize({width:375,height:812})
  await approveButton.scrollIntoViewIfNeeded()
  assert.equal(await sidebar.evaluate(el => el.scrollWidth > el.clientWidth + 1),false)
  await click('更多审核操作')
  const bounds = await menu.boundingBox()
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 375 && bounds.y + bounds.height <= 812)
  await page.keyboard.press('Escape')
  await page.setViewportSize({width:980,height:680})
  await shot('review-narrow')
  assert.equal(await sidebar.evaluate(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1),false)
  await page.setViewportSize({width:1440,height:960})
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
  // Batch-remove both orders, including an archived order, and reopen the retained ZIP after a reload.
  await click('管理与回收站')
  await click('任务单')
  assert.equal(await manager.locator('.cm-manager-rows label').count(),2)
  await manager.getByLabel('全选本页').check()
  await click('删除任务单')
  await manager.getByText(/已移入回收站/).waitFor()
  await page.reload()
  await click('资产库')
  await click('交付中心')
  const retained = page.waitForEvent('download')
  await assets.locator('article').filter({hasText:'首批套图 · V3'}).getByRole('button',{name:'下载留存原包 V3'}).click()
  assert.deepEqual(await readFile(await (await retained).path()), await readFile(completePath))
  await page.reload()
  await click('工作流')
  await click('电商套图')
  await restoreBin()
  await page.getByText('2 SKU', { exact: true }).waitFor()
  await page.locator('.cm-order summary').click()
  await page.getByLabel('任务单名称').fill('临时测试单')
  await click('按方案新建')
  await page.getByText('从一件商品开始').waitFor()
  await click('管理与回收站')
  await click('任务单')
  await manager.getByLabel('临时测试单').check()
  await click('删除任务单')
  await manager.getByText(/已移入回收站/).waitFor()
  await click('回收站')
  await manager.getByLabel('全选本页').check()
  await click('彻底删除')
  await manager.getByText(/彻底删除完成/).waitFor()
  assert.equal(await manager.locator('.cm-manager-rows label').count(),0)
  await manager.getByLabel('关闭对话框').click()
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
  await page.getByRole('button',{ name: '移除此图位', exact:true }).waitFor()
  await shot('failed-shot')
  await reviewOption('清除失败记录')
  await page.getByText('暂无母图').waitFor()
  assert.equal(edits.length, 6)
  await restoreBin()
  opaque = false
  await click('重新生成')
  await page.getByText(/已检查真实透明通道/).waitFor()
  assert.equal(edits.length, 7)
  await page.getByRole('checkbox', { name: /我已核对 AI/ }).check()
  await approveHere()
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
  assert.equal(await approveButton.isEnabled(), false)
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
  assert.match(director[2].description, /不要改动外底分色/)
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
  await click('工作流')
  await click('电商套图')
  await click('对比审核')
  await page.locator('.cm-groups button').filter({ hasText: 'CITY' }).click()
  await page.getByLabel('筛选图位').selectOption('flagged')
  assert.equal(await page.locator('.cm-queue .cm-verdict').count(), 3)
  assert.equal(await page.getByRole('button', { name: '预审待审图 (0)' }).isEnabled(), false)
  assert.equal(await approveButton.isEnabled(), false)
  assert.equal(edits.length, 11)
  assert.equal(director.length, 6)
  await page.getByLabel('预审范围').selectOption('all')
  await page.getByRole('button', { name: '预审待审图 (4)' }).waitFor()
  await page.getByLabel('审核图位').selectOption('feature')
  await page.getByRole('checkbox', { name: /我已核对 AI/ }).check()
  await approveHere()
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
  await click('全部工作流')
  await page.evaluate(() => {
    window.holdConfirmation = true
  })
  await click('保存当前作业方案')
  await page.getByLabel('方案名称', { exact: true }).fill('团队方案 A')
  await click('保存方案')
  await page.getByRole('dialog', { name: '保存当前作业方案' }).waitFor({ state: 'detached' })
  const savedPreset = await page.getByLabel('项目方案', { exact: true }).inputValue()
  assert.match(savedPreset, /^preset-/)
  await shot('project-presets')
  await page.getByLabel('新任务单名称').fill('独立上新任务')
  await click('按方案新建作业')
  await page.getByText(/任务单 · 独立上新任务/).waitFor()
  await page.locator('.cm-order summary').click()
  assert.equal(await page.locator('.cm-list button').count(), 0)
  await click('交付记录')
  await click('套图工作台')
  assert.equal(await page.getByRole('button', { name: '套图工作台', exact: true }).getAttribute('aria-pressed'), 'true')
  await page.getByLabel('切换任务单').selectOption('original')
  await page.locator('.cm-list button').first().waitFor()
  await click('返回创作台')
  await page.reload()
  await click('工作流')
  await click('全部工作流')
  await page.getByLabel('项目方案', { exact: true }).selectOption(savedPreset)
  await click('删除方案')
  await page.getByText('选择已保存方案 (0)').waitFor({ state: 'attached' })
  assert.equal(director.length, 6)
  assert.equal(edits.length, 11)
  await click('返回创作台')
  // Exercise the mobile editor handoff, including a narrow trigger near the edge of the screen.
  await page.setViewportSize({ width: 375, height: 812 })
  await page.locator('.mobile-lite-shell').waitFor()
  await checkNav()
  await shot('studio-phone')
  await click('工作流')
  const menuRect = await page.locator('.iw-menu').boundingBox()
  assert.ok(menuRect.x >= 0 && menuRect.x + menuRect.width <= 375)
  await shot('workflow-phone-menu')
  await click('全部工作流')
  await page.locator('.iw-catalog').waitFor()
  await shot('workflow-phone')
  assert.equal(await page.locator('.iw-catalog').evaluate((el) => el.scrollWidth > el.clientWidth + 1), false)
  await click('返回创作台')
  await page.locator('.mobile-lite-shell').waitFor()
  await page.setViewportSize({ width: 1440, height: 960 })
  // Isolated synthetic config and jobs, including one result from free creation.
  await page.route('**/api/config', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), requiresSetup: false } })
  })
  await page.reload()
  await page.locator('.generation-cost').getByText(/最多 .*点/).waitFor()
  await shot('studio-ready')
  await page.getByRole('button', { name: /^开始文生图/ }).click()
  await page.getByRole('button', { name: /转为电商套图/ }).click()
  await click('家居陈列')
  await shot('workflow-transfer')
  const restrictedVision = route => route.request().method() === 'GET'
    ? route.fulfill({ json: { available: false, restricted: true } })
    : route.fallback()
  await page.route('**/api/commerce/director', restrictedVision)
  await click('带入成片并新建')
  await page.locator('.cm-list button').filter({ hasText: '创作参考-01' }).waitFor()
  assert.equal(await page.getByLabel('行业方案').inputValue(), 'goods-v1')
  assert.equal(await page.locator('.cm-gallery button').count(), 4)
  const manualBoard = page.locator('.cm-board')
  await manualBoard.getByText('分镜模板', { exact: true }).click()
  assert.ok(await manualBoard.getByRole('button', { name: '使用手动模板' }).isEnabled())
  assert.doesNotMatch(await manualBoard.innerText(), /识别并策划整套|模型|多模态识别设置/)
  await page.unroute('**/api/commerce/director', restrictedVision)
  assert.equal(edits.length, 12)
  assert.equal(director.length, 6)
  await page.locator('.cm-shell').getByRole('button', { name: '资产库', exact: true }).click()
  await assets.getByRole('searchbox').fill('创作参考-01')
  await assets.getByRole('button', { name: /来自创作台/ }).click()
  await assets.getByText(/关联成果 · 1/).waitFor()
  await click('返回创作台')
  await page.getByRole('button', { name: /转为电商套图/ }).waitFor()
  // Two offline production workbenches; verify real rendered JPEG, revision and acceptance after reload.
  for (const [label, fields] of [
    ['餐饮菜单', { 菜品名称: '香煎蔬菜', 门店名称: '示范门店', 实价与份量: '28 元 / 份' }],
    ['房源展示', { 房源标题: '湖畔小居', 区域与房型: '北区 · 两居室', 面积与房间说明: '89 ㎡ · 客厅' }],
  ]) {
    await click('工作流')
    await click(label)
    await page.getByLabel('行业实拍图').setInputFiles(file('example.png'))
    await page.locator('.ib-proof img').waitFor()
    for (const [name, text] of Object.entries({ ...fields, 跟进人: '项目一组' }))
      await page.getByLabel(name, { exact: true }).fill(text)
    await click('预览排版')
    await click('提交审核')
    await page.getByLabel('审核意见 / 客户反馈').fill('核对标题')
    await click('退回修改')
    await click('从此版返工')
    await click('预览排版')
    await click('提交审核')
    await click('核对并定稿')
    const fileEvent = page.waitForEvent('download')
    await click('下载定稿 JPG')
    const jpg = await readFile(await (await fileEvent).path())
    assert.equal(jpg.readUInt16BE(), 0xffd8)
    await click('登记已发送')
    await click('登记客户验收')
    await page.getByRole('button', { name: 'V2 · 客户已验收' }).waitFor()
    await shot(label === '餐饮菜单' ? 'menu' : 'property')
    await click('返回创作台')
  }
  await page.reload()
  await click('资产库')
  await click('交付中心')
  await page.getByRole('button', { name: /香煎蔬菜 V2/ }).waitFor()
  await page.getByRole('button', { name: /湖畔小居 V2/ }).waitFor()
  await shot('archive-downloads')
  await click('生产分析')
  await shot('analytics')
  await assets.getByRole('button', { name: '资产库', exact: true }).click()
  await page.setViewportSize({ width: 375, height: 812 })
  await shot('library-phone')
  assert.ok(await page.locator('.al-body').evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
  assert.ok((await assets.locator('.al-tile').first().boundingBox()).y < 600)
  await page.getByLabel('筛选资产状态').selectOption('accepted')
  await assets.locator('.al-tile').first().click()
  await click('↑ 返回图片列表')
  assert.deepEqual(errors, [])
  console.log(
    'Commerce: cross-tab arena + quote ceilings, recycle/restore/purge, detached ZIP, 2 SKUs, review, cloud reload, mocked AI recovery, 7 partial / 13 delta / 20 full files, hosted reload, rule change, poster upgrade native alpha export, per-SKU storyboard, shot designs, multi-view review, scoped masters, strict/advisory preflight, delta retry, workflow navigation, project presets, mobile handoff, artwork transfer, asset library, originals, ZIP retention, mock tags/search, local similarity, brand rules, menu/property revisions, acceptance, analytics and mobile filters OK',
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
