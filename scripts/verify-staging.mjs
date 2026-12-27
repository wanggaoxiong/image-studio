// Read the staging example only. No DNS lookups, external requests, or production credentials.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { preflight } from '../deploy/check-saas.mjs'

const env = parseEnv(readFileSync(new URL('../deploy/listingworker.env.example',import.meta.url),'utf8'))
const hosts = ['APP_PUBLIC_HOST','OPS_ADMIN_HOST','SHARE_PUBLIC_HOST'].map(key => {
  env[key] = env[key].replace('${STUDIO_BASE_DOMAIN}',env.STUDIO_BASE_DOMAIN)
  return env[key]
})
const [app,ops,share] = hosts
assert.deepEqual(hosts,['studio-beta','studio-ops-beta','studio-share-beta'].map(label => `${label}.listingworker.com`))
const dir = mkdtempSync(join(tmpdir(),'studio-staging-'))
let child
try {
  Object.assign(env,{HOST:'127.0.0.1',PORT:'0',DATA_DIR:dir,CONFIG_PATH:join(dir,'config.json'),IMAGE_STUDIO_MASTER_KEY:randomBytes(32).toString('hex')})
  const checks = preflight(env)
  console.log(checks)
  assert.ok(checks.ok)
  child = fork(new URL('../desktop/server.mjs',import.meta.url),[],{env})
  const [{readyPort}] = await once(child,'message',{signal:AbortSignal.timeout(15000)})
  for (const [host,path,expected] of [[app,'/',200],[ops,'/ops/',200],[app,'/ops/',404],[share,'/ops/',404],
    [share,'/api/session',404],[app,'/api/health?deep=1',200],['admin.listingworker.com','/',403]]) {
    const result = await new Promise((resolve,reject) => {
      request({host:'127.0.0.1',port:readyPort,path,headers:{Host:host},signal:AbortSignal.timeout(5000)},res => {
        res.resume(); resolve(res.statusCode)
      }).on('error',reject).end()
    })
    console.log(host,path,result)
    assert.equal(result,expected)
  }
} finally {
  if (child?.exitCode === null && child.signalCode === null) {
    const closed = once(child,'close'); child.kill(); await closed
  }
  rmSync(dir,{recursive:true,force:true,maxRetries:4})
}
