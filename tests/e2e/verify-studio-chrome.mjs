import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdtemp,mkdir} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import {root,loadPlaywright,electronOptions,browserOptions} from './runtime.mjs'
import {renameProject,projectAction,projectMenu,saveProject,connectionMenu,switchProject,workAction} from './studio-ui.mjs'
const require=createRequire(import.meta.url)
const pw=await loadPlaywright()
const {createHistoryStore}=require('../../desktop/history-store.cjs')
const userData=await mkdtemp(path.join(os.tmpdir(),'image-new-chrome-e2e-')),output=path.join(root,'output/verification')
await mkdir(output,{recursive:true})
let app,page;const errors=[]
const until=async fn=>{for(let n=0;n<250;n++){if(await fn())return;await new Promise(resolve=>setTimeout(resolve,40))}throw new Error('Condition timed out')}
async function start(){app=await pw._electron.launch(electronOptions(userData));page=await app.firstWindow();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message))}
async function stop(){if(!app)return;const exited=new Promise(resolve=>app.process().once('exit',resolve));await app.evaluate(({app})=>{setTimeout(()=>app.quit(),0)});await exited;app=null}
async function settled(){await until(async()=>await page.locator('.project-save-status').getAttribute('title')==='已保存到本机')}
async function layout(){return page.evaluate(()=>{const bar=document.querySelector('.studio-appbar').getBoundingClientRect(),head=document.querySelector('.stage-head-stack').getBoundingClientRect(),body=document.querySelector('.compare-layout').getBoundingClientRect(),surface=document.querySelector('.compare-surface').getBoundingClientRect(),actions=[...document.querySelectorAll('.studio-workbar button')].filter(x=>x.getClientRects().length).map(x=>x.getBoundingClientRect());return{bar:bar.height,workbar:document.querySelector('.studio-workbar').getBoundingClientRect().height,headerBottom:head.bottom,bodyTop:body.top,preview:surface.height,viewport:innerWidth,actionCenterSpread:Math.max(...actions.map(x=>x.y+x.height/2))-Math.min(...actions.map(x=>x.y+x.height/2)),overflow:actions.some(x=>x.right>innerWidth)}})}
try{
  await start();await page.getByRole('button',{name:'新建项目开始',exact:true}).click();await page.getByLabel('Endpoint',{exact:true}).fill('https://example.invalid/openai/v1');await page.getByLabel('API Key',{exact:true}).fill('NO-REAL-KEY');await page.getByRole('button',{name:'保存并设为当前',exact:true}).click()
  const longName='秋季商品素材与人物透明贴纸交付项目 · 跨渠道宣传最终版本'
  await renameProject(page,longName);await settled()
  assert.equal(await page.locator('.project-current-name').innerText(),longName)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1240,820))
  const small=await layout();assert.ok(small.bar<=60);assert.ok(small.workbar<=60);assert.ok(small.headerBottom<=small.bodyTop);assert.ok(small.preview>=450);assert.equal(small.overflow,false);assert.ok(small.actionCenterSpread<5)
  assert.equal(await page.locator('.topbar,.project-recovery-notice').count(),0)
  assert.equal(await page.getByRole('button',{name:'清空历史',exact:true}).count(),0)
  await page.screenshot({path:path.join(output,'studio-toolbar-compact.png'),scale:'css'})
  const trigger=page.getByRole('button',{name:'项目菜单',exact:true});await trigger.focus();await page.keyboard.press('ArrowDown');await until(async()=>await page.locator('.toolbar-popover').count()===1)
  await page.keyboard.press('ArrowDown');await page.keyboard.press('Escape');assert.equal(await page.locator('.toolbar-popover').count(),0);assert.equal(await trigger.evaluate(x=>x===document.activeElement),true)
  const account=page.getByRole('button',{name:'系统与治理菜单'})
  for(const key of ['Enter','Space','ArrowUp']){
    await account.focus();await page.keyboard.press(key)
    await page.locator('.toolbar-popover :focus').waitFor()
    await page.keyboard.press('Escape')
    assert.ok(await account.evaluate(node=>node===document.activeElement))
  }
  await projectMenu(page);await page.getByRole('button',{name:'保存项目',exact:true}).click();await settled()
  await connectionMenu(page);await page.screenshot({path:path.join(output,'studio-connection-menu.png'),scale:'css'});await page.locator('.studio-appbar').click({position:{x:3,y:4}});assert.equal(await page.locator('.toolbar-popover').count(),0)
  await page.getByRole('button',{name:'更多操作',exact:true}).click();await page.getByRole('button',{name:'版本 / 最近删除',exact:true}).click();await page.getByRole('dialog',{name:'版本与最近删除'}).waitFor();await page.keyboard.press('Escape')
  const png=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=200;canvas.height=300;const context=canvas.getContext('2d');context.fillStyle='#396f8d';context.fillRect(30,30,140,240);return canvas.toDataURL()})
  await page.getByRole('button',{name:/^文生图：/}).click();await page.route('**/api/images/generate',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({images:[{dataUrl:png}]})}));await page.getByRole('button',{name:'开始文生图',exact:true}).click();await page.locator('.completion-notice').waitFor();await settled()
  await page.getByRole('button',{name:'知道了',exact:true}).click();await page.getByRole('button',{name:'导出 ⌄',exact:true}).click()
  for(const name of [/^下载高清成片/,/^导出轻量网页图/,/^导出电商通用图/,/^批量交付与规格排版/])assert.equal(await page.getByRole('button',{name}).isEnabled(),true)
  assert.equal(await page.getByRole('button',{name:/^打包原图/}).count(),0) // Text-only tasks have no source image.
  await page.getByRole('button',{name:/^批量交付与规格排版/}).click();await page.getByRole('dialog',{name:'批量交付与规格导出'}).waitFor();await page.keyboard.press('Escape')
  await workAction(page,'清空历史');await page.getByRole('dialog',{name:'清空历史确认'}).getByRole('button',{name:'取消',exact:true}).click();assert.equal(await page.locator('.compare-pane img').count(),1)
  await workAction(page,'清空历史');await page.getByRole('button',{name:'确认移入最近删除',exact:true}).click();await settled();await workAction(page,'版本 / 最近删除');await page.getByRole('button',{name:'最近删除（1）',exact:true}).click();await page.getByRole('button',{name:'恢复结果',exact:true}).click();await page.keyboard.press('Escape');await settled()
  // Force a stale revision to verify save errors remain visible, not transient toasts.
  const records=await page.evaluate(()=>window.desktopBridge.projects.list()),id=records[0].id
  await page.evaluate(async id=>{const record=await window.desktopBridge.projects.load(id);await window.desktopBridge.projects.save({...record,name:'外部较新版本'})},id)
  await page.locator('.prompt-field textarea').fill('触发过期版本保存检查');await page.locator('.project-error-banner').waitFor();assert.match(await page.locator('.project-error-banner').innerText(),/另一窗口.*新保存记录/);await page.screenshot({path:path.join(output,'studio-save-error.png'),scale:'css'})
  // Reload uses the newer disk record. Ordinary recovery shrinks to a timed inline hint.
  await page.getByRole('button',{name:'加载最新已存版'}).click();await page.locator('.project-error-banner').waitFor({state:'hidden'});await page.reload();await page.locator('.recovery-toast').waitFor();const before=(await layout()).bar;await page.locator('.recovery-toast').waitFor({state:'hidden',timeout:7000});assert.equal((await layout()).bar,before);await settled()
  await saveProject(page);await settled();await stop()
  const interruptedId=randomUUID()
  await createHistoryStore(path.join(userData,'projects',interruptedId),{filename:'project.json',assetDirectory:'assets'}).save([{id:interruptedId,version:1,revision:1,name:'中断任务恢复检查',updatedAt:new Date(Date.now()+60000).toISOString(),workspace:{schemaVersion:1,taskStatus:'running',workflow:'generate',prompt:'恢复任务',history:[],subjectRuns:{__general__:{outcomes:{one:{status:'running',label:1},two:{status:'pending',label:2}},progress:{total:2,completed:0,failed:0,running:1}}}}}])
  await start();await page.getByRole('button',{name:'有 2 个中断任务 · 查看',exact:true}).waitFor();assert.equal(await page.locator('.project-recovery-details').count(),0);await page.getByRole('button',{name:'有 2 个中断任务 · 查看',exact:true}).click();assert.match(await page.locator('.project-recovery-details').innerText(),/计费/);await page.getByRole('button',{name:'收起说明',exact:true}).click();assert.equal(await page.getByRole('button',{name:'有 2 个中断任务 · 查看',exact:true}).isVisible(),true)
  await page.screenshot({path:path.join(output,'studio-recovery-chip.png'),scale:'css'})
  await switchProject(page,id);await page.locator('.project-current-name').filter({hasText:'外部较新版本'}).waitFor();assert.equal(await page.locator('.recovery-chip').count(),0)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1600,980));await page.screenshot({path:path.join(output,'studio-toolbar-wide.png'),scale:'css'})
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,userData,small,checks:['compact single-row bars','long project name','project/model menus and keyboard focus','rename/save shortcut','all export actions discoverable','clear cancellation and recoverable deletion','persistent save error','ordinary recovery auto-hide','interrupted tasks remain discoverable','project switch removes stale recovery chip']},null,2))
}finally{await stop().catch(()=>{})}
