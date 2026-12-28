import React, { useEffect, useState } from 'react'
import { StudioDialog } from './StudioDialog.jsx'
import { serviceRequest } from './workflow/ServiceCenter.jsx'
const url = '/api/commerce/director/settings'
const blank = { auth: 'api-key', model: '', reviewModel: '', endpoint: '', key: '' }
function sample(color) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 128, 128)
  ctx.fillStyle = color
  ctx.fillRect(28, 28, 72, 72)
  return canvas.toDataURL('image/jpeg')
}
export default function VisionSettings({ onClose, onSaved }) {
  const [saved, setSaved] = useState(null),
    [draft, setDraft] = useState(blank),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [confirm, setConfirm] = useState('')
  useEffect(() => {
    let live = true
    serviceRequest(url)
      .then((config) => {
        if (live) {
          setSaved(config)
          setDraft({ ...blank, ...config })
        }
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [])
  const locked = busy || !saved || saved.managed
  const needsKey = !saved?.available || draft.endpoint.trim() !== saved.endpoint || draft.auth !== saved.auth
  const valid = !!(draft.endpoint.trim() && draft.model.trim() && (!needsKey || draft.key.trim()))
  function patch(updates) {
    setDraft({ ...draft, ...updates })
    setNotice('')
    setError('')
    setConfirm('')
  }
  async function submit(action) {
    if (locked) return
    setBusy(true)
    setNotice('')
    setError('')
    setConfirm('')
    try {
      const { endpoint, model, reviewModel, key, auth } = draft
      const input = { endpoint: endpoint.trim(), model: model.trim(), reviewModel: reviewModel.trim(), key, auth }
      if (action === 'test' || action === 'review') {
        await serviceRequest(url, {
          ...input,
          action: 'test',
          review: action === 'review',
          images: [sample('#4484ff'), sample('#509769')],
        })
        setNotice(`${action === 'review' ? '审核' : '识别'}测试通过 · 已收到多图结构化响应，尚未保存变更。`)
        return
      }
      const result = await serviceRequest(url, action === 'clear' ? { action } : { action: 'save', ...input })
      setDraft(blank)
      onSaved?.(result)
      onClose()
    } catch (e) {
      setError(e.message || '保存失败，请检查配置。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <StudioDialog
      title="多模态识别设置"
      subtitle="用于商品识别、拍摄策划与审图，不改变当前生图模型。"
      close={onClose}
      busy={busy}
      footer={
        <>
          {saved?.available && !saved.managed && (
            <button
              style={{ marginRight: 'auto' }}
              className="sd-link sd-danger"
              disabled={busy}
              onClick={() => setConfirm('clear')}
            >
              移除连接
            </button>
          )}
          <button disabled={busy} onClick={onClose}>
            取消
          </button>
          {!saved?.managed && (
            <button className="sd-primary" disabled={locked || !valid || !!confirm} onClick={() => submit('save')}>
              {busy ? '处理中…' : '保存并启用'}
            </button>
          )}
        </>
      }
    >
      {saved ? (
        <div className="sd-form">
          <div className="sd-line">
            <b>{saved.managed ? '由服务端环境变量管理' : saved.available ? '已配置独立视觉连接' : '新增视觉连接'}</b>
            <small>Chat Completions · 多图输入 + JSON</small>
          </div>
          <label>
            服务与认证
            <select disabled={locked} value={draft.auth} onChange={(e) => patch({ auth: e.target.value, key: '' })}>
              <option value="api-key">Azure · api-key</option>
              <option value="bearer">兼容接口 · Bearer</option>
            </select>
          </label>
          <label>
            视觉 Endpoint
            <input
              type="url"
              autoComplete="off"
              spellCheck="false"
              disabled={locked}
              placeholder="https://…"
              value={draft.endpoint}
              onChange={(e) => patch({ endpoint: e.target.value, key: '' })}
            />
            <small>
              填资源根地址会补全 {draft.auth === 'api-key' ? '/openai/v1' : '/v1'}
              /chat/completions；也可填完整请求地址，不带查询参数。
            </small>
          </label>
          <div className="sd-row">
            <label>
              识别与策划模型
              <input
                disabled={locked}
                placeholder={draft.auth === 'api-key' ? '填写视觉部署名' : '填写多模态模型名'}
                value={draft.model}
                onChange={(e) => patch({ model: e.target.value })}
              />
            </label>
            <label>
              审核模型（可选）
              <input
                disabled={locked}
                value={draft.reviewModel}
                placeholder="默认使用识别模型"
                onChange={(e) => patch({ reviewModel: e.target.value })}
              />
            </label>
          </div>
          <label>
            视觉 API Key
            <input
              type="text"
              className="masked-secret-input"
              data-1p-ignore="true"
              data-lpignore="true"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck="false"
              disabled={locked}
              autoComplete="off"
              value={draft.key}
              onChange={(e) => patch({ key: e.target.value })}
              placeholder={needsKey ? '输入此端点的独立密钥' : '已保存，留空沿用'}
            />
          </label>
          <small>
            {saved.managed
              ? '此连接由服务端提供，需由部署管理员修改。'
              : '两个模型共用视觉端点和密钥。密钥在服务端加密保存，不随项目导出。更换地址或认证方式需重新填写密钥。'}
          </small>
          {!saved.managed && (
            <div className="sd-line">
              <button disabled={locked || !valid} onClick={() => setConfirm('test')}>
                测试识别
              </button>
              {draft.reviewModel.trim() && (
                <button disabled={locked || !valid} onClick={() => setConfirm('review')}>
                  测试审核
                </button>
              )}
              <small>保存不调用模型</small>
            </div>
          )}
          {confirm && (
            <div className="sd-note">
              {confirm === 'clear'
                ? '移除后将停用识别、策划和预审，已有图片和审核记录保留。'
                : '向所填端点发送两张测试色块，调用一次模型，可能计费。不发送项目素材。'}
              <div className="sd-line">
                <button className="sd-link" onClick={() => setConfirm('')}>
                  返回
                </button>
                <button onClick={() => submit(confirm)}>{confirm === 'clear' ? '确认移除' : '确认测试'}</button>
              </div>
            </div>
          )}
        </div>
      ) : (
        !error && <p>正在读取视觉设置…</p>
      )}
      {error && (
        <div role="alert" className="sd-note">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="sd-note">
          {notice}
        </div>
      )}
    </StudioDialog>
  )
}
