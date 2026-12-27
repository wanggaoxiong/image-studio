import crypto from 'node:crypto'
import { assertSafeEndpointUrl } from './ssrf-guard.mjs'

export function normalizeContactTarget(rawInput = '') {
  const trimmed = String(rawInput || '').trim()
  if (!trimmed) {
    throw Object.assign(new Error('请输入邮箱地址或手机号码。'), { status: 400 })
  }

  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) {
      throw Object.assign(new Error('邮箱格式不正确。'), { status: 400 })
    }
    const [local, domain] = email.split('@')
    const masked = `${local.slice(0, Math.min(2, local.length))}***@${domain}`
    return { channel: 'email_otp', target: email, maskedTarget: masked, emailDomain: domain }
  }

  // Normalize phone: support mainland 11-digit mobile or E.164 (+country...)
  const compact = trimmed.replace(/[\s()-]/g, '')
  let normalizedPhone = compact
  if (/^1[3-9]\d{9}$/.test(compact)) {
    normalizedPhone = `+86${compact}`
  } else if (!/^\+[1-9]\d{6,14}$/.test(compact)) {
    throw Object.assign(new Error('请输入有效的邮箱或手机号（如 13800138000 或 +86...）。'), { status: 400 })
  }
  const masked = `${normalizedPhone.slice(0, 4)}****${normalizedPhone.slice(-4)}`
  return { channel: 'sms_otp', target: normalizedPhone, maskedTarget: masked, emailDomain: '' }
}

export function generateSixDigitOtp() {
  const num = crypto.randomInt(0, 1_000_000)
  return String(num).padStart(6, '0')
}

export function hashOtpCode(code, challengeSalt = '') {
  return crypto
    .createHash('sha256')
    .update(`otp:v1:${String(challengeSalt)}:${String(code || '').trim()}`)
    .digest('hex')
}

function percentEncodePop(str) {
  return encodeURIComponent(String(str))
    .replace(/\+/g, '%20')
    .replace(/\*/g, '%2A')
    .replace(/%7E/g, '~')
}

function buildAliyunSmsSignedBody({ accessKeyId, accessKeySecret, phone, signName, templateCode, code }) {
  const params = {
    AccessKeyId: accessKeyId,
    Action: 'SendSms',
    Format: 'JSON',
    PhoneNumbers: phone.replace(/^\+86/, ''),
    RegionId: 'cn-hangzhou',
    SignName: signName,
    SignatureMethod: 'HMAC-SHA1',
    SignatureNonce: crypto.randomUUID(),
    SignatureVersion: '1.0',
    TemplateCode: templateCode,
    TemplateParam: JSON.stringify({ code }),
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    Version: '2017-05-25',
  }
  const canonicalized = Object.keys(params)
    .sort()
    .map((k) => `${percentEncodePop(k)}=${percentEncodePop(params[k])}`)
    .join('&')
  const stringToSign = `POST&%2F&${percentEncodePop(canonicalized)}`
  const signature = crypto
    .createHmac('sha1', `${accessKeySecret}&`)
    .update(stringToSign, 'utf8')
    .digest('base64')
  return `${canonicalized}&Signature=${percentEncodePop(signature)}`
}

