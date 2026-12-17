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
async function cloud() {
  const data=join(tmp,'saas');await fs.mkdir(data)
  const child=fork(join(root,'desktop/server.mjs'),[],{ cwd:root,env:{HOST:'127.0.0.1', PORT:'0',STUDIO_MODE:'saas',DATA_DIR:data,CONFIG_PATH:join(data,'config.json'),IMAGE_STUDIO_MASTER_KEY:randomBytes(32).toString('hex')} })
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
    await select.selectOption('pro');await page.getByText(/已更新客户套餐/).waitFor()
    assert.ok(resources.some(r=>r.startsWith('/ops/assets/')))
    assert.ok(!resources.some(r=>r.startsWith('/assets/') || r.startsWith('/api/web-projects')))
    await shot(page,'ops')
    await click(page,'← 工作台'); await click(page,'系统与治理菜单'); await click(page,'版本与授权')
    const center=page.locator('.edition-center')
    await center.locator('h3').filter({hasText:'Cloud Pro'}).waitFor()
    await shot(page,'cloud-pro')
    console.log('SaaS: separate ops bootstrap → Pro plan → workspace edition OK')
  } finally {
    await browser?.close()
    if(child.connected) { const exit=once(child,'exit');child.send('studio:shutdown');await exit }
  }
}
try {
  await desktop();await cloud();assert.deepEqual(errors,[])
} finally { await fs.rm(tmp,{recursive:true,force:true}) }
