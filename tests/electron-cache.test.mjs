import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {electronCacheRoots,verifiedElectronArchive} from '../scripts/lib/electron-cache.mjs'
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'image-new-electron-cache-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const electron=path.join(root,'node_modules/electron'),cache=path.join(root,'cache'),filename='electron-v44.3.0-darwin-arm64.zip',content=Buffer.from('archive fixture bytes'),hash=createHash('sha256').update(content).digest('hex')
  fs.mkdirSync(electron,{recursive:true});fs.mkdirSync(cache)
  fs.writeFileSync(path.join(electron,'package.json'),JSON.stringify({version:'44.3.0'}))
  fs.writeFileSync(path.join(root,'package-lock.json'),JSON.stringify({packages:{'node_modules/electron':{version:'44.3.0'}}}))
  fs.writeFileSync(path.join(electron,'checksums.json'),JSON.stringify({[filename]:hash}))
  return {root,electron,cache,filename,content,hash,lookup:options=>verifiedElectronArchive(root,options || {platform:'mac',arch:'arm64'},{cacheRoots:[cache],log:()=>{}})}
}
test('Electron cache requires target, locked version and SHA256, not filename alone',t=>{
  const f=fixture(t),folder=path.join(f.cache,'urlhash');fs.mkdirSync(folder)
  const file=path.join(folder,f.filename);fs.writeFileSync(file,f.content)
  assert.equal(f.lookup().file,file);assert.equal(f.lookup().sha256,f.hash)
  assert.equal(f.lookup({platform:'mac',arch:'x64'}),null)
  assert.equal(f.lookup({platform:'win',arch:'arm64'}),null)
  fs.writeFileSync(path.join(f.electron,'package.json'),'{"version":"44.2.0"}')
  assert.throws(()=>f.lookup(),/lockfile/)
})
test('bad checksum, empty archive and missing checksums fall back without deleting cache',t=>{
  const f=fixture(t),file=path.join(f.cache,f.filename)
  fs.writeFileSync(file,'corrupt');assert.equal(f.lookup(),null);assert.equal(fs.readFileSync(file,'utf8'),'corrupt')
  fs.writeFileSync(file,'');assert.equal(f.lookup(),null)
  fs.writeFileSync(file,f.content);fs.unlinkSync(path.join(f.electron,'checksums.json'));assert.equal(f.lookup(),null)
})
test('corrupt first cache does not hide a subsequent verified cache',t=>{
  const f=fixture(t);fs.writeFileSync(path.join(f.cache,f.filename),'corrupt')
  fs.mkdirSync(path.join(f.cache,'other'));const file=path.join(f.cache,'other',f.filename);fs.writeFileSync(file,f.content)
  assert.equal(f.lookup().file,file)
})
test('Electron cache defaults are host-specific, custom cache is additive',()=>{
  assert.deepEqual(electronCacheRoots('darwin','/home/test',{}),[path.resolve('/home/test/Library/Caches/electron')])
  assert.deepEqual(electronCacheRoots('win32','/home/test',{LOCALAPPDATA:'/local'}),[path.resolve('/local/electron/Cache')])
  assert.deepEqual(electronCacheRoots('darwin','/home/test',{electron_config_cache:'/custom'}),[path.resolve('/custom'),path.resolve('/home/test/Library/Caches/electron')])
})
