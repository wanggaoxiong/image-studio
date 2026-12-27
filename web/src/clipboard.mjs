// Safe clipboard copy with explicit verification and synchronous fallback.
// Never reports success unless either Clipboard API resolves or execCommand('copy') returns true.
export async function copyTextSafely(text, env = {}) {
  const value = String(text ?? '')
  if (!value) return { ok: false, method: 'none', error: '没有可复制的内容。' }

  const nav = env.navigator ?? (typeof navigator !== 'undefined' ? navigator : null)
  const doc = env.document ?? (typeof document !== 'undefined' ? document : null)
  const isSecureContext = env.isSecureContext ?? (typeof window !== 'undefined' ? window.isSecureContext : true)

  if (isSecureContext !== false && nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      await nav.clipboard.writeText(value)
      return { ok: true, method: 'clipboard-api' }
    } catch {
      // Fall through to synchronous execCommand fallback.
    }
  }

  if (doc?.body && typeof doc.createElement === 'function' && typeof doc.execCommand === 'function') {
    const textarea = doc.createElement('textarea')
    textarea.value = value
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.top = '-9999px'
    textarea.style.left = '-9999px'
    textarea.style.opacity = '0'
    doc.body.appendChild(textarea)
    try {
      if (typeof textarea.focus === 'function') textarea.focus()
      if (typeof textarea.select === 'function') textarea.select()
      if (typeof textarea.setSelectionRange === 'function') textarea.setSelectionRange(0, value.length)
      const copied = doc.execCommand('copy')
      if (copied === true) {
        return { ok: true, method: 'execCommand' }
      }
      return { ok: false, method: 'execCommand', error: '浏览器未允许写入剪贴板，请手动选中命令复制。' }
    } catch {
      return { ok: false, method: 'execCommand', error: '剪贴板复制失败，请手动选中命令复制。' }
    } finally {
      textarea.remove?.()
    }
  }

  return { ok: false, method: 'unavailable', error: '当前环境不支持自动复制，请手动选中命令复制。' }
}
