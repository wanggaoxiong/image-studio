import { randomUUID } from 'node:crypto'
import { renew, subscription } from './entitlements.mjs'
import { reject, transaction } from './license-orders.mjs'

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,100}$/.test(value)
export function agreementFor(db, workspaceId) {
  return db.prepare(`SELECT a.id, provider, amount_cents AS amountCents, currency, days, state,
    (SELECT COUNT(*) FROM billing_receipts WHERE agreement_id=a.id) AS cycles
    FROM billing_agreements a WHERE workspace_id=? ORDER BY rowid DESC LIMIT 1`).get(workspaceId) || null
}

// One billing agreement per workspace. The gateway, not Studio, stores the payment mandate.
export function changeAgreement(db, input, actor, now = Date.now()) {
  const { workspaceId, provider, amountCents, currency, days } = input
  return transaction(db, () => {
    if (input.action === 'stop') {
      if (!db.prepare("UPDATE billing_agreements SET state='stopped' WHERE id=? AND workspace_id=? AND state='active'").run(input.id,workspaceId).changes) reject('未找到有效续费协议',409)
    } else {
      if (input.action !== 'create' || !validId(provider) || !['USD','CNY'].includes(currency) || !Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > 100000000 ||
          !Number.isInteger(days) || days < 1 || days > 366 || !db.prepare("SELECT 1 FROM workspaces WHERE id=? AND status='active'").get(workspaceId)) reject('请核对空间、支付渠道、金额、币种及周期')
      if (agreementFor(db,workspaceId)?.state === 'active') reject('当前空间已有续费协议',409)
      db.prepare(`INSERT INTO billing_agreements(id,workspace_id,provider,amount_cents,currency,days,state,actor,created_at)
        VALUES(?,?,?,?,?,?,'active',?,?)`).run(randomUUID(),workspaceId,provider,amountCents,currency,days,actor,now)
    }
    return agreementFor(db,workspaceId)
  })
}

// Called only after the gateway's HMAC was verified. Never accept a period or plan from the callback.
export function settleCycle(db, payload, now = Date.now()) {
  const { agreementId, provider, workspaceId, cycle, externalEventId, invoiceId, amountCents, currency } = payload
  if (payload.type !== 'subscription.paid' || ![agreementId,provider,externalEventId,invoiceId].every(validId) ||
      !Number.isSafeInteger(cycle) || cycle < 1 || payload.creditsMicros != null || payload.planTier != null) reject('支付回执格式不正确')
  return transaction(db, () => {
    const row = db.prepare('SELECT * FROM billing_agreements WHERE id=?').get(agreementId)
    if (!row || row.workspace_id !== workspaceId || row.provider !== provider || row.amount_cents !== amountCents || row.currency !== currency) reject('支付金额、渠道、币种或空间不匹配',409)
    const prior = db.prepare(`SELECT * FROM billing_receipts WHERE (agreement_id=? AND cycle=?) OR (provider=? AND (invoice=? OR event=?))`).all(agreementId,cycle,provider,invoiceId,externalEventId)
    if (prior.length) {
      if (prior.length === 1 && prior[0].agreement_id === agreementId && prior[0].cycle === cycle && prior[0].invoice === invoiceId && prior[0].event === externalEventId) return {duplicate:true,...subscription(db,workspaceId,now)}
      reject('周期、发票或支付流水冲突，请对账',409)
    }
    if (row.state !== 'active' || cycle !== agreementFor(db,workspaceId).cycles + 1) reject('协议已停用或周期不连续',409)
    db.prepare('INSERT INTO billing_receipts VALUES(?,?,?,?,?,?)').run(agreementId,cycle,provider,invoiceId,externalEventId,now)
    const result = renew(db,{workspaceId,orderId:`paid:${agreementId}:${cycle}`,days:row.days},'payment_webhook',now)
    if (result.duplicate) reject('订单已被占用，请对账',409)
    return result
  })
}
