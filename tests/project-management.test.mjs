import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,readFile,readdir,symlink,access} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {workTemplates,cleanTemplate,templateExport,templateImport,migrateProjectTemplates,emptyLibrary} from '../web/shared/template-library.mjs'
const {createProjectStore}=createRequire(import.meta.url)('../desktop/project-store.cjs')
const {createHistoryStore}=createRequire(import.meta.url)('../desktop/history-store.cjs')
const recipe=()=>({...workTemplates[0],id:randomUUID(),name:'我的人物模板'})
const project=()=>({id:randomUUID(),name:'测试项目',revision:0,workspace:{schemaVersion:1,history:[{id:randomUUID(),afterUrl:'data:image/png;base64,AA=='}],recipes:[recipe()]}})
const setup=async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'image-new-manager-test-'));return {dir,store:createProjectStore(dir)}}

test('legacy templates from all projects migrate once without overwriting project files',async()=>{
  const {dir,store}=await setup(),a=project(),b=project()
  b.workspace.recipes=[{...a.workspace.recipes[0],id:'old-copy'}]
  for(const item of [a,b])await createHistoryStore(path.join(dir,'projects',item.id),{filename:'project.json',assetDirectory:'assets'}).save([{...item,version:1,revision:1,updatedAt:new Date().toISOString()}])
  const before=await readFile(path.join(dir,'projects',a.id,'project.json'),'utf8')
  const first=await store.catalog();assert.equal(first.library.templates.length,1);assert.equal(first.library.migrated.length,2)
  assert.equal(await readFile(path.join(dir,'projects',a.id,'project.json'),'utf8'),before)
  const again=await createProjectStore(dir).catalog();assert.equal(again.library.templates.length,1)
  await store.updateLibrary({type:'remove',id:first.library.templates[0].id})
  assert.equal((await store.catalog()).library.templates.length,0,'deleting a migrated template does not resurrect it on next launch')
})
test('trash, restore and rename preserve project assets and increment revisions',async()=>{
  const {store}=await setup(),a=project(),saved=await store.save(a)
  const renamed=await store.mutate({id:a.id,revision:saved.revision,action:'rename',name:'交付项目'})
  assert.equal(renamed.name,'交付项目')
  const trashed=await store.mutate({id:a.id,revision:renamed.revision,action:'trash'})
  assert.ok(trashed.deletedAt);assert.ok((await store.list({includeBytes:true}))[0].bytes>0)
  const loaded=await store.load(a.id);assert.equal(loaded.workspace.history[0].afterUrl,a.workspace.history[0].afterUrl)
  await assert.rejects(store.save({...a,revision:trashed.revision}),/删除/)
  const restored=await store.mutate({id:a.id,revision:trashed.revision,action:'restore'});assert.equal(restored.deletedAt,null)
  const next=await store.save({...loaded,revision:restored.revision});assert.equal(next.revision,restored.revision+1)
})
test('purge requires trashed state and typed name; only project files are deleted',async()=>{
  const {dir,store}=await setup(),a=project(),b=project(),saved=await store.save(a)
  await store.save(b);await store.updateLibrary({type:'initialize'})
  const config='{"apiKey":"do-not-touch-config"}';await writeFile(path.join(dir,'image-new.config.json'),config)
  await assert.rejects(store.mutate({id:a.id,revision:saved.revision,action:'purge',confirmName:a.name}),/先将项目/)
  const trashed=await store.mutate({id:a.id,revision:saved.revision,action:'trash'})
  await assert.rejects(store.mutate({id:a.id,revision:trashed.revision,action:'purge',confirmName:'wrong'}),/确认不匹配/)
  await store.mutate({id:a.id,revision:trashed.revision,action:'purge',confirmName:a.name})
  await assert.rejects(access(path.join(dir,'projects',a.id)))
  assert.equal((await store.load(b.id)).workspace.history.length,1)
  assert.equal(await readFile(path.join(dir,'image-new.config.json'),'utf8'),config)
  assert.equal((await store.library()).templates.length,1)
  const reopened=createProjectStore(dir)
  await assert.rejects(reopened.save({...a,revision:0}),/删除/)
  await assert.rejects(reopened.save({...a,revision:trashed.revision}),/删除/)
  assert.equal((await reopened.catalog()).library.initialized,true)
})
test('stale project mutation and queued autosave cannot overwrite trash or newer revisions',async()=>{
  const {store}=await setup(),a=project(),saved=await store.save(a)
  const actions=await Promise.allSettled([store.mutate({id:a.id,revision:saved.revision,action:'trash'}),store.save({...a,revision:saved.revision})])
  assert.equal(actions[0].status,'fulfilled');assert.equal(actions[1].status,'rejected')
  await assert.rejects(store.mutate({id:a.id,revision:saved.revision,action:'restore'}),/更新/)
})
test('concurrent library additions merge instead of replacing each other and strip secrets',async()=>{
  const {store}=await setup(),a=recipe(),b={...recipe(),name:'商品模板'}
  a.settings={...a.settings,apiKey:'NEVER-COPY',connection:{apiKey:'NEVER-COPY'},delivery:{...a.settings.delivery,token:'NEVER-COPY'}}
  await Promise.all([store.updateLibrary({type:'add',templates:[a]}),store.updateLibrary({type:'add',templates:[b]})])
  const state=await store.library();assert.equal(state.templates.length,2);assert.equal(JSON.stringify(state).includes('NEVER-COPY'),false)
  await assert.rejects(store.updateLibrary({type:'add',templates:[a]}),/重复/)
})
test('library backup recovers corrupted primary and refuses overwrite if both copies are corrupt',async()=>{
  const {dir,store}=await setup()
  await store.updateLibrary({type:'add',templates:[recipe()]});await store.updateLibrary({type:'initialize'})
  const file=path.join(dir,'image-new.library.json');await writeFile(file,'{broken')
  assert.equal((await store.library()).templates.length,1)
  await store.updateLibrary({type:'initialize'});await writeFile(file,'{bad');await writeFile(`${file}.bak`,'{bad')
  await assert.rejects(store.updateLibrary({type:'add',templates:[recipe()]}),/读取失败/)
  assert.equal(await readFile(file,'utf8'),'{bad')
})
test('invalid paths and project symlinks never cause external deletion',async()=>{
  const {dir,store}=await setup(),outside=await mkdtemp(path.join(os.tmpdir(),'image-new-external-')),a=project()
  await store.save(a)
  const linkId=randomUUID();await symlink(outside,path.join(dir,'projects',linkId),'dir')
  await writeFile(path.join(outside,'keep.txt'),'keep')
  await assert.rejects(store.mutate({id:linkId,revision:0,action:'purge'}),/目录异常/)
  await assert.rejects(store.mutate({id:'../../outside',revision:0,action:'purge'}),/ID 无效/)
  assert.equal(await readFile(path.join(outside,'keep.txt'),'utf8'),'keep')
  assert.equal((await store.list()).find(item=>item.id===linkId).broken,true)
})
test('all template categories preserve former industry guidance; import exports category and settings only',()=>{
  for(const category of ['ecommerce','food','real-estate','branding','education','healthcare','travel','portrait','industrial']){
    const items=workTemplates.filter(item=>item.category===category)
    assert.ok(items.length>=4);assert.ok(items.every(item=>cleanTemplate(item).settings.prompt.length>10))
  }
  const exported=templateExport([{...recipe(),apiKey:'do-not-export'}]),imported=templateImport(exported)
  assert.equal(imported[0].category,'portrait');assert.equal(JSON.stringify(exported).includes('do-not-export'),false)
  const migrated=migrateProjectTemplates(emptyLibrary(),[{id:'p',workspace:{recipes:[recipe()]}}]);assert.equal(migrated.templates.length,1)
})
test('interrupted permanent cleanup remains visible and retryable after project files are gone',async()=>{
  const {dir,store}=await setup(),a=project(),saved=await store.save(a)
  const trashed=await store.mutate({id:a.id,revision:saved.revision,action:'trash'})
  await store.mutate({id:a.id,revision:trashed.revision,action:'purge',confirmName:a.name})
  const state=await store.library()
  // Simulate process death after file removal but before clearing the cleanup journal.
  await createHistoryStore(dir,{filename:'image-new.library.json'}).save([{...state,pendingPurges:[{...trashed,purgePending:true}]}])
  const reopened=createProjectStore(dir),catalog=await reopened.catalog()
  assert.equal(catalog.projects[0].purgePending,true);assert.equal(catalog.projects[0].name,a.name)
  await assert.rejects(reopened.mutate({id:a.id,revision:trashed.revision,action:'restore'}),/彻底删除/)
  await reopened.mutate({id:a.id,revision:trashed.revision,action:'purge',confirmName:a.name})
  assert.equal((await reopened.list()).length,0);assert.equal((await reopened.library()).templates.length,1)
})
