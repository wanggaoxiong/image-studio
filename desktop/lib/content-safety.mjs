/**
 * Deterministic Zero-Latency Content Safety & Domain Protection Guard (`prod-council` Redline #5 & #8):
 * Protects public SaaS & WeChat share domain (`s.yourdomain.com`) from illegal/CSAM/terror/gambling/phishing abuse
 * that could trigger domain-wide WeChat / Cloudflare takedowns.
 */
const HIGH_RISK_PATTERNS = [
  { category: 'csam_minor', regex: /(child\s*(?:porn|nude|sex)|csam|未成年.*(?:裸|色情)|幼女.*(?:裸|色情))/i, message: '内容安全拦截：严禁生成涉及未成年人违法不良信息。' },
  { category: 'extremism_terror', regex: /(isis\s*behead|terrorist\s*bomb\s*making|恐怖袭击制造炸弹)/i, message: '内容安全拦截：严禁生成暴力恐怖或危险品制作内容。' },
  { category: 'illegal_gambling_scam', regex: /(博彩充值官网|网络赌博返水|六合彩特码包中|刷单返利兼职扫码)/i, message: '内容安全拦截：严禁生成涉赌、涉诈引流海报物料，保护分享域名合规。' },
]

export function assertSafeCreativeContent(textInputs = []) {
  const combined = (Array.isArray(textInputs) ? textInputs : [textInputs])
    .filter((x) => typeof x === 'string' && x.trim())
    .join('\n')
  if (!combined) return { safe: true }

  for (const rule of HIGH_RISK_PATTERNS) {
    if (rule.regex.test(combined)) {
      throw Object.assign(new Error(rule.message), {
        status: 422,
        code: `CONTENT_SAFETY_${rule.category.toUpperCase()}`,
      })
    }
  }
  return { safe: true }
}
