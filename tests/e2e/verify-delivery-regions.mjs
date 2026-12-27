// Native UI regression using isolated project data and mock generation only.
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createRequire} from 'node:module'
import {root,loadPlaywright,electronOptions} from './runtime.mjs'
import {renameProject,saveProject,workAction,projectAction} from './studio-ui.mjs'
const pw=await loadPlaywright(),JSZip=createRequire(path.join(root,'web/package.json'))('jszip')
const userData=await mkdtemp(path.join(os.tmpdir(),'image-new-delivery-regions-')),output=path.join(root,'output/verification')
await mkdir(output,{recursive:true})
let app,page
const errors=[],requests=[]
const until=async fn=>{const end=Date.now()+15000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,40))}throw new Error('UI condition timed out')}
const start=async()=>{app=await pw._electron.launch(electronOptions(userData));page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));await page.locator('.project-switcher').waitFor()}
const save=async()=>{await saveProject(page);await until(async()=>await page.locator('.project-save-status').getAttribute('title')==='已保存到本机');const list=await page.evaluate(()=>window.desktopBridge.projects.list());return page.evaluate(id=>window.desktopBridge.projects.load(id),list[0].id)}
const row=n=>page.locator('.inventory-row').filter({has:page.getByLabel(`主体 ${n} 名称`,{exact:true})})
const download=async action=>{const target=path.join(userData,`download-${Date.now()}.bin`);await app.evaluate(({BrowserWindow},target)=>{globalThis.__downloadDone=null;BrowserWindow.getAllWindows()[0].webContents.session.once('will-download',(_e,item)=>{item.setSavePath(target);item.once('done',(_e,s)=>globalThis.__downloadDone=s)})},target);await action();await until(async()=>await app.evaluate(()=>globalThis.__downloadDone)==='completed');return readFile(target)}
const dimensions=bytes=>({width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)})
try{
  await start();await page.getByRole('button',{name:'新建项目开始',exact:true}).click()
  await page.getByLabel('Endpoint',{exact:true}).fill('https://example.invalid/openai/v1');await page.getByLabel('API Key',{exact:true}).fill('MOCK-NO-REAL-KEY');await page.getByRole('button',{name:'保存并设为当前',exact:true}).click();await renameProject(page,'选区与交付验收')
  const original=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=1200;c.height=800;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,1200,800);x.fillStyle='#be6240';x.fillRect(70,80,960,70);x.fillStyle='#4079ae';x.fillRect(80,220,100,500);return c.toDataURL()})
  const generated=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=600;c.height=800;const x=c.getContext('2d');x.fillStyle='#4079ae';x.fillRect(180,100,240,600);return c.toDataURL()})
  await page.route('**/api/images/edit',route=>{requests.push(route.request().postDataJSON());return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({images:[{dataUrl:generated}]})})})
  await page.locator('#workspace-image-input').setInputFiles({name:'wide-and-tall.png',mimeType:'image/png',buffer:Buffer.from(original.split(',')[1],'base64')})
  await page.getByRole('button',{name:'分别处理多个主体',exact:true}).click();await until(async()=>await page.locator('.inventory-row').count()===2)
  // Both extremes are complete and undistorted in the same square thumbnail.
  const thumbs=await page.locator('.subject-thumb-canvas').evaluateAll(canvases=>canvases.map(c=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let l=c.width,r=0,t=c.height,b=0;for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++)if(d[(y*c.width+x)*4+3]){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)}return{width:r-l+1,height:b-t+1}}))
  assert.ok(thumbs[0].width>thumbs[0].height*3);assert.ok(thumbs[1].height>thumbs[1].width*2)
  await page.getByRole('button',{name:'预览主体 1 选区',exact:true}).click();await page.getByRole('dialog',{name:'主体选区预览'}).waitFor();await page.screenshot({path:path.join(output,'subject-full-preview.png'),scale:'css'});await page.getByRole('button',{name:'关闭预览',exact:true}).click()
  for(let i=0;i<6;i++)await page.getByRole('button',{name:'手动添加',exact:true}).click()
  // Place the nested list in view, then use real wheel input at each boundary.
  const wheelBoundary=async bottom=>{
    const point=await page.evaluate(bottom=>{const list=document.querySelector('.inventory-scroll'),task=document.querySelector('.task-panel');const lr=list.getBoundingClientRect(),tr=task.getBoundingClientRect();task.scrollTop+=lr.top-tr.top-25;list.scrollTop=bottom?list.scrollHeight:0;const r=list.getBoundingClientRect(),t=task.getBoundingClientRect();return{x:r.x+r.width/2,y:Math.min(r.bottom,t.bottom)-20,before:task.scrollTop}},bottom)
    await page.mouse.move(point.x,point.y);await page.mouse.wheel(0,bottom?180:-180)
    await until(async()=>await page.locator('.task-panel').evaluate((el,{before,bottom})=>bottom?el.scrollTop>before+5:el.scrollTop<before-5,{before:point.before,bottom}))
  }
  await wheelBoundary(true);await wheelBoundary(false)
  // Editing a large canvas does not change normalized coordinates.
  await page.getByRole('button',{name:'放大编辑',exact:true}).click();const editor=page.getByRole('dialog',{name:'放大编辑主体选区'})
  await editor.getByRole('button',{name:'拖拽框选',exact:true}).click();let box=await editor.locator('.subject-stage').boundingBox()
  await page.mouse.move(box.x+box.width*.25,box.y+box.height*.3);await page.mouse.down();await page.mouse.move(box.x+box.width*.7,box.y+box.height*.8,{steps:12});await page.mouse.up()
  await editor.getByLabel('只显示当前选区',{exact:true}).check();assert.equal(await editor.locator('.subject-box').count(),1)
  await editor.getByLabel('当前选区',{exact:true}).selectOption({label:'主体 1'});assert.equal(await editor.locator('.subject-box').count(),1)
  await editor.getByLabel('选区画布缩放',{exact:true}).selectOption('200');await page.screenshot({path:path.join(output,'subject-expanded-editor.png'),scale:'css'})
  await editor.getByRole('button',{name:'完成选区编辑',exact:true}).click();assert.equal(await page.locator('.inventory-row').count(),9)
  await page.getByRole('button',{name:'撤销',exact:true}).click();assert.equal(await page.locator('.inventory-row').count(),8)
  await page.getByRole('button',{name:'重做',exact:true}).click();assert.equal(await page.locator('.inventory-row').count(),9)
  const initial=await save();const region=Object.values(initial.workspace.subjectRegionMap)[0].regions.at(-1);assert.ok(Math.abs(region.x-.25)<.01&&Math.abs(region.w-.45)<.01)
  await row(1).getByRole('button',{name:'添加独立处理说明',exact:true}).click();await page.getByLabel('主体 1 处理说明',{exact:true}).fill('只保留红色横向商品，不添加文字')
  assert.equal(await page.locator('.task-panel .delivery-settings').count(),0)
  await row(1).getByRole('button',{name:'重试 / 处理',exact:true}).click();await until(async()=>await row(1).getByRole('button',{name:'重新生成',exact:true}).isEnabled())
  assert.equal(requests.length,1);assert.ok(JSON.stringify(requests[0]).includes('只保留红色横向商品'))
  let project=await save();assert.equal(project.workspace.history[0].afterUrl,generated);assert.equal(project.workspace.history[0].unformattedUrl,undefined)
  await until(async()=>(await page.locator('.compare-image-meta').last().innerText()).includes('600 × 800'))
  assert.equal(await page.locator('.result-delivery-controls').count(),0)
  const boxes=await page.locator('.compare-pane .compare-surface').evaluateAll(nodes=>nodes.map(n=>({top:n.getBoundingClientRect().top,bottom:n.getBoundingClientRect().bottom})))
  assert.ok(Math.abs(boxes[0].top-boxes[1].top)<1&&Math.abs(boxes[0].bottom-boxes[1].bottom)<1)
  await page.screenshot({path:path.join(output,'studio-symmetric-comparison.png'),scale:'css'})
  await workAction(page,'交付导出');const dialog=page.getByRole('dialog',{name:'批量交付与规格导出',exact:true}),delivery=dialog.locator('.delivery-settings'),preview=dialog.getByLabel('交付预览',{exact:true})
  assert.equal(await dialog.getByLabel('导出保存方式',{exact:true}).inputValue(),'files')
  assert.equal(await delivery.getByLabel('统一尺寸、居中和留白',{exact:true}).isChecked(),false)
  await dialog.getByLabel('导出保存方式',{exact:true}).selectOption('zip')
  await delivery.getByLabel('统一尺寸、居中和留白',{exact:true}).check()
  await delivery.getByLabel('画布宽',{exact:true}).fill('640');await delivery.getByLabel('画布高',{exact:true}).fill('480')
  await until(async()=>(await preview.innerText()).includes('640 × 480'))
  await delivery.getByLabel('交付尺寸模式',{exact:true}).selectOption('source');await until(async()=>(await preview.innerText()).includes('600 × 800'))
  await delivery.getByLabel('交付尺寸模式',{exact:true}).selectOption('fixed');await delivery.getByLabel('交付画布背景',{exact:true}).selectOption('custom');await delivery.getByLabel('交付底色',{exact:true}).fill('#123456')
  const zipped=await download(()=>dialog.getByRole('button',{name:'导出 1 项',exact:true}).click()),zip=await JSZip.loadAsync(zipped),manifest=JSON.parse(await zip.file('参数清单.json').async('string')),entry=manifest.items[0]
  assert.equal(entry.width,640);assert.equal(entry.height,480);assert.equal(entry.containsTransparentPixels,false);assert.equal(entry.delivery.color,'#123456')
  const pixels=await page.evaluate(async src=>{const image=new Image();image.src=src;await image.decode();const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);return Array.from(ctx.getImageData(0,0,1,1).data)},'data:image/png;base64,'+await zip.file(entry.filename).async('base64'));assert.deepEqual(pixels,[18,52,86,255])
  await page.screenshot({path:path.join(output,'export-preview-and-settings.png'),scale:'css'})
  const footer=await dialog.locator('.export-footer').boundingBox(),windowHeight=await page.evaluate(()=>innerHeight);assert.ok(footer.y+footer.height<=windowHeight)
  await delivery.getByLabel('统一尺寸、居中和留白',{exact:true}).uncheck();const rawZip=await JSZip.loadAsync(await download(()=>dialog.getByRole('button',{name:'导出 1 项',exact:true}).click())),rawManifest=JSON.parse(await rawZip.file('参数清单.json').async('string'));assert.equal(rawManifest.items[0].width,600)
  assert.deepEqual(await rawZip.file(rawManifest.items[0].filename).async('nodebuffer'),Buffer.from(generated.split(',')[1],'base64'))
  // Remember an invalid draft; it only affects export, never generation.
  await delivery.getByLabel('统一尺寸、居中和留白',{exact:true}).check();await delivery.getByLabel('画布宽',{exact:true}).fill('0');await until(async()=>(await preview.innerText()).includes('预览失败'))
  await dialog.getByRole('button',{name:'关闭',exact:true}).click()
  const originalFile=await download(()=>workAction(page,'下载原始结果'));assert.deepEqual(dimensions(originalFile),{width:600,height:800})
  await row(2).getByRole('button',{name:'重试 / 处理',exact:true}).click();await until(async()=>await row(2).getByRole('button',{name:'重新生成',exact:true}).isEnabled())
  assert.equal(requests.length,2);assert.ok(!JSON.stringify(requests[1]).includes('只保留红色横向商品'))
  assert.equal(await page.locator('img[alt="结果图"]').getAttribute('src'),generated)
  await save();await app.close();app=null;await start();await until(async()=>await page.locator('.inventory-row').count()===9)
  const restored=await save();assert.equal(Object.values(restored.workspace.subjectRegionMap)[0].regions[0].instruction,'只保留红色横向商品，不添加文字');assert.equal(restored.workspace.exportPreferences.delivery.background,'custom')
  // Transparent source: local crop is explicitly identified, an instruction forces a model request.
  await page.route('**/api/images/edit',route=>{requests.push(route.request().postDataJSON());return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({images:[{dataUrl:generated}]})})})
  await projectAction(page,'新建项目')
  await page.getByRole('button',{name:'图生图与图像编辑'}).click()
  await page.getByRole('button',{name:/^抠图去背景：/}).click()
  await page.locator('#workspace-image-input').setInputFiles({name:'transparent-object.png',mimeType:'image/png',buffer:Buffer.from(generated.split(',')[1],'base64')})
  await page.getByRole('button',{name:'分别处理多个主体',exact:true}).click();await until(async()=>await page.locator('.inventory-row').count()===1)
  await row(1).getByRole('button',{name:'重试 / 处理',exact:true}).click();await until(async()=>await row(1).getByRole('button',{name:'重新生成',exact:true}).isEnabled())
  assert.equal(requests.length,2)
  await until(async()=>(await page.locator('.compare-image-meta').last().innerText()).includes('未调用模型'))
  const local=await save();assert.equal(local.workspace.history[0].parameters.localProcessing,true)
  await row(1).getByRole('button',{name:'添加独立处理说明',exact:true}).click();await page.getByLabel('主体 1 处理说明',{exact:true}).fill('修复左侧边缘')
  await row(1).getByRole('button',{name:'重新生成',exact:true}).click();await until(async()=>await row(1).getByRole('button',{name:'重新生成',exact:true}).isEnabled())
  assert.equal(requests.length,3);assert.ok(JSON.stringify(requests[2]).includes('修复左侧边缘'))
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,userData,checks:['wheel chaining both boundaries','wide/tall thumbnail containment','large crop preview','draw/zoom/solo selection/undo-redo','per-subject instructions in actual mock request','original preserved with delivery enabled','preview/follow size/custom export pixel colors','original download independent of preview','invalid delivery does not block generation','restart persistence','local transparent crop and instruction-forced generation'],requests:requests.length},null,2))
}catch(error){if(page&&!page.isClosed())await page.screenshot({path:path.join(output,'delivery-regions-failure.png'),scale:'css'}).catch(()=>{});throw error}finally{if(app)await app.close().catch(()=>{})}
