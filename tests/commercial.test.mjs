import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { issueLicense, issueOrder } from '../scripts/issue-license.mjs'
import { desktopLicense, prepareLicense, installLicense } from '../desktop/lib/entitlements.mjs'
import { distributionOptions } from '../scripts/lib/distribution.mjs'
import { collectBuildInfo } from '../scripts/generate-build-info.mjs'
import { preflight } from '../deploy/check-saas.mjs'
import { licenseFixture } from './fixtures/license.mjs'

function temp(t) {
  const dir=mkdtempSync(join(tmpdir(),'studio-commercial-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
test('offline orders require matching issuer, explicit term, and one file per order; only confirmed contents activate', t=>{
  const dir=temp(t)
  const {privateKey, publicKey}=generateKeyPairSync('ed25519')
  const pem=publicKey.export({type:'spki',format:'pem'})
  const order={orderId:'TEST-001',subject:'QA',edition:'pro',expiresAt:new Date(Date.now()+3600000).toISOString()}
  for(const expiresAt of [undefined,'2020-01-01T12:00:00Z','2099-02-30T00:00:00Z','not-a-date']) {
    assert.throws(()=>issueLicense({...order,expiresAt}, privateKey,pem), /expiresAt/)
  }
  assert.throws(()=>issueLicense(order,privateKey,licenseFixture().key),/不匹配/)
  assert.throws(()=>issueLicense({...order,orderId:'../wrong'},privateKey,pem),/订单/)
  const files=['test-only.pem','public.pem','order.json'].map(f=>join(dir,f))
  writeFileSync(files[0],privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600})
  writeFileSync(files[1],pem);writeFileSync(files[2],JSON.stringify(order))
  const name=issueOrder(...files,dir)
  assert.throws(()=>issueOrder(...files,dir),{code:'EEXIST'})
  const file=join(dir,name)
  const confirmed=prepareLicense(file,pem)
  assert.equal(desktopLicense(dir,pem).status,'community')
  writeFileSync(file,JSON.stringify(issueLicense({...order,edition:'enterprise',expiresAt:null},privateKey,pem)))
  installLicense(dir,confirmed,pem)
  assert.equal(desktopLicense(dir,pem).edition,'pro')
  assert.equal(installLicense(dir,prepareLicense(file,pem),pem).edition,'enterprise')
  assert.equal(JSON.parse(readFileSync(join(dir,'studio-license.json'))).signature,JSON.parse(readFileSync(file)).signature)
})
test('preview builds require a dedicated identity and cannot use stable distribution',t=>{
  const dir=temp(t);writeFileSync(join(dir,'package.json'),'{"version":"2.0.0-rc.3"}')
  const env={STUDIO_LICENSE_PREVIEW:'1',STUDIO_LICENSE_PUBLIC_KEY:licenseFixture().key}
  assert.ok(collectBuildInfo(dir,{env}).licensePreview)
  assert.equal(distributionOptions('mac',env).productName,'Image Studio Preview')
  for(const mode of [{STUDIO_DISTRIBUTION:'stable'},{BUILD_GIT_TAG:'v2.0.0'},{STUDIO_LICENSE_PUBLIC_KEY:''}]){
    assert.throws(()=>distributionOptions('mac',{...env,...mode}))
    assert.throws(()=>collectBuildInfo(dir,{env:{...env,...mode}}))
  }
})
test('SaaS preflight validates separate assets and persists no configuration or sensitive values',t=>{
  const dir=temp(t)
  const env={STUDIO_MODE:'saas',STUDIO_STRICT_DEPLOY:'1',APP_PUBLIC_HOST:'studio.example.test',OPS_ADMIN_HOST:'ops.example.test',SHARE_PUBLIC_HOST:'share.example.test',DATA_DIR:dir,CONFIG_PATH:join(dir,'config.json'),IMAGE_STUDIO_MASTER_KEY:'example-only'.repeat(4)}
  for(const [folder,prefix] of [['dist','/'],['ops-dist','/ops/']]) {
    const root=join(dir,'web',folder);mkdirSync(join(root,'assets'),{recursive:true})
    writeFileSync(join(root,'index.html'),`<script src="${prefix}assets/test.js"></script>`)
    writeFileSync(join(root,'assets/test.js'),'test')
  }
  for (const file of ['package.json','build-info.json']) writeFileSync(join(dir,file),'{"version":"2.0.0"}')
  assert.equal(preflight(env,dir).ok,true)
  for(const bad of [{STUDIO_STRICT_DEPLOY:'0'},{OPS_ADMIN_HOST:env.APP_PUBLIC_HOST},{OPS_STATIC_DIR:join(dir,'web/dist')},{CONFIG_PATH:join(dir,'other','config.json')},{STUDIO_OTP_DEV_SANDBOX:'1'}]){
    const result=preflight({...env,...bad},dir); assert.equal(result.ok,false);assert.doesNotMatch(JSON.stringify(result),/example-only|\.example\.test/)
  }
})

test('preflight CLI exits nonzero from an aliased release directory on bad settings', { skip:process.platform==='win32' }, async t=>{
  const { symlinkSync }=await import('node:fs')
  const { spawnSync }=await import('node:child_process')
  const alias=join(temp(t),'current')
  symlinkSync(process.cwd(),alias,'dir')
  const result=spawnSync(process.execPath,[join(alias,'deploy/check-saas.mjs')],{env:{STUDIO_MODE:'web'}, encoding:'utf8'})
  assert.equal(result.status,1)
  assert.equal(JSON.parse(result.stdout).ok,false)
})
