// Runs only against an isolated desktop profile and a disposable loopback tenant.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadPlaywright, electronOptions, root } from './runtime.mjs'
import { licenseFixture } from '../fixtures/license.mjs'

const pw = await loadPlaywright()
const tmp = await fs.mkdtemp(join(tmpdir(),'studio-commercial-ui-'))
const click = (page,name) => page.getByRole('button',{ name,exact:true }).click()
const shot = async (page,name) => {
  if (process.env.STUDIO_QA_DIR) await page.screenshot({path:join(process.env.STUDIO_QA_DIR,`${name}.png`),scale:'css'})
}
const errors=[]
function observe(page) {
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>errors.push(e.message))
}
async function desktop() {
  const dir=join(tmp,'desktop'); await fs.mkdir(dir)
  const opts=electronOptions(dir)
  const {key,issue}=licenseFixture()
  Object.assign(opts.env,{ STUDIO_LICENSE_PUBLIC_KEY:key, STUDIO_OFFLINE:'1',IMAGE_STUDIO_MASTER_KEY:randomBytes(32).toString('hex') })
  const input=process.env.STUDIO_PREVIEW_LICENSES
  if (!opts.args.length && !input) throw Error('成品验收请指定 STUDIO_PREVIEW_LICENSES')
  const files={}
  for (const edition of ['pro','renew','enterprise']) {
    files[edition]=join(input || tmp,`${edition}.json`)
    if (!input) await fs.writeFile(files[edition],issue(edition==='renew'?'pro':edition,new Date(Date.now()+(edition==='renew'?7200000:3600000)).toISOString()))
  }
  files.invalid=join(tmp,'invalid.json')
  await fs.writeFile(files.invalid,licenseFixture().issue())
  let app
  const launch=async()=>{
    app=await pw._electron.launch(opts)
    const page=await app.firstWindow();observe(page)
    await click(page,'系统与治理菜单');await click(page,'版本与授权')
    return page
  }
  try {
    const page=await launch()
    const center=page.locator('.edition-center')
    await center.getByText('Local Free',{exact:true}).waitFor()
    if(input) await center.getByText(/仅供验收/).waitFor()
    const choose=async(file,confirm=true)=>{
      await app.evaluate(({dialog},{file,confirm})=>{
        dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})
        dialog.showMessageBox=async()=>({response:confirm?1:0})
      },{file,confirm})
      await click(page,'导入或续期离线授权')
      await center.getByRole('button',{name:'导入或续期离线授权'}).waitFor()
    }
    await choose(files.pro,false)
    await assert.rejects(fs.stat(join(dir,'studio-license.json')), {code:'ENOENT'})
    await choose(files.pro); await center.getByText('Local Pro',{exact:true}).waitFor();await shot(page,'local-pro')
    const term=await center.locator('.edition-summary p').innerText()
    await choose(files.renew)
    await center.locator('.edition-summary p').filter({hasNotText:term}).waitFor()
    await choose(files.invalid); await center.getByRole('alert').filter({hasText:'签名无效'}).waitFor()
    await center.getByText('Local Pro',{exact:true}).waitFor()
    await choose(files.enterprise);await center.getByText('Enterprise',{exact:true}).waitFor()
    await app.close();app=null
    const reopened=await launch();await reopened.locator('.edition-center h3').filter({hasText:'Enterprise'}).waitFor()
    await shot(reopened,'enterprise')
    console.log('Desktop: Free → cancel → Pro → renew → reject invalid → Enterprise → restart OK')
  } finally { await app?.close() }
}
async function onlineDesktop(base, ops) {
  const dir = join(tmp,'online'); await fs.mkdir(dir)
  const opts = electronOptions(dir)
  if (!opts.args.length) return // Packaged clients never accept an environment override.
  Object.assign(opts.env,{STUDIO_ACTIVATION_ORIGIN:base,AZURE_OPENAI_BASE_URL:base,AZURE_OPENAI_API_KEY:'qa-only',STUDIO_OFFLINE:'0',IMAGE_STUDIO_MASTER_KEY:randomBytes(32).toString('hex')})
  await ops.getByLabel('客户编号',{exact:true}).fill('online-QA')
  await ops.getByLabel('新订单号').fill('QA-002')
  await ops.getByLabel('授权方式').selectOption('online')
  await click(ops,'创建订单')
  await click(ops,'生成一次性激活码')
  const status = ops.locator('.license-orders [role=status]').filter({hasText:'一次性激活码'})
  const code = (await status.innerText()).split('：').at(-1)
  let app
  async function open() {
    app = await pw._electron.launch(opts)
    const page = await app.firstWindow(); observe(page)
    await click(page,'系统与治理菜单'); await click(page,'版本与授权')
    return page
  }
  try {
    const page = await open()
    await page.getByLabel('一次性激活码').fill(code); await click(page,'在线激活')
    await page.locator('.edition-center h3').filter({hasText:'Local Pro'}).waitFor()
    await click(ops,'查询最近 100 单'); await ops.getByText(/在线 1\/1 台/).waitFor()
    await shot(ops,'devices')
    await app.close(); app = null
    const restarted = await open()
    await restarted.locator('.edition-center h3').filter({hasText:'Local Pro'}).waitFor()
    await shot(restarted,'online-pro')
    await click(ops,'解绑设备'); await ops.getByText(/在线 0\/1 台/).waitFor()
    await click(restarted,'刷新授权')
    await restarted.locator('.edition-center h3').filter({hasText:'Local Free'}).waitFor()
    console.log('Online: code → device → restart → remote unbind → Local Free OK')
  } finally { await app?.close() }
}
async function cloud() {
  const data=join(tmp,'saas');await fs.mkdir(data)
  const child=fork(join(root,'desktop/server.mjs'),[],{ cwd:root,env:{HOST:'127.0.0.1', PORT:'0',STUDIO_MODE:'saas',PAYMENT_WEBHOOK_SECRET:randomBytes(32).toString('hex'),DATA_DIR:data,CONFIG_PATH:join(data,'config.json'),IMAGE_STUDIO_MASTER_KEY:randomBytes(32).toString('hex')} })
  let browser
  try {
    const [{readyPort}]=await once(child,'message',{signal:AbortSignal.timeout(10000)})
    const base=`http://127.0.0.1:${readyPort}`
    browser=await pw.chromium.launch({executablePath:process.env.PLAYWRIGHT_BROWSER || pw.chromium.executablePath(),headless:true})
    const page=await browser.newPage({viewport:{width:1440,height:960}});observe(page)
    const resources=[]
    page.on('request',req=>resources.push(new URL(req.url()).pathname))
    await page.goto(base+'/ops')
    await page.getByPlaceholder('如 admin').fill('preview')
    await page.getByPlaceholder('至少 8 位字符').fill(randomBytes(24).toString('hex')+'Z!')
    await click(page,'完成创建')
    await page.getByRole('heading',{name:'运营驾驶舱'}).waitFor()
    const select=page.getByLabel(/主空间 套餐档位/)
    await select.selectOption('pro');await page.getByText(/已更新该空间的套餐/).waitFor()
    assert.ok(resources.some(r=>r.startsWith('/ops/assets/')))
    assert.ok(!resources.some(r=>r.startsWith('/assets/') || r.startsWith('/api/web-projects')))
    await shot(page,'ops')
    const loggedOut = await browser.newPage()
    await loggedOut.goto(base + '/ops/')
    await loggedOut.getByPlaceholder('至少 8 位字符').waitFor()
    assert.equal(await loggedOut.getByRole('tab', {name:'口令'}).getAttribute('aria-selected'), 'true')
    await loggedOut.close()
    await page.getByLabel('查找客户空间').fill('not-here')
    await page.getByText(/未找到客户空间/).waitFor()
    await page.getByLabel('查找客户空间').fill('preview')
    await select.waitFor()
    await page.getByLabel('查找客户空间').fill('')
    await page.getByRole('tab',{name:/认证与验证码/}).click()
    await page.getByRole('tab',{name:/账号与邀请/}).click()
    await page.getByLabel('查找账号').fill('preview')
    await page.locator('.td-list-row').filter({hasText:'preview'}).first().waitFor()
    await page.getByRole('tab',{name:/模型池/}).click()
    await page.getByLabel(/首次注册赠点/).fill('0')
    await click(page,'保存定价与预算')
    await page.getByText(/注册赠点已关闭/).waitFor()
    await page.getByRole('tab',{name:/分享举报/}).click()
    await page.getByText(/本页没有被举报/).waitFor()
    await page.getByRole('tab',{name:/SRE 审计/}).click()
    await page.getByText(/暂无请求 Trace 记录/).waitFor()
    await page.getByRole('tab',{name:/版本发布/}).click()
    await page.getByText(/刷新时采样/).waitFor()
    await page.route('**/api/admin/releases?force=1', r=>r.fulfill({json:{ ok:true, releases:[] }}))
    await click(page,'检查 GitHub 发布')
    await page.getByText(/未发现可见的发布版本/).waitFor()
    await page.getByRole('tab',{name:/商业总账/}).click()
    page.on('dialog', d => d.accept())
    const workspace = page.getByLabel(/^客户空间/).first()
    await workspace.selectOption({index:1})
    await page.getByLabel('网关编号').fill('qa')
    await page.getByLabel('每期金额（分）').fill('1000')
    await click(page,'建立续费协议')
    await page.getByText(/已结算 0 期/).waitFor()
    await click(page,'停止接收续费')
    await page.getByText(/已结算 0 期.*已停止/).waitFor()
    console.log('Billing: agreement creation and cancellation OK')
    await page.getByRole('tab',{name:/桌面授权/}).click()
    await page.getByLabel('客户编号',{exact:true}).fill('QA')
    await page.getByLabel('新订单号').fill('QA-001')
    await click(page,'创建订单')
    await page.getByText('待签发',{exact:true}).waitFor()
    await shot(page,'orders')
    await onlineDesktop(base,page)
    await click(page,'← 工作台'); await page.locator('.studio-nav').waitFor(); await click(page,'系统与治理菜单'); await click(page,'版本与授权')
    const center=page.locator('.edition-center')
    await center.locator('h3').filter({hasText:'Cloud Pro'}).waitFor()
    await shot(page,'cloud-pro')
    console.log('SaaS: separate ops bootstrap → Pro plan → workspace edition OK')

    // Preview the creator UI with each account policy. No connection is saved and no model is called.
    const creatorProduct = product => ({...product, platform:false, service:false, workspaceAdmin:false, manageMembers:false})
    await page.route('**/api/system/pulse', async route => {
      const response = await route.fetch()
      const pulse = await response.json()
      await route.fulfill({response, json:{...pulse, product:creatorProduct(pulse.product)}})
    })
    await page.route('**/api/auth/status', async route => {
      const response = await route.fetch()
      const auth = await response.json()
      await route.fulfill({response, json:{
        ...auth, user:{...auth.user, isPlatformSuperadmin:false},
        activeWorkspace:{...auth.activeWorkspace, kind:'personal', memberRole:'creator'},
        product:creatorProduct(auth.product),
      }})
    })
    for (const allowSessionByok of [false, true]) {
      await page.route('**/api/config', async route => {
        const response = await route.fetch()
        await route.fulfill({response, json:{
          ...await response.json(), profiles:[], canEdit:false, allowSessionByok, requiresSetup:true,
        }})
      })
      await page.reload()
      await page.getByText('生成服务暂不可用，请联系管理员。').waitFor()
      assert.equal(await page.locator('.settings-dialog,.model-controls,.output-model-summary').count(),0)
      assert.equal(await page.getByRole('button',{name:'开始文生图'}).isDisabled(),true)
      await click(page,'系统与治理菜单')
      const menu = page.locator('.toolbar-popover')
      assert.doesNotMatch(await menu.innerText(),/生图模型设置|多模态识别设置|创始人运营驾驶舱/)
      const personal = menu.getByRole('button',{name:'自备密钥（仅当前会话）'})
      assert.equal(await personal.count(),allowSessionByok ? 1 : 0)
      if (allowSessionByok) {
        await personal.click()
        await page.getByRole('button',{name:'仅在本次会话启用'}).waitFor()
        assert.equal(await page.locator('.settings-profiles').count(),0)
        assert.doesNotMatch(await page.locator('.settings-dialog').innerText(),/使用所选环境|保存在当前服务端|导出全部|删除环境/)
        await click(page,'关闭连接设置')
      } else {
        await shot(page,'creator-menu')
        await page.keyboard.press('Escape')
      }
      await page.unroute('**/api/config')
    }
    await click(page,'算力余额与消费明细')
    await click(page,'查看充值与消费账单明细…')
    const account = page.getByRole('tablist',{name:'个人算力分页'})
    await account.waitFor()
    assert.equal(await account.getByRole('tab',{name:'消费明细'}).getAttribute('aria-selected'),'true')
    assert.equal(await account.getByRole('tab').evaluateAll(nodes => new Set(nodes.map(n=>n.offsetTop)).size),1)
    await shot(page,'personal-billing')
    console.log('SaaS: creator with unavailable service, optional session-only connection and no admin controls OK')
  } finally {
    await browser?.close()
    if(child.connected) { const exit=once(child,'exit');child.send('studio:shutdown');await exit }
  }
}
try {
  await desktop();await cloud();assert.deepEqual(errors,[])
} finally { await fs.rm(tmp,{recursive:true,force:true}) }
