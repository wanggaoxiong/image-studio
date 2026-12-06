import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createRequire} from 'node:module'
import {exportSettings,cleanExportRecord} from '../web/shared/export-settings.mjs'
import {exportName} from '../web/shared/workflow.mjs'
import {recoverWorkspace} from '../web/shared/project-schema.mjs'
const {createExportStore,safeFilename}=createRequire(import.meta.url)('../desktop/export-store.cjs')
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'image-new-export-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root}
test('file export creates unique directories, preserves exact bytes and never overwrites',async t=>{
  const root=await fixture(t),store=createExportStore(),bytes=new Uint8Array([255,216,255,19,33])
  const first=await store.begin(root,'商品')
  assert.equal(store.busy,true)
  await assert.rejects(store.begin(root,'another'),/进行中/)
  await store.write(first.id,'photo.jpg',bytes);await store.write(first.id,'参数清单.json',new TextEncoder().encode('{}'))
  assert.deepEqual(await fs.readFile(path.join(first.directory,'photo.jpg')),Buffer.from(bytes))
  const done=await store.finish(first.id);assert.equal(done.count,2);assert.equal(store.busy,false)
  assert.equal(await store.directory(first.id),first.directory)
  await assert.rejects(store.write(first.id,'later.png',bytes),/已结束/)
  const second=await store.begin(root,'商品');assert.notEqual(second.directory,first.directory)
  await store.write(second.id,'photo.jpg',bytes)
  await assert.rejects(store.write(second.id,'photo.jpg',bytes),/EEXIST/)
  const partial=await store.finish(second.id,true);assert.equal(partial.failed,true);assert.equal(partial.count,1)
})
test('exports reject traversal, reserved names, symlinks, unapproved sessions and changed directories',async t=>{
  const root=await fixture(t),store=createExportStore()
  for(const name of ['../key.json','/tmp/key.json','a\\b.png','CON.png','.secret.json','bad.png ','script.exe'])assert.throws(()=>safeFilename(name),/文件名/)
  assert.throws(()=>store.write('fake','a.png',new Uint8Array([1])),/会话/)
  const s=await store.begin(root,'safe'),old=s.directory+'-moved'
  await fs.rename(s.directory,old)
  if(process.platform!=='win32')await fs.symlink(root,s.directory,'dir')
  await assert.rejects(store.write(s.id,'a.png',new Uint8Array([1])))
  await assert.rejects(store.finish(s.id,true));assert.equal(store.busy,false)
  await assert.rejects(fs.access(path.join(root,'a.png')))
})
test('export settings are project-local and default to raw standalone files; browser falls back to zip',()=>{
  const options=exportSettings();assert.equal(options.destination,'files');assert.equal(options.delivery.enabled,false)
  assert.equal(exportSettings({},false).destination,'zip')
  const saved=recoverWorkspace({exportPreferences:{...options,manifest:false,template:'{名称}',delivery:{...options.delivery,enabled:true,width:640},apiKey:'SECRET'}})
  assert.equal(saved.exportPreferences.manifest,false);assert.equal(saved.exportPreferences.delivery.width,640);assert.equal(saved.exportPreferences.apiKey,undefined)
  assert.equal(cleanExportRecord({parameters:{apiKey:'SECRET',nested:{token:'SECRET',quality:'high'}}}).parameters.nested.quality,'high')
  assert.ok(!JSON.stringify(cleanExportRecord({parameters:{apiKey:'SECRET',nested:{token:'SECRET'}}})).includes('SECRET'))
})
test('actual encoding determines extension; safe names support UTF8 and collisions',()=>{
  const used=new Set(),item={filename:'source.png'}
  assert.equal(exportName('CON',item,'p',0,used,'jpg'),'_CON.jpg')
  assert.equal(exportName('CON',item,'p',1,used,'jpg'),'_CON_2.jpg')
  const name=exportName('中文'.repeat(100),item,'p',0,new Set(),'webp')
  assert.ok(Buffer.byteLength(name)<220);assert.equal(safeFilename(name),name)
})
test('renderer loss finishes pending writes but does not leave export locked',async t=>{
  const root=await fixture(t),store=createExportStore(),s=await store.begin(root,'partial')
  const write=store.write(s.id,'one.png',new Uint8Array([1,2,3]))
  await store.abandon();await write
  assert.equal(store.busy,false)
  await assert.rejects(store.write(s.id,'two.png',new Uint8Array([4])),/已结束/)
  const next=await store.begin(root,'next');assert.notEqual(next.directory,s.directory)
  await store.finish(next.id)
})
