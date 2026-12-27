import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { manageOrder, licenseOrders } from '../desktop/lib/license-orders.mjs'
import { issueLicense } from '../scripts/issue-license.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'studio-orders-'))
  const studio = createStudioDatabases(dir)
  t.after(() => { studio.close(); rmSync(dir,{recursive:true,force:true}) })
  return studio.coreDb
}

test('order desk: verify only the exact offline order, protect existing delivery and renew once',t => {
  const db = fixture(t)
  const { privateKey,publicKey } = generateKeyPairSync('ed25519')
  const key = publicKey.export({type:'spki',format:'pem'})
  const request = (action,extra) => manageOrder(db,{action,orderId:'TEST-123',...extra},'ops',key)
  const fields = {subject:'customer',edition:'pro',expiresAt:new Date(Date.now()+86400000).toISOString()}
  request('create',fields)
  assert.throws(() => request('create',fields),/已使用/)
  const order = request('export')
  const envelope = issueLicense(order,privateKey,key)
  assert.throws(() => request('issue',{envelope:issueLicense({...order,subject:'other'},privateKey,key)}),/不一致/)
  assert.throws(() => request('download'))
  request('issue',{envelope})
  assert.throws(() => request('issue',{envelope}))
  assert.deepEqual(request('download'),envelope)
  assert.ok(!JSON.stringify(licenseOrders(db,key)).includes(envelope.signature))
  const renewal = {...fields,orderId:'TEST-124',previous:order.orderId}
  assert.throws(() => request('create',renewal))
  request('create',{...renewal,expiresAt:null})
  assert.throws(() => request('create',{...renewal,orderId:'TEST-125',expiresAt:null}))
  request('close'); assert.throws(() => request('download'))
})

import { deviceRequest } from '../desktop/lib/license-orders.mjs'
import { effectiveLicense, onlineClient } from '../desktop/lib/online-license.mjs'
import { collectBuildInfo } from '../scripts/generate-build-info.mjs'
import { randomBytes } from 'node:crypto'
import { changeAgreement, settleCycle, agreementFor } from '../desktop/lib/billing.mjs'
import { subscription } from '../desktop/lib/entitlements.mjs'

const onlineOrder = {orderId:'ONLINE-1',kind:'online',subject:'buyer',edition:'pro',seats:1,expiresAt:new Date(5000000).toISOString()}
const secret = () => randomBytes(32).toString('base64url')
test('one-time activation, seat limit, renewal transfer and unbind',t => {
  const db = fixture(t)
  const admin = (action,extra) => manageOrder(db,{...onlineOrder,action,...extra},'ops',null,0)
  admin('create')
  const first = admin('code').code
  const token = secret()
  const redeem = (code, now = 1) => deviceRequest(db,{action:'activate',token,code},now)
  assert.throws(() => redeem(first,900000))
  const {code} = admin('code')
  assert.throws(() => redeem(first))
  const license = redeem(code)
  assert.deepEqual(redeem(code),license)
  assert.throws(() => deviceRequest(db,{action:'activate',token:secret(),code},2))
  assert.throws(() => admin('code'),/席位/)
  const refresh = now => deviceRequest(db,{action:'refresh',token},now)
  assert.throws(() => refresh(5000000),/到期/)
  admin('create',{orderId:'ONLINE-2',previous:onlineOrder.orderId,expiresAt:null})
  assert.equal(refresh(5000001).expiresAt,null)
  const view = licenseOrders(db,null)
  assert.equal(view.orders[0].devices[0].id,license.deviceId)
  assert.ok(!JSON.stringify(view).includes(token))
  admin('unbind',{orderId:'ONLINE-2',deviceId:license.deviceId})
  assert.throws(() => refresh(5000002),/解绑/)
})

test('online leases expire without overwriting offline entitlement; HTTPS origin pinned at build', () => {
  const local = {status:'active',edition:'pro',expiresAt:null}
  const lease = {edition:'enterprise',until:100,expiresAt:null}
  assert.equal(effectiveLicense(local,lease,90).edition,'enterprise')
  assert.equal(effectiveLicense(local,lease,100),local)
  assert.equal(effectiveLicense(local,{...lease,expiresAt:new Date(1).toISOString()},90),local)
  const build = origin => collectBuildInfo(process.cwd(),{useGit:false,env:{STUDIO_ACTIVATION_ORIGIN:origin}})
  assert.equal(build('https://app.example.test').activationOrigin,'https://app.example.test')
  for (const url of ['http://app.example.test','https://app.example.test/path','https://user@app.example.test']) assert.throws(() => build(url))
})

test('activation credential is not sent to a different origin; release frees the device', async t => {
  const root = mkdtempSync(join(tmpdir(),'studio-device-'))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  let calls = 0
  const fetcher = async (_url,options) => {
    calls++; assert.equal(options.redirect,'error')
    return Response.json({status:'active',edition:'pro',deviceId:'test',expiresAt:null})
  }
  const a = onlineClient({root,origin:'https://first.example.test',fetcher})
  await a.request('activate','code')
  const b = onlineClient({root,origin:'https://next.example.test',fetcher})
  await assert.rejects(b.request('refresh'),/变更/)
  await b.request('release')
  assert.equal(calls,1); assert.equal(b.state().linked,false)
})

test('billing: fixed contract, exact idempotency, sequence, cancellation, rollback, credit isolation', t => {
  const db = fixture(t)
  db.exec("INSERT INTO workspaces(id,slug,name,created_at,updated_at,credit_balance_micros) VALUES ('one','one','test','','',200)")
  const contract = {action:'create',workspaceId:'one',days:30,amountCents:1000,currency:'USD',provider:'qa'}
  const {id} = changeAgreement(db,contract,'admin',0)
  assert.throws(() => changeAgreement(db,contract,'admin',1))
  const event = {...contract,type:'subscription.paid',agreementId:id,cycle:1,externalEventId:'evt1',invoiceId:'inv1',days:500}
  const pay = fields => settleCycle(db,{...event,...fields},1)
  for (const fields of [{amountCents:1},{currency:'CNY'},{workspaceId:'other'},{cycle:2},{type:'subscription.failed'},{planTier:'enterprise'}]) assert.throws(() => pay(fields))
  assert.equal(subscription(db,'one',1).status,'unmanaged')
  db.exec("UPDATE workspaces SET status='suspended'")
  assert.throws(() => pay({}),/未激活/)
  assert.equal(agreementFor(db,'one').cycles,0)
  db.exec("UPDATE workspaces SET status='active'")
  assert.equal(pay({}).endsAt,1+30*86400000)
  assert.equal(pay({}).duplicate,true)
  assert.throws(() => pay({cycle:2,externalEventId:'evt2'}))
  assert.equal(pay({cycle:2,externalEventId:'evt2',invoiceId:'inv2'}).endsAt,1+60*86400000)
  changeAgreement(db,{action:'stop',workspaceId:'one',id},'admin')
  assert.throws(() => pay({cycle:3,externalEventId:'evt3',invoiceId:'inv3'}))
  assert.equal(pay({}).duplicate,true)
  assert.equal(db.prepare('SELECT credit_balance_micros n FROM workspaces').get().n,200)
})
