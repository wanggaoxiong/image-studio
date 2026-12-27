import {openTemplates,closeTemplates,projectMenu,projectAction,renameProject,saveProject,switchProject,currentProjectId,connectionMenu,connectionSettings,workAction} from './studio-ui.mjs'
// Optional native integration suite. Requires an installed Playwright module, not a real API.
// Install optional test tools with npm run setup:e2e; run npm run verify:workflow.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {licenseFixture} from '../fixtures/license.mjs'
import {mkdtemp,readFile,mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {root,loadPlaywright,electronOptions,browserOptions} from './runtime.mjs'
const pw=await loadPlaywright()
const JSZip=createRequire(path.join(root,'web/package.json'))('jszip')
const userData=await mkdtemp(path.join(os.tmpdir(),'image-new-workflow-e2e-'))
const output=path.join(root,'output/verification');await mkdir(output,{recursive:true})
const pro=licenseFixture()
await writeFile(path.join(userData,'studio-license.json'),pro.issue())
let app,page;const errors=[]
const start=async()=>{
  const opts=electronOptions(userData)
  opts.env.STUDIO_LICENSE_PUBLIC_KEY=pro.key
  app=await pw._electron.launch(opts)
  page=await app.firstWindow();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message))
  await page.locator('.studio-appbar .project-switcher').waitFor()
}
const until=async(fn)=>{const deadline=Date.now()+10000;while(Date.now()<deadline){if(await fn())return;await new Promise(resolve=>setTimeout(resolve,30))}throw new Error('Condition timed out')}
const save=async()=>{await saveProject(page);await until(async()=>await page.locator('.project-save-status').getAttribute('title')==='已保存到本机');const projects=await page.evaluate(()=>window.desktopBridge.projects.list());return page.evaluate(id=>window.desktopBridge.projects.load(id),projects[0].id)}
const row=n=>page.locator('.inventory-row').filter({has:page.getByLabel(`主体 ${n} 名称`,{exact:true})})
const png=async(transparent=false)=>page.evaluate(transparent=>{const c=document.createElement('canvas');c.width=transparent?300:900;c.height=transparent?400:600;const ctx=c.getContext('2d');if(transparent){ctx.fillStyle='#3e779d';ctx.fillRect(60,70,180,250)}else{ctx.fillStyle='#fff';ctx.fillRect(0,0,900,600);['#c67743','#3e779d','#68905b','#af7143'].forEach((color,i)=>{ctx.fillStyle=color;ctx.fillRect(45+i%2*440,40+Math.floor(i/2)*285,220,205);ctx.fillStyle='white';ctx.font='60px sans-serif';ctx.fillText(String(i+1),125+i%2*440,160+Math.floor(i/2)*285)})}return c.toDataURL('image/png')},transparent)
const captureDownload=async(filename,click)=>{
  const target=path.join(userData,filename)
  await app.evaluate(({BrowserWindow},target)=>{globalThis.__workflowDownload=null;BrowserWindow.getAllWindows()[0].webContents.session.once('will-download',(_event,item)=>{item.setSavePath(target);item.once('done',(_e,state)=>{globalThis.__workflowDownload=state})})},target)
  await click();await until(async()=>await app.evaluate(()=>globalThis.__workflowDownload)==='completed');return readFile(target)
}
try {
  await start()
  await page.getByRole('button',{name:'新建项目开始',exact:true}).click()
  await page.getByLabel('Endpoint',{exact:true}).fill('https://example.invalid/openai/v1')
  await page.getByLabel('API Key',{exact:true}).fill('NO-REAL-CLOUD-KEY')
  await page.getByRole('button',{name:'保存并设为当前',exact:true}).click()
  await renameProject(page,'工作流验收')
  const original=await png(),result=await png(true)
  await page.locator('#workspace-image-input').setInputFiles({name:'four-subjects.png',mimeType:'image/png',buffer:Buffer.from(original.split(',')[1],'base64')})
  await page.getByRole('button',{name:'分别处理多个主体',exact:true}).click()
  await until(async()=>await page.locator('.inventory-row').count()===4)
  await page.getByLabel('主体 2 名称',{exact:true}).fill('蓝色商品')
  await page.getByRole('button',{name:'撤销',exact:true}).click();assert.equal(await page.getByLabel('主体 2 名称',{exact:true}).inputValue(),'')
  await page.getByRole('button',{name:'重做',exact:true}).click()
  await row(2).getByRole('button',{name:'定位选区',exact:true}).click();assert.match(await page.locator('.subject-box.focused').innerText(),/^2/)
  await page.getByRole('button',{name:'删除主体 4',exact:true}).click();assert.equal(await page.locator('.inventory-row').count(),3)
  await page.getByRole('button',{name:'撤销',exact:true}).click();assert.equal(await page.locator('.inventory-row').count(),4)
  let calls=0;const releases=[]
  await page.route('**/api/images/edit',async route=>{const index=++calls;await new Promise(resolve=>releases.push(resolve));await route.fulfill({status:index===1?500:200,contentType:'application/json',body:JSON.stringify(index===1?{error:'模拟超时'}:{images:[{dataUrl:result}]})})})
  await page.getByRole('button',{name:'处理 4 个主体',exact:true}).click();await until(()=>calls===2)
  await page.getByRole('button',{name:'暂停后续主体',exact:true}).click();releases.splice(0).forEach(resolve=>resolve())
  await until(async()=>await row(1).getByText('失败',{exact:true}).count()===1 && await row(2).getByText('成功',{exact:true}).count()===1)
  assert.equal(calls,2)
  await page.getByRole('button',{name:'停止剩余任务',exact:true}).click()
  await until(async()=>await page.getByRole('button',{name:'处理 4 个主体',exact:true}).isEnabled())
  let project=await save();let run=Object.values(project.workspace.subjectRuns)[0];assert.equal(run.progress.stopped,2)
  await page.unroute('**/api/images/edit');await page.route('**/api/images/edit',route=>{calls++;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({images:[{dataUrl:result}]})})})
  for(const n of [1,3,4]){await row(n).getByRole('button',{name:'重试 / 处理',exact:true}).click();await until(async()=>await row(n).getByRole('button',{name:'重新生成',exact:true}).isEnabled())}
  await row(2).getByRole('button',{name:'重新生成',exact:true}).click();await until(async()=>await row(2).getByRole('button',{name:'重新生成',exact:true}).isEnabled())
  project=await save();run=Object.values(project.workspace.subjectRuns)[0]
  assert.equal(project.workspace.history.length,5);assert.equal(new Set(project.workspace.history.map(item=>item.taskGroupId)).size,1)
  assert.equal(Object.values(run.outcomes).find(item=>item.label===1).attempts[0].error,'模拟超时')
  assert.equal(Object.values(run.outcomes).find(item=>item.label===2).attempts.length,2)
  assert.ok(project.workspace.history[0].parentResultId)
  await page.getByRole('button',{name:'验收查看',exact:true}).click()
  await until(async()=>(await page.locator('.inspection-dialog footer').innerText()).includes('300 × 400 px'))
  assert.match(await page.locator('.inspection-dialog footer').innerText(),/含透明像素/)
  await page.getByRole('button',{name:'并排双图',exact:true}).click();await page.getByRole('button',{name:'100%',exact:true}).click()
  await page.getByLabel('预览底色').selectOption('black')
  const bounds=await page.locator('.inspection-stage').boundingBox();await page.mouse.move(bounds.x+180,bounds.y+180);await page.mouse.down();await page.mouse.move(bounds.x+220,bounds.y+210);await page.mouse.up()
  const transforms=await page.locator('.inspection-stage img').evaluateAll(nodes=>nodes.map(node=>node.style.transform));assert.equal(transforms[0],transforms[1])
  await page.screenshot({path:path.join(output,'workflow-inspection.png'),scale:'css'})
  await page.getByRole('button',{name:'滑杆对比',exact:true}).click();await page.getByRole('slider',{name:'左右对比分界手柄'}).press('End');assert.equal(await page.getByRole('slider',{name:'左右对比分界手柄'}).getAttribute('aria-valuenow'),'98')
  await page.keyboard.press('Escape');assert.equal(await page.locator('#app').evaluate(node=>node.inert),false)
  await workAction(page,'交付导出');const dialog=page.getByRole('dialog',{name:'批量交付与规格导出',exact:true})
  await dialog.getByLabel('导出保存方式',{exact:true}).selectOption('zip');await dialog.getByRole('button',{name:'选当前组',exact:true}).click();await dialog.getByLabel('统一尺寸、居中和留白',{exact:true}).check()
  for(const [name,value] of [['画布宽','640'],['画布高','480'],['最小边距 px','40'],['可用区占比 %','100']])await dialog.getByLabel(name,{exact:true}).fill(value)
  const zipped=await captureDownload('delivery.zip',()=>dialog.getByRole('button',{name:'导出 4 项',exact:true}).click())
  const zip=await JSZip.loadAsync(zipped),manifest=JSON.parse(await zip.file('参数清单.json').async('string'));assert.equal(manifest.items.length,4)
  assert.equal(manifest.items.every(item=>item.width===640&&item.height===480&&item.containsTransparentPixels),true);assert.equal(JSON.stringify(manifest).includes('NO-REAL-CLOUD-KEY'),false)
  assert.ok(zip.file('工作流验收_主体02_透明.png'))
  const delivered='data:image/png;base64,'+await zip.file(manifest.items[0].filename).async('base64')
  const pixels=await page.evaluate(async src=>{const image=new Image();image.src=src;await image.decode();const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);const data=ctx.getImageData(0,0,c.width,c.height).data;let l=c.width,r=0,t=c.height,b=0;for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++)if(data[(y*c.width+x)*4+3]){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)}return{l,r,t,b,alpha:data[3]}},delivered)
  assert.deepEqual(pixels,{l:176,r:463,t:40,b:439,alpha:0})
  await page.screenshot({path:path.join(output,'workflow-export.png'),scale:'css'})
  await dialog.getByRole('button',{name:'关闭',exact:true}).click()
  project=await save();assert.equal(project.workspace.history[0].afterUrl,result)
  await workAction(page,'版本 / 最近删除')
  await page.locator('.version-list article').first().getByRole('button',{name:'移入最近删除',exact:true}).click();await page.getByRole('button',{name:'最近删除（1）',exact:true}).click();await page.getByRole('button',{name:'恢复结果',exact:true}).click()
  await page.getByRole('button',{name:'全部版本（5）',exact:true}).click()
  const callsBeforeBranch=calls
  await page.locator('.version-list article').first().getByRole('button',{name:'转存为输入素材',exact:true}).click();assert.equal(calls,callsBeforeBranch)
  await page.getByRole('button',{name:'开始处理图片',exact:true}).click();await until(()=>calls===callsBeforeBranch+1);await until(async()=>await page.getByRole('button',{name:'开始处理图片',exact:true}).isEnabled())
  project=await save();assert.equal(project.workspace.history.length,6);assert.ok(project.workspace.history[0].parentResultId)
  await page.getByRole('button',{name:'精修',exact:true}).click();await page.getByRole('button',{name:'画笔',exact:true}).click();const stage=page.locator('.studio-mask-stage').first();await stage.scrollIntoViewIfNeeded();const rect=await stage.boundingBox()
  await page.mouse.move(rect.x+rect.width*.5,rect.y+rect.height*.5);await page.mouse.down();await page.mouse.move(rect.x+rect.width*.65,rect.y+rect.height*.6,{steps:5});await page.mouse.up();const refine=page.locator('.refine-submit-btn')
  await until(()=>refine.isEnabled())
  await page.getByTitle('撤销选区笔触',{exact:false}).click();assert.ok(await refine.isDisabled())
  await page.getByTitle('重做选区笔触',{exact:false}).click();assert.ok(await refine.isEnabled())
  await page.getByLabel('局部精修指令').fill('修复边缘')
  await refine.click();await until(async()=>(await page.locator('.completion-notice').innerText()).includes('局部精修完成'))
  project=await save();assert.equal(project.workspace.history.length,7);assert.equal(project.workspace.history[0].parameters.promptMode,'refine');assert.ok(project.workspace.history[0].requestMaskUrl)
  await openTemplates(page);await page.getByLabel('选择工作模板',{exact:true}).selectOption('stickers');await page.getByRole('button',{name:'应用模板',exact:true}).click();await page.getByRole('button',{name:'确认替换并应用',exact:true}).click()
  assert.match(await page.locator('.prompt-field textarea').inputValue(),/发丝/)
  await openTemplates(page);await page.locator('.template-save summary').click()
  await page.getByLabel('新模板名称',{exact:true}).fill('人物交付规范');await page.getByRole('button',{name:'保存为我的模板',exact:true}).click()
  const recipeData=await captureDownload('recipes.json',()=>page.getByRole('button',{name:'导出我的模板',exact:true}).click())
  assert.equal(recipeData.toString().includes('NO-REAL-CLOUD-KEY'),false)
  await page.getByLabel('导入工作模板文件',{exact:true}).setInputFiles({name:'recipes.json',mimeType:'application/json',buffer:recipeData});await until(async()=>(await page.locator('.template-panel [role=status]').innerText()).includes('已导入 1'))
  await closeTemplates(page);await workAction(page,'版本 / 最近删除');await page.locator('.version-list article').first().getByRole('button',{name:'移入最近删除',exact:true}).click()
  await page.screenshot({path:path.join(output,'workflow-versions.png'),scale:'css'});await page.getByRole('button',{name:'关闭',exact:true}).click()
  project=await save();assert.equal(project.workspace.trash.length,1);assert.equal((await page.evaluate(()=>window.desktopBridge.library.read())).templates.length,2)
  const exited=new Promise(resolve=>app.process().once('exit',resolve));await app.evaluate(({app})=>{setTimeout(()=>app.quit(),0)});await exited // exited by the save-before-close handshake
  await start();project=await save()
  assert.equal(project.workspace.history.length,6);assert.equal(project.workspace.trash.length,1);assert.equal((await page.evaluate(()=>window.desktopBridge.library.read())).templates.length,2)
  assert.ok(project.workspace.trash[0].requestMaskUrl);assert.equal(project.workspace.delivery.enabled,true)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1240,820))
  await workAction(page,'版本 / 最近删除');await page.getByRole('button',{name:'最近删除（1）',exact:true}).click();await page.getByRole('button',{name:'恢复结果',exact:true}).click();await page.getByRole('button',{name:'关闭',exact:true}).click()
  const layout=await page.evaluate(()=>{const head=document.querySelector('.stage-head-stack').getBoundingClientRect(),body=document.querySelector('.compare-layout').getBoundingClientRect(),surface=document.querySelector('.compare-surface').getBoundingClientRect();return{headerBottom:head.bottom,bodyTop:body.top,surfaceHeight:surface.height}})
  assert.ok(layout.headerBottom<=layout.bodyTop,'Stage tools must not overlap the image comparison')
  assert.ok(layout.surfaceHeight>100,'Small-window preview must remain usable')
  await page.screenshot({path:path.join(output,'workflow-restored.png'),scale:'css'})
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({passed:true,userData,resultCount:7,checks:['subject selection/rename/undo','pause/stop/failed retry/same group/attempts','metadata/alpha/zoom/pan/slider','PNG ZIP pixels/names/manifest/no secrets','trash restore/version branch/refinement/undo','recipes export/import','native restart and small-window layout']},null,2))
} finally {
  if(app && !app.process().killed)await app.evaluate(({app})=>{setTimeout(()=>app.quit(),0)}).catch(()=>{})
}
