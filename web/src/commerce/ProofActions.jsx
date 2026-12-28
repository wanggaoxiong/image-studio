import React, { useState } from 'react'
import { copyImageBlobSafely, saveBlob } from '../imageDelivery.js'
import { shots } from '../../shared/commerce.mjs'
import { reviewProof } from './imaging.js'

export default function ProofActions({ result, kind, disabled, guard, tell }) {
  const [format, setFormat] = useState('jpeg')
  const [feedback, setFeedback] = useState(null)
  function run(action) {
    guard(async () => {
      setFeedback(null)
      const message = await action()
      setFeedback({ src: result.src, kind, message })
      tell(message)
    })
  }
  async function copy() {
    const { ok } = await copyImageBlobSafely(reviewProof(result, kind, 'png'))
    return ok ? '已复制带标记样张，可直接粘贴到微信。' : '无法写入剪贴板，请导出样张后发送。'
  }
  async function send(download) {
    const fallback = '当前环境不支持分享图片。请复制样张粘贴到微信，或导出后发送。'
    if (!download && !navigator.share) return fallback
    const blob = await reviewProof(result, kind, format)
    const name = `Proof-${kind}-${Date.now()}.${format === 'png' ? 'png' : 'jpg'}`
    if (download) {
      saveBlob(blob, name)
      return '已导出 1024 px 带标记样张，不改变定稿状态'
    }
    const files = [new File([blob], name, { type: blob.type })]
    try {
      if (navigator.canShare && !navigator.canShare({ files })) return fallback
      await navigator.share({ files, title: `${shots[kind].name} · 审核样张` })
      return '样张已交给系统分享。'
    } catch (error) {
      return error.name === 'AbortError' ? '已取消分享。' : '未能打开系统分享，请复制样张或导出后发送。'
    }
  }
  return (
    <>
      <button disabled={disabled} onClick={() => run(copy)}>
        复制样张
      </button>
      <button disabled={disabled} onClick={() => run(() => send(false))}>
        系统分享
      </button>
      <select
        aria-label="样张分享与导出格式"
        disabled={disabled}
        value={format}
        onChange={(e) => setFormat(e.target.value)}
      >
        <option value="jpeg">JPG · 小文件</option>
        <option value="png">PNG · 无损</option>
      </select>
      <button disabled={disabled} onClick={() => run(() => send(true))}>
        导出审核样张
      </button>
      <small role="status" className="cm-proof-note">
        {feedback?.src === result.src && feedback.kind === kind
          ? feedback.message
          : '1024 px · 带「非定稿」标记。发微信可直接复制粘贴，不创建公开链接。'}
      </small>
    </>
  )
}
