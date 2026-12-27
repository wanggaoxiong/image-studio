// Real Electron interactions in isolated userData; no real model requests.
import assert from 'node:assert/strict'
import {mkdtemp,mkdir} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {root,loadPlaywright,electronOptions} from './runtime.mjs'
import {openTemplates,closeTemplates,saveProject} from './studio-ui.mjs'
const pw=await loadPlaywright(),userData=await mkdtemp(path.join(os.tmpdir(),'image-new-prompt-first-')),output=path.join(root,'output/verification')
await mkdir(output,{recursive:true})
let app,page,release
const errors=[],requests=[]
const until=async fn=>{const end=Date.now()+15000;while(Date.now()<end){if(await fn())return;await new Promise(resolve=>setTimeout(resolve,40))}throw new Error('Condition timed out')}
const start=async()=>{app=await pw._electron.launch(electronOptions(userData));page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await page.locator('.project-switcher').waitFor()}
const save=async()=>{await saveProject(page);await until(async()=>await page.locator('.project-save-status').getAttribute('title')==='已保存到本机')}
try{
  await start();await page.getByRole('button',{name:'新建项目开始',exact:true}).click()
  await page.getByLabel('Endpoint',{exact:true}).fill('https://example.invalid/openai/v1');await page.getByLabel('API Key',{exact:true}).fill('ISOLATED-FAKE-KEY');await page.getByRole('button',{name:'保存并设为当前',exact:true}).click()
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1240,820))
  await page.getByRole('button',{name:'图生图与图像编辑'}).click()
  for(const label of ['抠图去背景','抠图并重设计','局部修复','文生图']){
    await page.getByRole('button',{name:new RegExp(`^${label}：`)}).click()
    await page.locator('.task-panel').evaluate(el=>{el.scrollTop=0})
    const fits=await page.locator('.prompt-field textarea').evaluate(el=>el.getBoundingClientRect().bottom<=el.closest('.task-panel').getBoundingClientRect().bottom)
    assert.ok(fits,`${label}: primary prompt editor must fit without scrolling`)
  }
  await page.getByRole('button',{name:/^文生图：/}).click()
  const prompt=page.getByRole('textbox',{name:'提示词',exact:true})
  const content='站在用户视角，绘制清晰的企业单点登录流程图。\n\n必须保留：\n1. 用户、浏览器、身份提供方和业务应用。\n2. 令牌签发与校验方向，标明信任边界。\n\n视觉要求：\n横向布局，标题留白；同层节点对齐。\n使用克制的蓝色和灰色，不添加装饰。\n\nflowchart LR\n  User[用户] --> Browser[浏览器]\n  Browser --> IdP[身份提供方]\n  IdP --> App[业务应用]'
  await prompt.fill(content)
  await prompt.press(process.platform==='darwin'?'Meta+ArrowUp':'Control+Home')
  await page.locator('.task-panel').evaluate(el=>{el.scrollTop=0})
  assert.equal(await page.locator('.task-panel .template-panel').count(),0)
  const measure=()=>page.evaluate(()=>{const p=document.querySelector('.prompt-field textarea').getBoundingClientRect(),panel=document.querySelector('.task-panel').getBoundingClientRect(),heading=document.querySelector('.prompt-composer-heading').getBoundingClientRect();return{height:p.height,top:p.top,bottom:p.bottom,panelBottom:panel.bottom,heading:heading.height,overflow:document.documentElement.scrollWidth>innerWidth}})
  let small=await measure();assert.ok(small.height>=190);assert.ok(small.bottom<=small.panelBottom+1);assert.ok(small.heading<=32);assert.equal(small.overflow,false)
  await page.screenshot({path:path.join(output,'prompt-first-compact.png'),scale:'css'})
  // Browse, cancel and Escape are non-destructive; focus comes back to the editor.
  await openTemplates(page);await page.getByLabel('模板分类',{exact:true}).selectOption('branding');await page.getByLabel('选择工作模板',{exact:true}).selectOption('industry-branding-generate')
  assert.equal(await prompt.inputValue(),content)
  await page.getByRole('button',{name:'应用模板',exact:true}).click();await page.getByRole('button',{name:'保留当前设置',exact:true}).click();assert.equal(await prompt.inputValue(),content)
  await page.screenshot({path:path.join(output,'prompt-template-sheet.png'),scale:'css'})
  await page.keyboard.press('Escape');await until(async()=>await prompt.evaluate(el=>el===document.activeElement));assert.equal(await prompt.inputValue(),content)
  // Long text edits directly synchronize with normal project save and persist on Escape.
  await page.getByRole('button',{name:'展开编辑',exact:true}).click();const large=page.getByRole('textbox',{name:'完整提示词',exact:true})
  await until(async()=>await large.evaluate(el=>el===document.activeElement))
  assert.equal(await large.inputValue(),content)
  const updated=content+'\n\n不要修改品牌文字与技术名词。'
  await large.fill(updated);assert.equal(await prompt.inputValue(),updated)
  const bounds=await large.boundingBox();assert.ok(bounds.height>=400)
  await page.screenshot({path:path.join(output,'prompt-full-editor.png'),scale:'css'})
  await save();await page.keyboard.press('Escape');assert.equal(await prompt.inputValue(),updated)
  assert.equal(requests.length,0)
  // Explicit template application closes the sheet, returns focus, and allows edits.
  await openTemplates(page);await page.getByLabel('选择工作模板',{exact:true}).selectOption('promo');await page.getByRole('button',{name:'应用模板',exact:true}).click();await page.getByRole('button',{name:'确认替换并应用',exact:true}).click()
  await page.getByRole('dialog',{name:'工作模板',exact:true}).waitFor({state:'hidden'});await until(async()=>await prompt.evaluate(el=>el===document.activeElement));assert.match(await prompt.inputValue(),/标题区域/)
  await prompt.fill(updated)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1600,980));assert.ok((await measure()).height>=200)
  await prompt.press(process.platform==='darwin'?'Meta+ArrowUp':'Control+Home')
  await page.locator('.task-panel').evaluate(el=>{el.scrollTop=0})
  await page.screenshot({path:path.join(output,'prompt-first-wide.png'),scale:'css'})
  await save();await app.close();app=null;await start();assert.equal(await page.getByRole('textbox',{name:'提示词',exact:true}).inputValue(),updated);assert.equal(await page.getByRole('dialog',{name:'工作模板',exact:true}).count(),0)
  // Failed application keeps the sheet open and the original prompt intact.
  await openTemplates(page);const settings={workflow:'generate',prompt:'必须不覆盖',promptMode:'standard',size:'1024x1024',quality:'unknown',background:'opaque',resultCount:1}
  await page.getByLabel('导入工作模板文件',{exact:true}).setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({schemaVersion:1,recipes:[{name:'坏模板',settings}]}))})
  await until(async()=>(await page.locator('.template-notice').innerText()).includes('导入失败'));assert.equal(await page.getByRole('textbox',{name:'提示词',exact:true}).inputValue(),updated);await closeTemplates(page)
  // Submitted prompt is read-only, without preventing inspection in the larger editor.
  await page.route('**/api/images/generate',async route=>{requests.push(route.request().postDataJSON());await new Promise(resolve=>{release=resolve});await route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'模拟结束，无真实生成'})})})
  await page.getByRole('button',{name:'开始文生图',exact:true}).click();await until(()=>requests.length===1)
  assert.equal(await page.getByRole('textbox',{name:'提示词',exact:true}).getAttribute('readonly'),'')
  assert.equal(await page.getByRole('button',{name:'工作模板',exact:true}).isDisabled(),true)
  await page.getByRole('button',{name:'展开编辑',exact:true}).click();assert.equal(await page.getByRole('textbox',{name:'完整提示词',exact:true}).getAttribute('readonly'),'');await page.getByRole('button',{name:'关闭',exact:true}).click()
  release();release=null;await until(async()=>await page.getByRole('button',{name:'开始文生图',exact:true}).isEnabled());assert.deepEqual(errors,[])
  console.log(JSON.stringify({passed:true,userData,small,checks:['prompt visible and >=190px at 1240x820','templates hidden until requested','browse/cancel preserve prompt','focus returns after apply/close','large live editor and save/Escape/restart preserve text','template import validation retained','no generation from template/editor actions','submitted prompt read-only; large editor can inspect']},null,2))
}catch(error){if(page&&!page.isClosed())await page.screenshot({path:path.join(output,'prompt-first-failure.png'),scale:'css'}).catch(()=>{});throw error}finally{release?.();if(app)await app.close().catch(()=>{})}
