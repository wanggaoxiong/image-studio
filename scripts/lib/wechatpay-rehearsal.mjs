// Offline domain model only. No HTTP routes, provider credentials, timers or network transport.
// Inputs are normalized fixture events, NOT raw WeChat Pay callbacks.
import { randomUUID } from 'node:crypto'

const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)
export function wechatPayRehearsal({ agreement, workspaceId, appId, merchantId }) {
  const { id: agreementId, currency, amountCents, cycles, provider, state } = agreement
  if (state !== 'active' || provider !== 'wechatpay-test' || currency !== 'CNY' ||
      ![agreementId,workspaceId,appId,merchantId].every(id) || !Number.isSafeInteger(amountCents) || amountCents < 1 ||
      !Number.isSafeInteger(cycles) || cycles < 0) throw Error('需要人民币分计价的有效测试协议')
  const terms = { appId, merchantId, agreementId, currency, amountCents }
  let contractId, cancelled = false, pending, cycle = cycles + 1
  const receipts = new Map()
  function match(expected, actual) {
    if (Object.entries(expected).some(([key,value]) => actual?.[key] !== value)) throw Error('商户、协议、订单或金额不匹配')
  }
  return {
    sign(consent) {
      match(terms,consent)
      if (cancelled || consent.authorized !== true || !id(consent.contractId) ||
          (contractId && consent.contractId !== contractId)) throw Error('签约未授权或协议冲突')
      contractId = consent.contractId
    },
    cancel(ref) {
      if (!contractId || ref !== contractId) throw Error('协议不匹配')
      cancelled = true
      return pending ? 'reconcile' : 'stopped'
    },
    // Model the provider-managed pre-debit notification mode. Processing is not payment.
    prepare(requestedCycle) {
      if (!contractId || cancelled || requestedCycle !== cycle) throw Error('未签约、已解约或周期不连续')
      if (pending) return { action:'query', ...pending }
      pending = { ...terms, contractId, cycle, outTradeNo:randomUUID().replaceAll('-','') }
      return { action:'simulate_precharge', ...pending }
    },
    result(event, settle) {
      const prior = receipts.get(event.outTradeNo)
      if (!prior && !pending) throw Error('订单不存在')
      match(prior || pending,event)
      if (prior) return { status:'paid', duplicate:true }
      if (cancelled) return { status:'reconcile' }
      if (event.status === 'failed') {
        pending = undefined
        return { status:'failed' }
      }
      if (['accepted','processing','unknown'].includes(event.status)) return { status:'query' }
      if (event.status !== 'paid' || !id(event.transactionId)) throw Error('需要确认到账及唯一支付流水')
      // Synchronous settlement: on failure keep the same order for reconciliation, never charge again.
      const receipt = { type:'subscription.paid', provider, workspaceId, agreementId, cycle, amountCents,
        currency, invoiceId:pending.outTradeNo, externalEventId:event.transactionId }
      const result = settle(receipt)
      if (!Number.isSafeInteger(result?.endsAt)) throw Error('未确认入账')
      receipts.set(pending.outTradeNo,{ ...pending, status:'paid', transactionId:event.transactionId })
      pending = undefined
      cycle++
      return { status:'paid', ...result }
    },
  }
}
