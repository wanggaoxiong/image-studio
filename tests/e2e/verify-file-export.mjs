// All dialogs and image responses below belong to this isolated test application.
import assert from 'node:assert/strict'
import {licenseFixture} from '../fixtures/license.mjs'
import {writeFile,mkdtemp,mkdir,readdir,readFile,realpath} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createRequire} from 'node:module'
import {root,loadPlaywright,electronOptions} from './runtime.mjs'
import {openTemplates,closeTemplates,workAction,renameProject,saveProject} from './studio-ui.mjs'
const pw=await loadPlaywright(),JSZip=createRequire(path.join(root,'web/package.json'))('jszip')
const userData=await mkdtemp(path.join(os.tmpdir(),'image-new-file-export-')),parent=path.join(userData,'exports'),output=path.join(root,'output/verification');await mkdir(parent);await mkdir(output,{recursive:true})
const pro=licenseFixture()
await writeFile(path.join(userData,'studio-license.json'),pro.issue())
let app,page;const errors=[]
const until=async fn=>{const end=Date.now()+15000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,50))}throw new Error('UI condition timed out')}
const start=async()=>{const opts=electronOptions(userData);opts.env.STUDIO_LICENSE_PUBLIC_KEY=pro.key;app=await pw._electron.launch(opts);page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));await page.locator('.project-switcher').waitFor()}
const choose=async canceled=>app.evaluate(({dialog,shell},{parent,canceled})=>{dialog.showOpenDialog=async()=>({canceled,filePaths:canceled?[]:[parent]});shell.openPath=async value=>{globalThis.__openedExport=value;return ''}},{parent,canceled})
const download=async click=>{const target=path.join(userData,`download-${Date.now()}.zip`);await app.evaluate(({BrowserWindow},target)=>{globalThis.__download=null;BrowserWindow.getAllWindows()[0].webContents.session.once('will-download',(_e,item)=>{item.setSavePath(target);item.once('done',(_e,state)=>globalThis.__download=state)})},target);await click();await until(async()=>await app.evaluate(()=>globalThis.__download)==='completed');return readFile(target)}
try{
  await start();await page.getByRole('button',{name:'新建项目开始',exact:true}).click();await page.getByLabel('Endpoint',{exact:true}).fill('https://example.invalid/openai/v1');await page.getByLabel('API Key',{exact:true}).fill('TEST-NOT-A-REAL-KEY');await page.getByRole('button',{name:'保存并设为当前',exact:true}).click();await renameProject(page,'文件交付测试')
  const images=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=400;c.height=280;const ctx=c.getContext('2d');ctx.fillStyle='#eacca9';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#3677a0';ctx.fillRect(50,50,200,140);return[c.toDataURL('image/jpeg',.85),c.toDataURL('image/png')]})
  let calls=0
  await page.route('**/api/images/generate',route=>{calls++;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({images:images.map(dataUrl=>({dataUrl}))})})})
  await page.getByRole('button',{name:/^文生图：/}).click();await page.getByLabel('输出数量').selectOption('2');await page.getByRole('button',{name:'开始文生图',exact:true}).click();await until(async()=>await page.getByRole('button',{name:'开始文生图',exact:true}).isEnabled())
  await workAction(page,'交付导出');let dialog=page.getByRole('dialog',{name:'批量交付与规格导出',exact:true})
  assert.equal(await dialog.getByLabel('导出保存方式',{exact:true}).inputValue(),'files')
  assert.equal(await dialog.getByLabel('统一尺寸、居中和留白',{exact:true}).isChecked(),false)
  await dialog.getByRole('button',{name:'选当前组',exact:true}).click()
  // Cancel means no folder creation and no false success.
  await choose(true);await dialog.getByRole('button',{name:'导出 2 项',exact:true}).click();await until(async()=>(await dialog.locator('.export-footer').innerText()).includes('已取消'))
  assert.deepEqual(await readdir(parent),[])
  await choose(false);await dialog.getByRole('button',{name:'导出 2 项',exact:true}).click();await until(async()=>(await dialog.locator('.export-footer').innerText()).includes('已保存 2 张'))
  const folders=await readdir(parent);assert.equal(folders.length,1);const folder=path.join(parent,folders[0]),files=await readdir(folder);assert.equal(files.length,3)
  const manifest=JSON.parse(await readFile(path.join(folder,'参数清单.json'),'utf8'));assert.equal(manifest.items.length,2)
  for(const [index,ext] of ['jpg','png'].entries()){
    const entry=manifest.items.find(x=>x.format===ext);assert.ok(entry.filename.endsWith('.'+ext));assert.equal(entry.delivery.enabled,false)
    assert.deepEqual(await readFile(path.join(folder,entry.filename)),Buffer.from(images[index].split(',')[1],'base64'))
  }
  assert.ok(!JSON.stringify(manifest).includes('TEST-NOT-A-REAL-KEY'))
  await dialog.getByRole('button',{name:'打开文件夹',exact:true}).click();assert.equal(await app.evaluate(()=>globalThis.__openedExport),await realpath(folder))
  // A second export never overwrites the first; optional manifest really is optional.
  await dialog.getByLabel('附带无密钥参数清单',{exact:true}).uncheck()
  await dialog.getByLabel('导出文件名规则',{exact:true}).fill('同名图片')
  await dialog.getByRole('button',{name:'导出 2 项',exact:true}).click();await until(async()=> (await readdir(parent)).length===2 && (await dialog.locator('.export-footer').innerText()).includes('已保存 2 张'))
  const second=(await readdir(parent)).find(x=>x!==folders[0]);assert.equal((await readdir(path.join(parent,second))).length,2)
  await dialog.getByRole('button',{name:'清空',exact:true}).click()
  await dialog.locator('.export-grid article input').first().check()
  await dialog.getByRole('button',{name:'导出 1 项',exact:true}).click()
  await until(async()=> (await readdir(parent)).length===3 && (await dialog.locator('.export-footer').innerText()).includes('已保存 1 张'))
  const single=(await readdir(parent)).find(x=>x!==folders[0]&&x!==second);assert.equal((await readdir(path.join(parent,single))).length,1)
  await dialog.getByRole('button',{name:'选当前组',exact:true}).click()
  // Keep buttons visible at the supported small window size.
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1240,820));await page.screenshot({path:path.join(output,'export-files-fixed-footer.png'),scale:'css'})
  const button=await dialog.getByRole('button',{name:'导出 2 项',exact:true}).boundingBox();assert.ok(button.y+button.height<await page.evaluate(()=>innerHeight))
  // ZIP contains exactly the same raw files; extension is inferred from bytes.
  await dialog.getByLabel('导出保存方式',{exact:true}).selectOption('zip')
  const zip=await JSZip.loadAsync(await download(()=>dialog.getByRole('button',{name:'导出 2 项',exact:true}).click()))
  assert.equal(Object.keys(zip.files).length,2);assert.deepEqual(await zip.file('同名图片.jpg').async('nodebuffer'),Buffer.from(images[0].split(',')[1],'base64'))
  await dialog.getByRole('button',{name:'关闭',exact:true}).click();await saveProject(page);await until(async()=>await page.locator('.project-save-status').getAttribute('title')==='已保存到本机')
  await app.close();app=null;await start();await workAction(page,'交付导出');dialog=page.getByRole('dialog',{name:'批量交付与规格导出',exact:true})
  assert.equal(await dialog.getByLabel('导出保存方式',{exact:true}).inputValue(),'zip');assert.equal(await dialog.getByLabel('附带无密钥参数清单',{exact:true}).isChecked(),false);assert.equal(await dialog.getByLabel('导出文件名规则',{exact:true}).inputValue(),'同名图片')
  // Applying a generation template exposes its preset, not a silent export override.
  await dialog.getByRole('button',{name:'关闭',exact:true}).click()
  await openTemplates(page);await page.getByLabel('选择工作模板',{exact:true}).selectOption('stickers')
  await page.getByRole('button',{name:'应用模板',exact:true}).click()
  await page.getByRole('button',{name:'确认替换并应用',exact:true}).click()
  await workAction(page,'交付导出');dialog=page.getByRole('dialog',{name:'批量交付与规格导出',exact:true})
  assert.equal(await dialog.getByLabel('导出保存方式',{exact:true}).inputValue(),'zip')
  assert.equal(await dialog.getByLabel('统一尺寸、居中和留白',{exact:true}).isChecked(),false)
  assert.equal(await dialog.getByLabel('导出文件名规则',{exact:true}).inputValue(),'同名图片')
  await dialog.getByRole('button',{name:'应用交付预设',exact:true}).click()
  assert.equal(await dialog.getByLabel('统一尺寸、居中和留白',{exact:true}).isChecked(),true)
  assert.equal(await dialog.getByLabel('画布宽',{exact:true}).inputValue(),'1024')
  // Simulated disk failure surfaces partial output and releases the export session.
  await choose(false);await dialog.getByLabel('导出保存方式',{exact:true}).selectOption('files')
  await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('exports:write');ipcMain.handle('exports:write',()=>{throw new Error('模拟磁盘写入失败')})})
  await dialog.getByRole('button',{name:/^导出 \d+ 项$/}).click();await until(async()=>(await dialog.locator('.export-footer').innerText()).includes('导出未完成'))
  assert.ok((await dialog.locator('.export-footer').innerText()).includes('模拟磁盘写入失败'))
  await dialog.getByRole('button',{name:'关闭',exact:true}).click()
  assert.equal(calls,1);assert.deepEqual(errors,[])
  console.log(JSON.stringify({passed:true,userData,checks:['native dialog cancel/no writes','single/multiple images + optional JSON','JPEG and PNG original bytes preserved','unique export folders/no overwrite','open only chosen export folder','ZIP/file content parity','fixed footer at 1240x820','project export preference recovery','generation template does not override export settings','explicit delivery preset application','failure reporting/session release'],calls},null,2))
}catch(error){if(page&&!page.isClosed())await page.screenshot({path:path.join(output,'file-export-failure.png'),scale:'css'}).catch(()=>{});throw error}finally{if(app)await app.close().catch(()=>{})}
