import React, { useEffect, useState } from 'react'
import { apiFetch } from '../../api.js'
import { resolveEffectiveBrandAssets } from '../../../shared/brand-logo.mjs'

export default function WebAuthGate({
  initialized = true,
  operations = false,
  studioMode = 'web',
  otpChannels = null,
  forcePasswordChange = false,
  firstLoginToken = '',
  inviteToken = '',
  brandLogo,
  onAuthenticated,
  onLogout,
}) {
  const isSaas = studioMode === 'saas'
  const emailOtpEnabled = otpChannels?.emailEnabled !== false
  const smsOtpEnabled = otpChannels?.smsEnabled !== false
  const otpEnabled = emailOtpEnabled || smsOtpEnabled
  const otpLabelText = emailOtpEnabled && smsOtpEnabled ? '邮箱或手机号' : (emailOtpEnabled ? '邮箱地址' : '手机号码')
  const otpPlaceholderText = emailOtpEnabled && smsOtpEnabled
    ? 'name@example.com 或手机号'
    : (emailOtpEnabled ? 'name@example.com' : '13800138000')
  const resolvedBrand = resolveEffectiveBrandAssets(brandLogo, 'light')
  const brandTitle = resolvedBrand.brandName
  const logoSrc = resolvedBrand.logoUrl

  // Auth tabs: when uninitialized, default to 'password' so Founder explicitly sets Owner credentials (or switches to OTP in SaaS mode)
  const [authTab, setAuthTab] = useState(() => (initialized && !operations && isSaas && otpEnabled ? 'otp' : 'password'))
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')

  // OTP state
  const [contact, setContact] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [otpSentInfo, setOtpSentInfo] = useState(null)
  const [cooldownSec, setCooldownSec] = useState(0)

  // Forced password rotation state
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  // Enterprise SSO state
  const [ssoIdentifier, setSsoIdentifier] = useState('')

  // Invite & First-Login onboarding preview state
  const [inviteInfo, setInviteInfo] = useState(null)
  const [firstLoginInfo, setFirstLoginInfo] = useState(null)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!initialized) setAuthTab('password')
  }, [initialized])

  useEffect(() => {
    if (cooldownSec <= 0) return undefined
    const t = setInterval(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(t)
  }, [cooldownSec])

  useEffect(() => {
    if (!inviteToken) return
    apiFetch(`/api/auth/invite/${encodeURIComponent(inviteToken)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.invite) setInviteInfo(d.invite) })
      .catch(() => {})
  }, [inviteToken])

  useEffect(() => {
    if (!firstLoginToken) return
    apiFetch(`/api/auth/first-login/${encodeURIComponent(firstLoginToken)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}))
        if (r.ok && d.onboarding) setFirstLoginInfo(d.onboarding)
        else setError(d.error || '首次登录激活链接已失效或已使用')
      })
      .catch(() => setError('无法核验首次登录激活链接'))
  }, [firstLoginToken])

  async function handlePasswordSubmit(event) {
    event.preventDefault()
    if (!username.trim() || password.length < 8 || busy) return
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
          inviteToken: inviteToken || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '认证失败')
      onAuthenticated?.(data)
    } catch (err) {
      setError(err.message || '登录未成功')
    } finally {
      setBusy(false)
    }
  }

  async function handleRequestOtp() {
    if (!contact.trim() || cooldownSec > 0 || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await apiFetch('/api/auth/otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact: contact.trim(), purpose: 'login' }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '发送验证码失败')
      setOtpSentInfo(data)
      setCooldownSec(60)
    } catch (err) {
      setError(err.message || '发送验证码未成功')
    } finally {
      setBusy(false)
    }
  }

  async function handleVerifyOtp(event) {
    event.preventDefault()
    if (!contact.trim() || otpCode.trim().length !== 6 || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await apiFetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact: contact.trim(),
          code: otpCode.trim(),
          displayName: displayName.trim(),
          inviteToken: inviteToken || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '验证码核验未通过')
      onAuthenticated?.(data)
    } catch (err) {
      setError(err.message || '验证码登录失败')
    } finally {
      setBusy(false)
    }
  }

  async function handleForcePasswordRotation(event) {
    event.preventDefault()
    if (newPassword.length < 8) return
    if (newPassword !== confirmPassword) {
      setError('两次输入的新口令不一致，请重新核对。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await apiFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '设置新口令失败')
      onAuthenticated?.(data)
    } catch (err) {
      setError(err.message || '更新口令失败')
    } finally {
      setBusy(false)
    }
  }

  async function handleSsoSubmit(event) {
    event.preventDefault()
    if (!ssoIdentifier.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await apiFetch('/api/auth/sso/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: ssoIdentifier.trim() }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '未找到企业 SSO 配置')
      if (data.authorizationUrl) {
        window.location.assign(data.authorizationUrl)
      }
    } catch (err) {
      setError(err.message || '启动企业单点登录失败')
      setBusy(false)
    }
  }

  async function handleCompleteFirstLoginLink(event) {
    event.preventDefault()
    if (newPassword.length < 8) return
    if (newPassword !== confirmPassword) {
      setError('两次输入的口令不一致，请重新核对。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await apiFetch('/api/auth/first-login/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: firstLoginToken, newPassword }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '激活失败')
      onAuthenticated?.(data)
    } catch (err) {
      setError(err.message || '激活账号失败')
    } finally {
      setBusy(false)
    }
  }

  if (firstLoginToken) {
    return (
      <div className="web-auth-gate">
        <section className="workflow-dialog web-auth-card" aria-label="激活账号">
          <header className="web-auth-header centered">
            <img src={logoSrc} alt="" className="web-auth-logo" aria-hidden="true" />
            <h2>{firstLoginInfo ? `欢迎，${firstLoginInfo.displayName || firstLoginInfo.username}` : '激活账号'}</h2>
            <p>设置个人登录口令（8 位以上）</p>
          </header>
          <form onSubmit={handleCompleteFirstLoginLink}>
            <label>
              <span>新口令{newPassword.length > 0 && newPassword.length < 8 ? ` · 差 ${8 - newPassword.length} 位` : ''}</span>
              <input
                type="text"
                autoFocus
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                className="masked-secret-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="至少 8 位字符"
                disabled={!firstLoginInfo}
              />
            </label>
            <label>
              确认口令
              <input
                type="text"
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                className="masked-secret-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="再次输入口令"
                disabled={!firstLoginInfo}
              />
            </label>
            {error && <p className="project-save-error" role="alert">{error}</p>}
            <button type="submit" className="primary-btn auth-submit-btn" disabled={busy || !firstLoginInfo || newPassword.length < 8 || !confirmPassword}>
              {busy ? '激活中…' : '完成激活'}
            </button>
          </form>
        </section>
      </div>
    )
  }

  if (forcePasswordChange) {
    return (
      <div className="web-auth-gate">
        <section className="workflow-dialog web-auth-card" aria-label="更新登录口令">
          <header className="web-auth-header centered">
            <img src={logoSrc} alt="" className="web-auth-logo" aria-hidden="true" />
            <h2>更新个人口令</h2>
            <p>首次登录请重设口令（8 位以上）</p>
          </header>
          <form onSubmit={handleForcePasswordRotation}>
            <label>
              新口令
              <input
                type="text"
                autoFocus
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                className="masked-secret-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="至少 8 位字符"
              />
            </label>
            <label>
              确认口令
              <input
                type="text"
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                className="masked-secret-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="再次输入口令"
              />
            </label>
            {error && <p className="project-save-error" role="alert">{error}</p>}
            <div className="workflow-toolbar" style={{ justifyContent: 'space-between' }}>
              {onLogout && <button type="button" onClick={onLogout}>退出</button>}
              <button type="submit" className="primary-btn" disabled={busy || newPassword.length < 8 || !confirmPassword}>
                {busy ? '保存中…' : '保存并进入'}
              </button>
            </div>
          </form>
        </section>
      </div>
    )
  }

  return (
    <div className="web-auth-gate">
      <section className="workflow-dialog web-auth-card" aria-label={initialized ? `登录 ${brandTitle}` : '创建管理员'}>
        <header className="web-auth-header centered">
          <img src={logoSrc} alt="" className="web-auth-logo" aria-hidden="true" />
          <h2>{initialized ? brandTitle : '创建超级管理员'}</h2>
          {!initialized && <p>首次启动初始化</p>}
          {initialized && operations && <p>运营后台 · 请使用初始化时的管理员账号。新注册的个人账号没有运营权限。</p>}
        </header>

        {inviteInfo && (
          <div className="td-alert ok" style={{ marginBottom: 0, textAlign: 'center' }}>
            加入空间 <strong>{inviteInfo.workspaceName}</strong>（{inviteInfo.role}）
          </div>
        )}

        {initialized ? (
          <div className="mode-switch-bar auth-mode-tabs" role="tablist" aria-label="登录方式">
            {otpEnabled && (
              <button type="button" role="tab" aria-selected={authTab === 'otp'} className={`mode-pill ${authTab === 'otp' ? 'active' : ''}`} onClick={() => { setAuthTab('otp'); setError('') }}>
                验证码
              </button>
            )}
            <button type="button" role="tab" aria-selected={authTab === 'password'} className={`mode-pill ${authTab === 'password' ? 'active' : ''}`} onClick={() => { setAuthTab('password'); setError('') }}>
              口令
            </button>
            <button type="button" role="tab" aria-selected={authTab === 'sso'} className={`mode-pill ${authTab === 'sso' ? 'active' : ''}`} onClick={() => { setAuthTab('sso'); setError('') }}>
              企业 SSO
            </button>
          </div>
        ) : (isSaas && otpEnabled) ? (
          <div className="mode-switch-bar auth-mode-tabs" role="tablist" aria-label="初始化方式">
            <button type="button" role="tab" aria-selected={authTab === 'password'} className={`mode-pill ${authTab === 'password' ? 'active' : ''}`} onClick={() => { setAuthTab('password'); setError('') }}>
              账号口令
            </button>
            <button type="button" role="tab" aria-selected={authTab === 'otp'} className={`mode-pill ${authTab === 'otp' ? 'active' : ''}`} onClick={() => { setAuthTab('otp'); setError('') }}>
              验证码免密
            </button>
          </div>
        ) : null}

        {authTab === 'password' && (
          <form onSubmit={handlePasswordSubmit}>
            <label>
              {initialized ? '账号' : '管理员账号'}
              <input
                autoFocus
                autoComplete="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={initialized ? '用户名 / 邮箱 / 手机号' : '如 admin'}
              />
            </label>
            <label>
              <span>口令{password.length > 0 && password.length < 8 ? ` · 差 ${8 - password.length} 位` : ''}</span>
              <input
                type="text"
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                className="masked-secret-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 8 位字符"
              />
            </label>
            {error && <p className="project-save-error" role="alert">{error}</p>}
            <button type="submit" className="primary-btn auth-submit-btn" disabled={busy || !username.trim() || password.length < 8}>
              {busy ? '处理中…' : (initialized ? '登录' : '完成创建')}
            </button>
          </form>
        )}

        {(initialized || isSaas) && otpEnabled && authTab === 'otp' && (
          <form onSubmit={handleVerifyOtp}>
            {otpChannels?.sandboxMode && <small role="status">测试环境 · 验证码可在本页填入，不能用于验证真实邮箱或手机归属。</small>}
            <label>
              {otpLabelText}
              <div className="otp-input-row">
                <input
                  autoFocus
                  autoComplete="off"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder={otpPlaceholderText}
                />
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={busy || !contact.trim() || cooldownSec > 0}
                  onClick={handleRequestOtp}
                >
                  {cooldownSec > 0 ? `${cooldownSec}s` : '获取验证码'}
                </button>
              </div>
            </label>

            {otpSentInfo?.devSandboxCode && (
              <div className="td-subtle-note" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '6px 10px' }}>
                <span>本地测试验证码已就绪</span>
                <button type="button" className="secondary-btn slim" onClick={() => setOtpCode(otpSentInfo.devSandboxCode)}>
                  一键填入
                </button>
              </div>
            )}

            <label>
              验证码
              <input
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6 位数字"
              />
            </label>

            {error && <p className="project-save-error" role="alert">{error}</p>}
            <button type="submit" className="primary-btn auth-submit-btn" disabled={busy || !contact.trim() || otpCode.length !== 6}>
              {busy ? '验证中…' : (!initialized ? '完成创建' : '进入工作台')}
            </button>
          </form>
        )}

        {initialized && authTab === 'sso' && (
          <form onSubmit={handleSsoSubmit}>
            <label>
              企业邮箱或空间标识
              <input
                autoFocus
                autoComplete="off"
                value={ssoIdentifier}
                onChange={(e) => setSsoIdentifier(e.target.value)}
                placeholder="name@company.com 或空间标识"
              />
            </label>
            {error && <p className="project-save-error" role="alert">{error}</p>}
            <button type="submit" className="primary-btn auth-submit-btn" disabled={busy || !ssoIdentifier.trim()}>
              {busy ? '跳转中…' : '继续单点登录'}
            </button>
          </form>
        )}
      </section>
    </div>
  )
}

