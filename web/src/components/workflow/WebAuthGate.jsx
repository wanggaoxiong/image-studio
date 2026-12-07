import React, { useEffect, useState } from 'react'
import { apiFetch } from '../../api.js'
import { getDefaultBrandLogoUrl } from '../../../shared/brand-logo.mjs'

export default function WebAuthGate({
  initialized = true,
  studioMode = 'web',
  forcePasswordChange = false,
  firstLoginToken = '',
  inviteToken = '',
  brandLogo,
  onAuthenticated,
  onLogout,
}) {
  const isSaas = studioMode === 'saas'
  const brandTitle = brandLogo?.brandName || 'Image Studio'
  const logoSrc = brandLogo?.svgDataUrl || getDefaultBrandLogoUrl(brandLogo?.accentColor)

  // Auth tabs: when uninitialized, default to 'password' so Founder explicitly sets Owner credentials (or switches to OTP in SaaS mode)
  const [authTab, setAuthTab] = useState(() => (!initialized ? 'password' : (isSaas ? 'otp' : 'password')))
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
        <section className="workflow-dialog web-auth-card" aria-label="首次登录激活账号">
          <header className="web-auth-header">
            <img src={logoSrc} alt="" className="web-auth-logo" aria-hidden="true" />
            <div>
              <h2>{firstLoginInfo ? `欢迎加入，${firstLoginInfo.displayName || firstLoginInfo.username}` : '首次登录账号激活'}</h2>
              <p>请设置您的个人登录口令以完成激活，此单次激活链接将在完成后立即失效。</p>
            </div>
          </header>
          <form onSubmit={handleCompleteFirstLoginLink}>
            <label>
              <span>设置个人口令（至少 8 位）{newPassword.length > 0 && newPassword.length < 8 ? ` · 还差 ${8 - newPassword.length} 位` : ''}</span>
              <input
                type="text"
                autoFocus
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                className="masked-secret-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="请输入至少 8 位个人口令"
                disabled={!firstLoginInfo}
              />
            </label>
            <label>
              再次确认口令
              <input
                type="text"
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                className="masked-secret-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="再次输入相同的口令"
                disabled={!firstLoginInfo}
              />
            </label>
            {error && <p className="project-save-error" role="alert">{error}</p>}
            <button type="submit" className="primary-btn" disabled={busy || !firstLoginInfo || newPassword.length < 8 || !confirmPassword}>
              {busy ? '激活中…' : '完成激活并进入工作台'}
            </button>
          </form>
        </section>
      </div>
    )
  }

  if (forcePasswordChange) {
    return (
      <div className="web-auth-gate">
        <section className="workflow-dialog web-auth-card" aria-label="首次登录强制更新口令">
          <header className="web-auth-header">
            <img src={logoSrc} alt="" className="web-auth-logo" aria-hidden="true" />
            <div>
              <h2>请设置您的个人专属口令</h2>
              <p>您刚刚使用的是一次性临时口令。为保障不可抵赖与账号安全，设置新口令后将自动废止临时口令并进入工作台。</p>
            </div>
          </header>
          <form onSubmit={handleForcePasswordRotation}>
            <label>
              设置新口令（至少 8 位）
              <input
                type="text"
                autoFocus
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                className="masked-secret-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="请输入不少于 8 位的新口令"
              />
            </label>
            <label>
              再次确认新口令
              <input
                type="text"
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                className="masked-secret-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="再次输入相同的新口令"
              />
            </label>
            {error && <p className="project-save-error" role="alert">{error}</p>}
            <div className="workflow-toolbar" style={{ justifyContent: 'space-between' }}>
              {onLogout && <button type="button" onClick={onLogout}>退出重登</button>}
              <button type="submit" className="primary-btn" disabled={busy || newPassword.length < 8 || !confirmPassword}>
                {busy ? '正在加密更新…' : '保存新口令并进入工作台'}
              </button>
            </div>
          </form>
        </section>
      </div>
    )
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
                ? (isSaas ? '支持邮箱/手机免密秒进、口令或企业 SSO；新账号自动开通个人空间与创世体验礼金。' : '支持成员验证码免密、账号口令或企业 SSO 登录，空间项目与配额独立隔离。')
                : '首次启动服务，请创建唯一超级管理员（Owner）以统管模型池、租户与系统升级。'}
            </p>
          </div>
        </header>

        {inviteInfo && (
          <div className="td-alert ok" style={{ marginBottom: 0 }}>
            您正受邀加入空间 <strong>「{inviteInfo.workspaceName}」</strong>（预设角色：{inviteInfo.role}），完成下方验证即自动入驻。
          </div>
        )}

        {initialized ? (
          <div className="mode-switch-bar auth-mode-tabs" role="tablist" aria-label="登录方式">
            <button type="button" role="tab" aria-selected={authTab === 'otp'} className={`mode-pill ${authTab === 'otp' ? 'active' : ''}`} onClick={() => { setAuthTab('otp'); setError('') }}>
              验证码免密
            </button>
            <button type="button" role="tab" aria-selected={authTab === 'password'} className={`mode-pill ${authTab === 'password' ? 'active' : ''}`} onClick={() => { setAuthTab('password'); setError('') }}>
              口令登录
            </button>
            <button type="button" role="tab" aria-selected={authTab === 'sso'} className={`mode-pill ${authTab === 'sso' ? 'active' : ''}`} onClick={() => { setAuthTab('sso'); setError('') }}>
              企业 SSO
            </button>
          </div>
        ) : isSaas ? (
          <div className="mode-switch-bar auth-mode-tabs" role="tablist" aria-label="管理员初始化方式">
            <button type="button" role="tab" aria-selected={authTab === 'password'} className={`mode-pill ${authTab === 'password' ? 'active' : ''}`} onClick={() => { setAuthTab('password'); setError('') }}>
              账号口令初始化（推荐）
            </button>
            <button type="button" role="tab" aria-selected={authTab === 'otp'} className={`mode-pill ${authTab === 'otp' ? 'active' : ''}`} onClick={() => { setAuthTab('otp'); setError('') }}>
              邮箱/手机免密初始化
            </button>
          </div>
        ) : null}

        {((!initialized && authTab === 'password') || (initialized && authTab === 'password')) && (
          <form onSubmit={handlePasswordSubmit}>
            <label>
              {initialized ? '用户名 / 已绑邮箱或手机' : '管理员用户名（3~40位）'}
              <input
                autoFocus
                autoComplete="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={initialized ? '例如：owner 或 jay@studio.com' : '例如：owner'}
              />
            </label>
            {!initialized && (
              <label>
                显示名称（可选）
                <input
                  autoComplete="off"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="例如：平台主理人"
                />
              </label>
            )}
            <label>
              <span>登录口令（至少 8 位）{password.length > 0 && password.length < 8 ? ` · 还差 ${8 - password.length} 位` : ''}</span>
              <input
                type="text"
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                className="masked-secret-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入至少 8 位口令"
              />
            </label>
            {error && <p className="project-save-error" role="alert">{error}</p>}
            <button type="submit" className="primary-btn" disabled={busy || !username.trim() || password.length < 8}>
              {busy ? '验证中…' : (initialized ? '进入工作台' : '创建管理员并进入')}
            </button>
          </form>
        )}

        {(initialized || isSaas) && authTab === 'otp' && (
          <form onSubmit={handleVerifyOtp}>
            <label>
              邮箱或手机号
              <div className="otp-input-row">
                <input
                  autoFocus
                  autoComplete="off"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder="jay@brand.com 或 13800138000"
                />
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={busy || !contact.trim() || cooldownSec > 0}
                  onClick={handleRequestOtp}
                >
                  {cooldownSec > 0 ? `${cooldownSec}s 后重发` : '获取验证码'}
                </button>
              </div>
            </label>

            {otpSentInfo?.devSandboxCode && (
              <div className="td-subtle-note" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span>本地开发免网关沙箱已生成验证码</span>
                <button type="button" className="secondary-btn" onClick={() => setOtpCode(otpSentInfo.devSandboxCode)}>
                  一键填入沙箱验证码
                </button>
              </div>
            )}

            <label>
              6 位数字验证码
              <input
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="输入 6 位验证码"
              />
            </label>

            {error && <p className="project-save-error" role="alert">{error}</p>}
            <button type="submit" className="primary-btn" disabled={busy || !contact.trim() || otpCode.length !== 6}>
              {busy ? '核验中…' : (!initialized ? '验证并创建超级管理员' : (isSaas ? '验证并进入（新号自动开通空间）' : '验证并登录'))}
            </button>
          </form>
        )}

        {initialized && authTab === 'sso' && (
          <form onSubmit={handleSsoSubmit}>
            <label>
              企业工作邮箱或空间 SSO 标识
              <input
                autoFocus
                autoComplete="off"
                value={ssoIdentifier}
                onChange={(e) => setSsoIdentifier(e.target.value)}
                placeholder="例如：jay@acme.com 或 acme-corp"
              />
            </label>
            <small className="workflow-muted">支持已绑定 OIDC 协议的企业微信、飞书、Microsoft Entra ID 与 Okta 单点登录。</small>
            {error && <p className="project-save-error" role="alert">{error}</p>}
            <button type="submit" className="primary-btn" disabled={busy || !ssoIdentifier.trim()}>
              {busy ? '正在跳转企业认证…' : '前往企业身份中心认证 →'}
            </button>
          </form>
        )}
      </section>
    </div>
  )
}

