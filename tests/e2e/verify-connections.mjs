import {projectMenu,projectAction,renameProject,saveProject,switchProject,currentProjectId,connectionMenu,connectionSettings,workAction} from './studio-ui.mjs'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {root,loadPlaywright,electronOptions,browserOptions} from './runtime.mjs'
const pw=await loadPlaywright()
const userData=await mkdtemp(path.join(os.tmpdir(),'image-new-connection-e2e-'))
let app,page;const errors=[]
const until=async fn=>{for(let n=0;n<240;n++){if(await fn())return;await new Promise(resolve=>setTimeout(resolve,50))}throw new Error('Condition timed out')}
const save=async()=>{await saveProject(page);await until(async()=>(await page.locator('.project-save-status').getAttribute('title'))==='已保存到本机');const projects=await page.evaluate(()=>window.desktopBridge.projects.list());const id=await currentProjectId(page);return page.evaluate(id=>window.desktopBridge.projects.load(id),id)}
const settings=async model=>{await connectionSettings(page);await page.getByLabel('模型 / Azure 部署名称',{exact:true}).fill(model);await page.getByRole('button',{name:'保存并设为当前',exact:true}).click();await until(async()=>await page.locator('.settings-modal').count()===0);await until(async()=>(await page.locator('.output-model-summary').textContent()).includes(model==='gpt-image-2.5-sunburst'?'Sunburst':model))}
try{
  app=await pw._electron.launch(electronOptions(userData))
  page=await app.firstWindow();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message))
  await page.getByRole('button',{name:'新建项目开始',exact:true}).click()
  await page.getByLabel('Endpoint',{exact:true}).fill('https://example.invalid/openai/v1');await page.getByLabel('API Key',{exact:true}).fill('NO-REAL-KEY');await page.getByLabel('模型 / Azure 部署名称',{exact:true}).fill('gpt-image-2.5-sunburst');await page.getByRole('button',{name:'保存并设为当前',exact:true}).click()
  await renameProject(page,'Sunburst 旧项目');await page.getByRole('button',{name:/^文生图：/}).click()
  await page.getByLabel('输出尺寸',{exact:true}).selectOption('__custom__');await page.getByLabel('自定义宽度',{exact:true}).fill('2048');await page.getByLabel('自定义高度',{exact:true}).fill('2048');await page.getByLabel('输出质量',{exact:true}).selectOption('max');await page.getByLabel('输出背景',{exact:true}).selectOption('transparent')
  const prompt=await page.locator('.prompt-field textarea').inputValue(),a=await save()
  let calls=0;const image=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=200;c.height=200;c.getContext('2d').fillRect(20,20,160,160);return c.toDataURL()})
  await page.route('**/api/images/generate',route=>{calls++;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({images:[{dataUrl:image}]})})})
  await page.getByRole('button',{name:'开始文生图',exact:true}).click();await until(()=>calls===1);await until(()=>page.getByRole('button',{name:'开始文生图',exact:true}).isEnabled());const generated=await save(),oldResult=JSON.stringify(generated.workspace.history[0])
  await settings('gpt-image-2')
  assert.equal(await page.getByRole('button',{name:'改用当前连接',exact:true}).count(),0)
  assert.equal(await page.locator('.project-connection-info').count(),0,'explicitly setting current does not require another acknowledgement')
  assert.equal(await page.getByLabel('输出质量',{exact:true}).inputValue(),'max');assert.equal(await page.getByLabel('输出背景',{exact:true}).inputValue(),'transparent');assert.equal(await page.getByLabel('自定义宽度',{exact:true}).inputValue(),'2048');assert.equal(await page.locator('.prompt-field textarea').inputValue(),prompt)
  assert.equal(await page.getByRole('button',{name:'开始文生图',exact:true}).isDisabled(),true);assert.equal(calls,1)
  assert.match(await page.locator('.output-error').innerText(),/质量 max/);assert.match(await page.locator('.output-error').innerText(),/透明背景/)
  await mkdir(path.join(root,'output/verification'),{recursive:true});await page.locator('.output-settings').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(root,'output/verification/connection-incompatible.png'),scale:'css'})
  await page.getByLabel('输出质量',{exact:true}).selectOption('high');await page.getByLabel('输出背景',{exact:true}).selectOption('opaque');assert.equal(await page.getByRole('button',{name:'开始文生图',exact:true}).isEnabled(),true)
  await page.getByRole('button',{name:'开始文生图',exact:true}).click();await until(()=>calls===2);await until(()=>page.getByRole('button',{name:'开始文生图',exact:true}).isEnabled());let record=await save()
  assert.equal(record.workspace.history[0].parameters.connection.model,'gpt-image-2');assert.equal(JSON.stringify(record.workspace.history[1]),oldResult);assert.equal(JSON.stringify(record.workspace.history).includes('NO-REAL-KEY'),false)
  await settings('gpt-image-1.5');assert.equal(await page.getByLabel('输出尺寸',{exact:true}).inputValue(),'__custom__');assert.match(await page.locator('.output-error').innerText(),/自定义/);await page.getByLabel('输出尺寸',{exact:true}).selectOption('1024x1024')
  await save();await projectAction(page,'新建项目');await settings('gpt-image-2.5-sunburst');await switchProject(page,a.id)
  await page.locator('.project-current-name').filter({hasText:'Sunburst 旧项目'}).waitFor()
  await connectionMenu(page);await until(async()=>await page.locator('.connection-history-note').count()===1);assert.match(await page.locator('.connection-history-note').innerText(),/本次使用当前连接/);await page.keyboard.press('Escape');assert.equal(await page.getByRole('button',{name:'开始文生图',exact:true}).isEnabled(),true)
  await page.getByRole('button',{name:'开始文生图',exact:true}).click();await until(()=>calls===3);await until(()=>page.getByRole('button',{name:'开始文生图',exact:true}).isEnabled());record=await save();assert.equal(record.workspace.history[0].parameters.connection.model,'gpt-image-2.5-sunburst')
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1240,820));await page.screenshot({path:path.join(root,'output/verification/connection-info.png'),scale:'css'})
  await connectionSettings(page)
  await page.getByLabel('环境名称',{exact:true}).fill('第二连接')
  await page.getByLabel('模型 / Azure 部署名称',{exact:true}).fill('gpt-image-2')
  await page.getByRole('button',{name:'另存为新环境',exact:true}).click()
  await until(async()=>(await page.locator('.output-model-summary').textContent()).includes('gpt-image-2'))
  assert.equal(await page.locator('.project-connection-info').count(),0)
  await connectionSettings(page)
  await page.locator('.settings-profile-item').filter({hasText:'内置默认环境'}).click()
  await page.getByRole('button',{name:'使用所选环境',exact:true}).click()
  await until(async()=>(await page.locator('.output-model-summary').textContent()).includes('Sunburst'))
  assert.equal(await page.locator('.project-connection-info').count(),0)
  assert.equal(await page.getByRole('button',{name:'开始文生图',exact:true}).isEnabled(),true)
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,userData,calls,checks:['save, save-as-new and activate require no duplicate confirmation','unsupported values preserved','manual correction unblocks requests','old project mismatch nonblocking','historical connection snapshots unchanged']},null,2))
}finally{if(app){const exited=new Promise(resolve=>app.process().once('exit',resolve));await app.evaluate(({app})=>{setTimeout(()=>app.quit(),0)}).catch(()=>{});await exited}await rm(userData,{recursive:true,force:true})}
