import {openTemplates,closeTemplates,projectMenu,projectAction,renameProject,saveProject,switchProject,currentProjectId,connectionMenu,connectionSettings,workAction} from './studio-ui.mjs'
// Isolated native + browser integration. Never uses production userData or a real cloud API.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdtemp,mkdir,readFile,writeFile,access} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import {root,loadPlaywright,electronOptions,browserOptions} from './runtime.mjs'
import {workTemplates} from '../../web/shared/template-library.mjs'
const require=createRequire(import.meta.url)
const pw=await loadPlaywright()
const {createHistoryStore}=require('../../desktop/history-store.cjs')
const userData=await mkdtemp(path.join(os.tmpdir(),'image-new-manager-e2e-')),output=path.join(root,'output/verification')
await mkdir(output,{recursive:true})
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXs8AAAAASUVORK5CYII='
const fixture=(name,templateName,updatedAt)=>({version:1,id:randomUUID(),revision:1,name,updatedAt,workspace:{schemaVersion:1,workflow:'redesign',industryScene:'ecommerce',prompt:'旧项目原提示词，请完整保留',promptMode:'standard',size:'1024x1024',quality:'high',background:'transparent',history:[{id:randomUUID(),afterUrl:image,filename:'old.png',createdAt:updatedAt}],recipes:[{id:randomUUID(),name:templateName,settings:{...workTemplates[0].settings,apiKey:'SHOULD-NOT-MIGRATE'}}]}})
const a=fixture('旧商品项目','旧商品配方','2026-09-17T08:00:00Z'),b=fixture('旧人物项目','旧人物配方','2026-09-16T08:00:00Z')
b.workspace.history[0].filename='人物夏季样张.png'
for(const record of [a,b])await createHistoryStore(path.join(userData,'projects',record.id),{filename:'project.json',assetDirectory:'assets'}).save([record])
await createHistoryStore(userData).save([{id:randomUUID(),afterUrl:image,createdAt:new Date().toISOString(),filename:'legacy.png'}])
const legacyText=await readFile(path.join(userData,'image-new.history.json'),'utf8')
let app,page,browser;const errors=[]
const until=async(fn)=>{const deadline=Date.now()+12000;while(Date.now()<deadline){if(await fn())return;await new Promise(resolve=>setTimeout(resolve,40))}throw new Error('Condition timed out')}
const launch=async()=>{app=await pw._electron.launch(electronOptions(userData));page=await app.firstWindow();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));await page.locator('.studio-appbar .project-switcher').waitFor();await until(()=>page.locator('.studio-appbar .project-switcher').isEnabled())}
const quit=async()=>{if(!app)return;const exited=new Promise(resolve=>app.process().once('exit',resolve));await app.evaluate(({app})=>{setTimeout(()=>app.quit(),0)});await exited;app=null}
const projectRows=()=>page.getByRole('dialog',{name:'管理项目',exact:true}).locator('.project-list article')
const row=name=>projectRows().filter({has:page.getByText(name,{exact:true})})
const waitIdle=()=>until(async()=>!await page.getByRole('button',{name:'关闭项目管理',exact:true}).isDisabled())
const openManager=async()=>{await projectAction(page,'管理项目');await page.getByRole('dialog',{name:'管理项目',exact:true}).waitFor();await waitIdle()}
const save=async()=>{await saveProject(page);await until(async()=>(await page.locator('.project-save-status').getAttribute('title'))==='已保存到本机')}
const purgeVisible=async name=>{
  await row(name).getByRole('button',{name:'彻底删除',exact:true}).click()
  assert.equal(await page.getByRole('button',{name:'确认彻底删除',exact:true}).isDisabled(),true)
  await page.getByLabel('确认删除的项目名称',{exact:true}).fill('不匹配的名称');assert.equal(await page.getByRole('button',{name:'确认彻底删除',exact:true}).isDisabled(),true)
  await page.getByLabel('确认删除的项目名称',{exact:true}).fill(name);await page.getByRole('button',{name:'确认彻底删除',exact:true}).click();await waitIdle();await until(async()=>await row(name).count()===0)
}
try{
  await launch()
  await page.getByLabel('Endpoint',{exact:true}).fill('https://example.invalid/openai/v1');await page.getByLabel('API Key',{exact:true}).fill('NO-REAL-CLOUD-KEY');await page.getByRole('button',{name:'保存并设为当前',exact:true}).click()
  assert.equal(await page.locator('.prompt-field textarea').inputValue(),a.workspace.prompt)
  const library=await page.evaluate(()=>window.desktopBridge.library.read());assert.equal(library.templates.length,2);assert.equal(JSON.stringify(library).includes('SHOULD-NOT-MIGRATE'),false)
  assert.equal(await page.getByText('行业场景',{exact:true}).count(),0);assert.equal(await page.getByText('工作配方',{exact:true}).count(),0)
  await page.locator('.prompt-field textarea').fill('手动调整，必须经过确认才能覆盖');await openTemplates(page);await page.getByLabel('模板分类',{exact:true}).selectOption('food');await page.getByLabel('选择工作模板',{exact:true}).selectOption('industry-food-redesign')
  assert.equal(await page.locator('.prompt-field textarea').inputValue(),'手动调整，必须经过确认才能覆盖')
  await page.getByRole('button',{name:'应用模板',exact:true}).click();await page.getByRole('button',{name:'保留当前设置',exact:true}).click()
  assert.equal(await page.locator('.prompt-field textarea').inputValue(),'手动调整，必须经过确认才能覆盖')
  await page.getByRole('button',{name:'应用模板',exact:true}).click();await page.getByRole('button',{name:'确认替换并应用',exact:true}).click()
  assert.match(await page.locator('.prompt-field textarea').inputValue(),/菜品/)
  await openTemplates(page);await page.locator('.template-save summary').click();await page.getByLabel('新模板名称',{exact:true}).fill('菜单统一模板');await page.getByLabel('保存模板分类',{exact:true}).selectOption('food');await page.getByRole('button',{name:'保存为我的模板',exact:true}).click();await until(async()=>(await page.locator('.template-notice').innerText()).includes('已保存'))
  await closeTemplates(page);await save();let saved=await page.evaluate(id=>window.desktopBridge.projects.load(id),a.id);assert.equal(saved.workspace.recipes,undefined,'only applied parameter snapshots remain project-local')
  await page.screenshot({path:path.join(output,'templates-unified.png'),scale:'css'})
  // Native project files must survive a restart on a different loopback origin.
  const button=name=>page.getByRole('button',{name,exact:true})
  await button('工作流').click()
  await button('电商套图').click()
  const rawPhoto=await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=128
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='#345844'
    ctx.fillRect(0,0,128,128)
    return canvas.toDataURL().split(',')[1]
  })
  await page.getByLabel('同时保留原文件').check()
  await page.getByLabel('导入商品素材').setInputFiles({name:'native-side.png',mimeType:'image/png',buffer:Buffer.from(rawPhoto,'base64')})
  await page.getByText('1 SKU',{exact:true}).waitFor()
  await button('返回创作台').click()
  await save();await quit();await launch()
  const copy=await page.evaluate(async id=>{
    const {projects}=window.desktopBridge
    const p=await projects.load(id)
    const ref=p.workspace.commerce.items[0].photos[0].original
    return {storage:ref.storage,bytes:Array.from(await projects.file(id,'original',ref.hash))}
  },a.id)
  assert.equal(copy.storage,'desktop')
  assert.equal(Buffer.from(copy.bytes).toString('base64'),rawPhoto)
  await button('资产库').click()
  await page.locator('.al-shell').getByRole('searchbox').fill('人物夏季')
  await button('跨项目查找').click()
  await page.locator('.al-hit').filter({hasText:'人物夏季样张'}).waitFor()
  await button('返回创作台').click()
  await page.locator('.prompt-field textarea').fill('删除前最后一次修改')
  await openManager();assert.match(await row('旧商品项目 · 当前项目').innerText(),/KB|MB/)
  await row('旧商品项目 · 当前项目').getByRole('button',{name:'重命名',exact:true}).click();await page.getByLabel('新项目名称',{exact:true}).fill('菜单项目');await page.getByRole('button',{name:'确认重命名',exact:true}).click();await waitIdle()
  await row('菜单项目 · 当前项目').getByRole('button',{name:'移入最近删除',exact:true}).click();await page.getByRole('button',{name:'取消操作',exact:true}).click();assert.equal(await row('菜单项目 · 当前项目').count(),1)
  await row('菜单项目 · 当前项目').getByRole('button',{name:'移入最近删除',exact:true}).click();await page.getByRole('button',{name:'确认移入最近删除',exact:true}).click();await waitIdle()
  assert.equal(await page.locator('.project-home').count(),1)
  let items=await page.evaluate(()=>window.desktopBridge.projects.list());assert.equal(items.length,2,'deletion must not create an empty project')
  const deleted=items.find(item=>item.id===a.id);assert.ok(deleted.deletedAt)
  assert.equal((await page.evaluate(id=>window.desktopBridge.projects.load(id),a.id)).workspace.prompt,'删除前最后一次修改')
  const rejected=await page.evaluate(async record=>{try{await window.desktopBridge.projects.save(record);return false}catch{return true}},saved);assert.equal(rejected,true)
  await page.getByRole('button',{name:'最近删除的项目（1）',exact:true}).click();await page.getByRole('button',{name:'恢复项目',exact:true}).click();await waitIdle();await page.getByRole('button',{name:'项目（2）',exact:true}).click()
  await row('菜单项目').getByRole('button',{name:'打开项目',exact:true}).click();await until(async()=>await page.locator('.project-current-name').innerText()==='菜单项目')
  assert.equal(await page.locator('.prompt-field textarea').inputValue(),'删除前最后一次修改')
  // A pending cloud request blocks deletion in the UI and in the main-process bridge.
  await page.getByRole('button',{name:/^文生图：/}).click();let release,submitted=false
  await page.route('**/api/images/generate',async route=>{submitted=true;await new Promise(resolve=>{release=resolve});await route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'测试结束，无真实请求'})})})
  await page.getByRole('button',{name:'开始文生图',exact:true}).click();await until(()=>submitted)
  await projectMenu(page);assert.equal(await page.getByRole('button',{name:'管理项目',exact:true}).isDisabled(),true);await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(async input=>{try{await window.desktopBridge.projects.mutate(input);return false}catch(error){return error.message.includes('任务处理中')}},{id:a.id,revision:saved.revision,action:'trash'}),true)
  release();await until(async()=>!await page.locator('.compact-task-status').count() || (await page.locator('.compact-task-status').innerText())!=='●正在处理')
  await openManager();await row('菜单项目 · 当前项目').getByRole('button',{name:'移入最近删除',exact:true}).click();await page.getByRole('button',{name:'确认移入最近删除',exact:true}).click();await waitIdle()
  await page.getByRole('button',{name:'最近删除的项目（1）',exact:true}).click();await purgeVisible('菜单项目')
  await assert.rejects(access(path.join(userData,'projects',a.id)))
  const configBefore=await readFile(path.join(userData,'image-studio.config.json'),'utf8')
  await page.getByRole('button',{name:'项目（1）',exact:true}).click();await row('旧人物项目').getByRole('button',{name:'移入最近删除',exact:true}).click();await page.getByRole('button',{name:'确认移入最近删除',exact:true}).click();await waitIdle()
  await page.getByRole('button',{name:'最近删除的项目（1）',exact:true}).click();await page.screenshot({path:path.join(output,'projects-recently-deleted.png'),scale:'css'});await purgeVisible('旧人物项目')
  assert.equal(await readFile(path.join(userData,'image-studio.config.json'),'utf8'),configBefore)
  assert.equal(await readFile(path.join(userData,'image-new.history.json'),'utf8'),legacyText)
  await page.getByRole('button',{name:'关闭项目管理',exact:true}).click();await quit();await launch()
  assert.equal((await page.evaluate(()=>window.desktopBridge.projects.list())).length,0,'restart must not reimport legacy history or create a blank project')
  assert.equal((await page.evaluate(()=>window.desktopBridge.library.read())).templates.length,3)
  await page.getByRole('button',{name:'新建项目开始',exact:true}).click();await openTemplates(page);await page.getByLabel('模板分类',{exact:true}).selectOption('mine');assert.match(await page.getByLabel('选择工作模板',{exact:true}).innerText(),/菜单统一模板/)
  const options=await page.getByLabel('选择工作模板',{exact:true}).locator('option').evaluateAll(nodes=>nodes.map(node=>({label:node.label,value:node.value})))
  await page.getByLabel('选择工作模板',{exact:true}).selectOption(options.find(item=>item.label==='旧商品配方').value);await page.getByRole('button',{name:'删除我的模板',exact:true}).click();await page.getByRole('button',{name:'确认删除模板',exact:true}).click();await until(async()=>(await page.locator('.template-notice').innerText()).includes('已删除'))
  await closeTemplates(page);await renameProject(page,'新项目共享模板');await save();await quit();await launch();assert.equal((await page.evaluate(()=>window.desktopBridge.library.read())).templates.length,2)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1240,820));await openManager();await page.screenshot({path:path.join(output,'projects-manager-compact.png'),scale:'css'});await page.getByRole('button',{name:'关闭项目管理',exact:true}).click()
  // Browser IndexedDB v1 upgrade, legacy template migration and transactional deletion.
  browser=await pw.chromium.launch(browserOptions())
  const context=await browser.newContext({viewport:{width:1240,height:820}}),bp=await context.newPage();bp.setDefaultTimeout(10000);bp.on('pageerror',e=>errors.push(e.message))
  const url=page.url();await bp.route(url,route=>route.fulfill({contentType:'text/html',body:'<html><body>test setup</body></html>'}));await bp.goto(url)
  await bp.evaluate(record=>new Promise((resolve,reject)=>{const open=indexedDB.open('image-new-projects',1);open.onupgradeneeded=()=>open.result.createObjectStore('projects',{keyPath:'id'});open.onsuccess=()=>{const db=open.result,tx=db.transaction('projects','readwrite');tx.objectStore('projects').put(record);tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)};open.onerror=()=>reject(open.error)}),b)
  await bp.unroute(url);await bp.reload();await openTemplates(bp);await bp.getByLabel('模板分类',{exact:true}).selectOption('mine');assert.match(await bp.getByLabel('选择工作模板',{exact:true}).innerText(),/旧人物配方/)
  await closeTemplates(bp);await projectAction(bp,'管理项目');await bp.getByRole('button',{name:'移入最近删除',exact:true}).click();await bp.getByRole('button',{name:'确认移入最近删除',exact:true}).click();await bp.getByRole('button',{name:'最近删除的项目（1）',exact:true}).click();await bp.getByRole('button',{name:'彻底删除',exact:true}).click();await bp.getByLabel('确认删除的项目名称',{exact:true}).fill('旧人物项目');await bp.getByRole('button',{name:'确认彻底删除',exact:true}).click();await until(async()=>await bp.getByRole('button',{name:'最近删除的项目（0）',exact:true}).count()===1)
  await bp.getByRole('button',{name:'关闭项目管理',exact:true}).click();await bp.reload();await bp.getByRole('button',{name:'新建项目开始',exact:true}).click();await openTemplates(bp);await bp.getByLabel('模板分类',{exact:true}).selectOption('mine');assert.match(await bp.getByLabel('选择工作模板',{exact:true}).innerText(),/旧人物配方/)
  await browser.close();browser=null
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({passed:true,userData,checks:['legacy library migration','non-destructive template browse/apply confirmation','global templates after project purge','rename/trash/cancel/restore/purge','queued save and active-request deletion guards','typed destructive confirmation and file cleanup','no empty project or legacy resurrection after restart','native 1240x820 layout','IndexedDB v1 upgrade and deletion']},null,2))
}finally{await browser?.close();await quit().catch(()=>{})}
