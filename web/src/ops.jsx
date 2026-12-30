import './lan-polyfill.js'
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { apiFetch, unlockStudioAccess } from './api.js'
import WebAuthGate from './components/workflow/WebAuthGate.jsx'
import OwnerAdminConsole from './components/workflow/OwnerAdminConsole.jsx'
import './styles.css'
import './workflow.css'
import './studio-chrome.css'

// The management application never boots the editor, opens a project or registers its PWA.
function Operations() {
  const [auth, setAuth] = useState(null)
  const [error, setError] = useState('')
  const [locked, setLocked] = useState(false)
  async function refresh() {
    setError('')
    try {
      const response = await apiFetch('/api/auth/status')
      if (!response.ok) throw Error('无法确认运营权限，请重新登录。')
      setAuth(await response.json())
    } catch (e) { setLocked(Boolean(e.requiresAccessToken)); setError(e.message) }
  }
  async function logout() {
    try {
      const response = await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' })
      if (!response.ok && response.status !== 401) throw Error('退出失败，请重试。')
      window.location.reload()
    } catch (e) { setError(e.message) }
  }
  useEffect(() => { refresh() }, [])
  if (locked) return <main className="web-auth-gate"><form className="workflow-dialog web-auth-card" onSubmit={async event => {
    event.preventDefault()
    try { await unlockStudioAccess(new FormData(event.currentTarget).get('access')); setLocked(false); await refresh() }
    catch (e) { setError(e.message) }
  }}><h2>解锁管理站点</h2><input type="text" autoComplete="off" className="masked-secret-input" data-1p-ignore="true" data-lpignore="true" name="access" aria-label="访问口令" required />
    <p role="alert">{error}</p><button className="primary-btn">继续</button></form></main>
  if (error || !auth) return <main className="web-auth-gate"><div role="status">{error || '正在确认运营权限…'}
    {error && <button className="secondary-btn" onClick={refresh}>重试</button>}</div></main>
  if (auth.studioMode !== 'saas') return <p>运营后台仅用于 SaaS 部署。</p>
  if (!auth.authenticated || auth.requiresPasswordChange) return <div className="project-workspace">
    <WebAuthGate operations studioMode="saas" initialized={auth.initialized} otpChannels={auth.otpChannels}
      forcePasswordChange={auth.requiresPasswordChange} onAuthenticated={refresh} onLogout={logout} />
  </div>
  if (!auth.product?.platform) return <main className="web-auth-gate"><div className="workflow-dialog web-auth-card">
    <h2>未获得平台运营权限</h2><p>企业空间管理员不等同于平台运营管理员。请核对账号与管理域名。</p>
    <button className="secondary-btn" onClick={logout}>退出登录</button></div></main>
  return <OwnerAdminConsole standalonePage onLogout={logout}
    onClose={auth.hostRole === 'ops' ? null : () => window.location.assign('/')} />
}
createRoot(document.getElementById('app')).render(<Operations />)
