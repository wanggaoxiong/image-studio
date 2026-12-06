import React, { useState } from 'react'
import { apiFetch } from '../../api.js'
import { getDefaultBrandLogoUrl } from '../../../shared/brand-logo.mjs'

export default function WebAuthGate({ initialized, brandLogo, onAuthenticated }) {
  const brandTitle = brandLogo?.brandName || 'Image Studio'
  const logoSrc = brandLogo?.svgDataUrl || getDefaultBrandLogoUrl(brandLogo?.accentColor)
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(event) {
    event.preventDefault()
    if (!username.trim() || !password || busy) return
    setBusy(true)
    setError('')
    try {
      const endpoint = initialized ? '/api/auth/login' : '/api/auth/bootstrap-owner'
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          displayName: displayName.trim(),
          password,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '认证失败')
      onAuthenticated?.(data.user)
    } catch (err) {
      setError(err.message || '登录未成功')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="web-auth-gate">
      <section className="workflow-dialog web-auth-card" aria-label={initialized ? `登录 ${brandTitle}` : '初始化 Owner 管理员'}>
        <header className="web-auth-header">
          <img src={logoSrc} alt="" className="web-auth-logo" aria-hidden="true" />
          <div>
            <h2>{initialized ? `登录 ${brandTitle}` : `初始化 ${brandTitle} 管理员`}</h2>
            <p>
              {initialized
                ? '使用管理员分配的账号登录；成员项目、模板与配额独立隔离。'
                : '首次启动 Web 团队模式，请创建唯一 Owner 账号以管理密钥池、成员配额与版本升级。'}
            </p>
          </div>
        </header>

        <form onSubmit={handleSubmit}>
          <label>
            用户名
            <input
              autoFocus
              autoComplete="off"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="例如：owner 或 designer01"
            />
          </label>
          {!initialized && (
            <label>
              显示名称（可选）
              <input
                autoComplete="off"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="例如：主理人"
              />
            </label>
          )}
          <label>
            登录口令（至少 8 位）
            <input
              type="text"
              autoComplete="off"
              data-1p-ignore="true"
              data-lpignore="true"
              className="masked-secret-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入登录口令"
            />
          </label>
          {error && <p className="project-save-error" role="alert">{error}</p>}
          <button type="submit" className="primary-btn" disabled={busy || !username.trim() || password.length < 8}>
            {busy ? '验证中…' : (initialized ? '进入工作台' : '创建 Owner 并进入')}
          </button>
        </form>
      </section>
    </div>
  )
}