function buildTencentTc3Headers({ secretId, secretKey, host, region = 'ap-guangzhou', payloadJson, nowSec = Math.floor(Date.now() / 1000) }) {
  const date = new Date(nowSec * 1000).toISOString().slice(0, 10)
  const service = 'sms'
  const hashedPayload = crypto.createHash('sha256').update(payloadJson, 'utf8').digest('hex')
  const canonicalHeaders = `content-type:application/json; charset=utf-8\nhost:${host.toLowerCase()}\nx-tc-action:sendsms\n`
  const signedHeaders = 'content-type;host;x-tc-action'
  const canonicalRequest = `POST\n/\n\n${canonicalHeaders}\n${signedHeaders}\n${hashedPayload}`
  const credentialScope = `${date}/${service}/tc3_request`
  const hashedCanonical = crypto.createHash('sha256').update(canonicalRequest, 'utf8').digest('hex')
  const stringToSign = `TC3-HMAC-SHA256\n${nowSec}\n${credentialScope}\n${hashedCanonical}`

  const kDate = crypto.createHmac('sha256', `TC3${secretKey}`).update(date, 'utf8').digest()
  const kService = crypto.createHmac('sha256', kDate).update(service, 'utf8').digest()
  const kSigning = crypto.createHmac('sha256', kService).update('tc3_request', 'utf8').digest()
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex')

  return {
    'Content-Type': 'application/json; charset=utf-8',
    Host: host,
    'X-TC-Action': 'SendSms',
    'X-TC-Version': '2021-01-11',
    'X-TC-Timestamp': String(nowSec),
    'X-TC-Region': region,
    Authorization: `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  }
}

/**
 * Pluggable Multi-Provider OTP Delivery Adapter (Email & SMS):
 * - Email: Resend API, SendGrid API, Generic HTTPS Webhook
 * - SMS: Aliyun Dysmsapi (HMAC-SHA1), Tencent Cloud SMS (TC3-HMAC-SHA256), Twilio REST, Generic HTTPS Webhook
 * - Enforces anti-fake-200 business receipt verification & SSRF protection.
 */
export function createOtpDeliveryAdapter({
  webhookUrl = process.env.OTP_WEBHOOK_URL || '',
  webhookBearer = process.env.OTP_WEBHOOK_BEARER || '',
  getRuntimeConfig = null,
  allowLoopbackForTests = process.env.ALLOW_HTTP_LOOPBACK === '1',
  onDeliver = null,
  fetchFn = globalThis.fetch,
} = {}) {
  function validateEndpoint(urlStr) {
    assertSafeEndpointUrl(urlStr, { allowHttpLoopback: allowLoopbackForTests })
  }

  async function sendEmailViaProvider(emailCfg, { target, code, brandName, purpose }) {
    const provider = String(emailCfg?.provider || 'webhook').toLowerCase()
    const subject = `${brandName} 登录验证码：${code}`
    const textBody = `【${brandName}】您的验证码为 ${code}，5 分钟内有效。如非本人操作请忽略。`
    const htmlBody = `<div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:24px;color:#18181b"><h2 style="margin:0 0 12px">${brandName} 验证码</h2><p style="margin:0 0 16px;font-size:14px;color:#52525b">请在 5 分钟内输入以下 6 位数字完成验证：</p><div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:12px 18px;background:#f4f4f5;border-radius:10px;display:inline-block">${code}</div></div>`

    if (provider === 'resend') {
      const endpoint = String(emailCfg.endpoint || 'https://api.resend.com/emails').trim()
      validateEndpoint(endpoint)
      if (!emailCfg.apiKey || !emailCfg.fromEmail) {
        throw Object.assign(new Error('邮件通道缺少 Resend API Key 或发件人邮箱。'), { status: 400 })
      }
      const fromField = emailCfg.fromName ? `${emailCfg.fromName} <${emailCfg.fromEmail}>` : emailCfg.fromEmail
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${emailCfg.apiKey}` },
        body: JSON.stringify({ from: fromField, to: [target], subject, html: htmlBody, text: textBody }),
        signal: AbortSignal.timeout(6000),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok || !payload?.id) {
        throw Object.assign(new Error(payload?.message || payload?.error?.message || `Resend 投递失败 (HTTP ${res.status})`), { status: 502 })
      }
      return { deliveredVia: 'resend', messageId: String(payload.id) }
    }

    if (provider === 'sendgrid') {
      const endpoint = String(emailCfg.endpoint || 'https://api.sendgrid.com/v3/mail/send').trim()
      validateEndpoint(endpoint)
      if (!emailCfg.apiKey || !emailCfg.fromEmail) {
        throw Object.assign(new Error('邮件通道缺少 SendGrid API Key 或发件人邮箱。'), { status: 400 })
      }
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${emailCfg.apiKey}` },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: target }] }],
          from: { email: emailCfg.fromEmail, ...(emailCfg.fromName ? { name: emailCfg.fromName } : {}) },
          subject,
          content: [{ type: 'text/plain', value: textBody }, { type: 'text/html', value: htmlBody }],
        }),
        signal: AbortSignal.timeout(6000),
      })
      const errJson = res.status === 202 ? null : await res.json().catch(() => ({}))
      if (!res.ok || errJson?.errors) {
        throw Object.assign(new Error(errJson?.errors?.[0]?.message || `SendGrid 投递失败 (HTTP ${res.status})`), { status: 502 })
      }
      return { deliveredVia: 'sendgrid', messageId: res.headers?.get?.('x-message-id') || 'sg_202' }
    }

    // Generic HTTPS Webhook (also supports env OTP_WEBHOOK_URL fallback)
    const targetUrl = String(emailCfg?.endpoint || webhookUrl || '').trim()
    const secret = String(emailCfg?.apiKey || webhookBearer || '').trim()
    if (!targetUrl) {
      throw Object.assign(new Error('尚未配置正式邮件验证码网关，请在超管后台「验证码通道」中完成配置。'), { status: 503 })
    }
    validateEndpoint(targetUrl)
    const headers = { 'Content-Type': 'application/json' }
    if (secret) headers.Authorization = `Bearer ${secret}`
    const res = await fetchFn(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ channel: 'email_otp', to: target, code, purpose, brandName, subject, ttlMinutes: 5 }),
      signal: AbortSignal.timeout(5500),
    })
    const payload = await res.json().catch(() => ({}))
    if (!res.ok || payload?.ok === false || payload?.error || (payload?.code && Number(payload.code) !== 0 && Number(payload.code) !== 200)) {
      throw Object.assign(new Error(payload?.message || payload?.error || `邮件网关投递失败 (HTTP ${res.status})`), { status: 502 })
    }
    return { deliveredVia: 'email_webhook', messageId: String(payload?.id || payload?.messageId || 'ok') }
  }

  async function sendSmsViaProvider(smsCfg, { target, code, brandName, purpose }) {
    const provider = String(smsCfg?.provider || 'webhook').toLowerCase()

    if (provider === 'aliyun') {
      const endpoint = String(smsCfg.endpoint || 'https://dysmsapi.aliyuncs.com/').trim()
      validateEndpoint(endpoint)
      if (!smsCfg.accessKeyId || !smsCfg.accessKeySecret || !smsCfg.signName || !smsCfg.templateCode) {
        throw Object.assign(new Error('阿里云短信缺少 AccessKey、签名 (SignName) 或模板码 (TemplateCode)。'), { status: 400 })
      }
      const formBody = buildAliyunSmsSignedBody({
        accessKeyId: smsCfg.accessKeyId,
        accessKeySecret: smsCfg.accessKeySecret,
        phone: target,
        signName: smsCfg.signName,
        templateCode: smsCfg.templateCode,
        code,
      })
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: formBody,
        signal: AbortSignal.timeout(6000),
      })
      const payload = await res.json().catch(() => ({}))
      // Anti-Fake-200: Aliyun returns HTTP 200 with Code != 'OK' on business failure!
      if (!res.ok || payload?.Code !== 'OK') {
        throw Object.assign(new Error(payload?.Message || payload?.Code || `阿里云短信发送失败 (HTTP ${res.status})`), { status: 502 })
      }
      return { deliveredVia: 'aliyun_sms', messageId: String(payload.BizId || payload.RequestId || 'ok') }
    }

    if (provider === 'tencent') {
      const endpoint = String(smsCfg.endpoint || 'https://sms.tencentcloudapi.com/').trim()
      validateEndpoint(endpoint)
      if (!smsCfg.accessKeyId || !smsCfg.accessKeySecret || !smsCfg.sdkAppId || !smsCfg.signName || !smsCfg.templateCode) {
        throw Object.assign(new Error('腾讯云短信缺少 SecretId/Key、SdkAppId、签名或模板 ID。'), { status: 400 })
      }
      const parsedHost = new URL(endpoint).host
      const payloadJson = JSON.stringify({
        SmsSdkAppId: String(smsCfg.sdkAppId),
        SignName: String(smsCfg.signName),
        TemplateId: String(smsCfg.templateCode),
        PhoneNumberSet: [target.startsWith('+') ? target : `+86${target}`],
        TemplateParamSet: [String(code)],
      })
      const tcHeaders = buildTencentTc3Headers({
        secretId: smsCfg.accessKeyId,
        secretKey: smsCfg.accessKeySecret,
        host: parsedHost,
        region: smsCfg.region || 'ap-guangzhou',
        payloadJson,
      })
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: tcHeaders,
        body: payloadJson,
        signal: AbortSignal.timeout(6000),
      })
      const payload = await res.json().catch(() => ({}))
      const resp = payload?.Response || {}
      const firstStatus = resp?.SendStatusSet?.[0]
      if (!res.ok || resp.Error || (firstStatus && firstStatus.Code !== 'Ok')) {
        throw Object.assign(
          new Error(resp.Error?.Message || firstStatus?.Message || `腾讯云短信发送失败 (HTTP ${res.status})`),
          { status: 502 },
        )
      }
      return { deliveredVia: 'tencent_sms', messageId: String(firstStatus?.SerialNo || resp.RequestId || 'ok') }
    }

    if (provider === 'twilio') {
      if (!smsCfg.accessKeyId || !smsCfg.accessKeySecret || !smsCfg.fromNumber) {
        throw Object.assign(new Error('Twilio 短信缺少 Account SID、Auth Token 或发信号码。'), { status: 400 })
      }
      const endpoint = String(
        smsCfg.endpoint || `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(smsCfg.accessKeyId)}/Messages.json`,
      ).trim()
      validateEndpoint(endpoint)
      const basic = Buffer.from(`${smsCfg.accessKeyId}:${smsCfg.accessKeySecret}`).toString('base64')
      const form = new URLSearchParams({
        To: target,
        From: smsCfg.fromNumber,
        Body: `[${brandName}] Your verification code is ${code} (valid for 5 min).`,
      })
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${basic}`,
        },
        body: form.toString(),
        signal: AbortSignal.timeout(6000),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok || !payload?.sid || payload?.error_code) {
        throw Object.assign(new Error(payload?.message || `Twilio 投递失败 (HTTP ${res.status})`), { status: 502 })
      }
      return { deliveredVia: 'twilio_sms', messageId: String(payload.sid) }
    }

    const targetUrl = String(smsCfg?.endpoint || webhookUrl || '').trim()
    const secret = String(smsCfg?.accessKeySecret || webhookBearer || '').trim()
    if (!targetUrl) {
      throw Object.assign(new Error('尚未配置正式短信验证码网关，请在超管后台「验证码通道」中完成配置。'), { status: 503 })
    }
    validateEndpoint(targetUrl)
    const headers = { 'Content-Type': 'application/json' }
    if (secret) headers.Authorization = `Bearer ${secret}`
    const res = await fetchFn(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ channel: 'sms_otp', to: target, code, purpose, brandName, ttlMinutes: 5 }),
      signal: AbortSignal.timeout(5500),
    })
    const payload = await res.json().catch(() => ({}))
    if (!res.ok || payload?.ok === false || payload?.error || (payload?.code && Number(payload.code) !== 0 && Number(payload.code) !== 200)) {
      throw Object.assign(new Error(payload?.message || payload?.error || `短信网关投递失败 (HTTP ${res.status})`), { status: 502 })
    }
    return { deliveredVia: 'sms_webhook', messageId: String(payload?.id || payload?.messageId || 'ok') }
  }

  async function deliverOtp({
    channel,
    target,
    maskedTarget,
    code,
    purpose = 'login',
    brandName = 'Image Studio',
    forceRealSend = false,
  }) {
    if (typeof onDeliver === 'function') {
      await onDeliver({ channel, target, maskedTarget, code, purpose, brandName })
      return { deliveredVia: 'custom_hook', messageId: 'hook' }
    }

    const rt = typeof getRuntimeConfig === 'function' ? getRuntimeConfig() : null

    if (rt && !forceRealSend) {
      if (channel === 'email_otp' && rt.emailEnabled === false) {
        throw Object.assign(new Error('当前未开启邮箱验证码通道，请使用手机号或口令登录。'), { status: 400 })
      }
      if (channel === 'sms_otp' && rt.smsEnabled === false) {
        throw Object.assign(new Error('当前仅开放邮箱验证码登录，请输入邮箱地址获取验证码。'), { status: 400 })
      }
      if (rt.sandboxMode && !webhookUrl) {
        if (process.env.NODE_ENV !== 'production') {
          console.info(`[auth-otp-sandbox] ${channel} -> ${maskedTarget} (${purpose}) 验证码已就绪`)
        }
        return { deliveredVia: 'local_sandbox', sandbox: true }
      }
    }

    if (rt && (!rt.sandboxMode || forceRealSend)) {
      return channel === 'email_otp'
        ? sendEmailViaProvider(rt.email || {}, { target, code, brandName, purpose })
        : sendSmsViaProvider(rt.sms || {}, { target, code, brandName, purpose })
    }

    if (webhookUrl) {
      return channel === 'email_otp'
        ? sendEmailViaProvider({ provider: 'webhook', endpoint: webhookUrl, apiKey: webhookBearer }, { target, code, brandName, purpose })
        : sendSmsViaProvider({ provider: 'webhook', endpoint: webhookUrl, accessKeySecret: webhookBearer }, { target, code, brandName, purpose })
    }

    if (process.env.NODE_ENV !== 'production') {
      console.info(`[auth-otp-sandbox] ${channel} -> ${maskedTarget} (${purpose}) 验证码已就绪`)
    }
    return { deliveredVia: 'local_sandbox', sandbox: true }
  }

  return { deliverOtp }
}
