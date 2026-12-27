import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { agreementFor, changeAgreement, settleCycle } from '../desktop/lib/billing.mjs'
import { wechatPayRehearsal } from '../scripts/lib/wechatpay-rehearsal.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'studio-wechat-test-'))
  const studio = createStudioDatabases(dir)
  t.after(() => { studio.close(); rmSync(dir,{recursive:true,force:true}) })
  const db = studio.coreDb
  db.exec("INSERT INTO workspaces(id,slug,name,created_at,updated_at,credit_balance_micros) VALUES ('demo','demo','test','','',200)")
  const agreement = changeAgreement(db,{action:'create',workspaceId:'demo',provider:'wechatpay-test',currency:'CNY',amountCents:990,days:30},'qa')
  const config = { agreement,workspaceId:'demo',appId:'wxTest',merchantId:'demoMerchant' }
  const consent = { appId:config.appId,merchantId:config.merchantId,agreementId:agreement.id,currency:'CNY',amountCents:990,contractId:'test-contract',authorized:true }
  return { config, consent, gateway:wechatPayRehearsal(config), settle:receipt => settleCycle(db,receipt,1),
    cycles:() => agreementFor(db,'demo').cycles, balance:() => db.prepare('SELECT credit_balance_micros AS n FROM workspaces').get().n }
}

test('微信支付离线：签约须明确同意，同一周期受理中或超时仅查单，不重复申请', t => {
  const {gateway,consent,config,cycles} = fixture(t)
  assert.throws(() => wechatPayRehearsal({...config,agreement:{...config.agreement,currency:'USD'}}))
  assert.throws(() => gateway.prepare(1))
  assert.throws(() => gateway.sign({...consent,authorized:false}))
  gateway.sign(consent)
  assert.throws(() => gateway.prepare(2))
  const order = gateway.prepare(1)
  for (const status of ['accepted','processing','unknown']) {
    assert.equal(gateway.result({...order,status}).status,'query')
    assert.deepEqual(gateway.prepare(1),{...order,action:'query'})
  }
  assert.equal(cycles(),0)
})

test('微信支付离线：匹配商户、协议和金额，到账才续期，重复通知及入账中断可恢复',t => {
  const {gateway,consent,cycles,settle,balance} = fixture(t)
  gateway.sign(consent)
  const paid = {...gateway.prepare(1),transactionId:'demo1',status:'paid'}
  for (const key of ['merchantId','appId','contractId','amountCents','currency','cycle','agreementId','outTradeNo','transactionId']) {
    assert.throws(() => gateway.result({...paid,[key]:null},settle))
  }
  assert.throws(() => gateway.result(paid,() => { throw Error('database busy') }),/busy/)
  assert.equal(cycles(),0)
  assert.equal(gateway.prepare(1).action,'query')
  assert.equal(gateway.result({...paid,days:500,workspaceId:'other'},settle).endsAt,1+30*86400000)
  assert.equal(gateway.result(paid,settle).duplicate,true)
  assert.throws(() => gateway.result({...paid,transactionId:'other'},settle))
  const second = {...gateway.prepare(2),status:'paid',transactionId:'demo1'}
  assert.throws(() => gateway.result(second,settle),/冲突/)
  assert.equal(gateway.result({...second,transactionId:'demo2'},settle).endsAt,1+60*86400000)
  assert.equal(cycles(),2)
  assert.equal(balance(),200)
})

test('微信支付离线：失败不续期，解约禁止后续申请，在途结果转人工核对',t => {
  const {gateway,consent,cycles,settle} = fixture(t)
  gateway.sign(consent)
  const first = gateway.prepare(1)
  assert.equal(gateway.result({...first,status:'failed'},settle).status,'failed')
  const retry = gateway.prepare(1)
  assert.notEqual(first.outTradeNo,retry.outTradeNo)
  assert.equal(gateway.cancel(consent.contractId),'reconcile')
  assert.throws(() => gateway.prepare(1))
  assert.throws(() => gateway.sign(consent))
  assert.equal(gateway.result({...retry,status:'paid',transactionId:'late'},settle).status,'reconcile')
  assert.equal(cycles(),0)
})
