import React, { useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { serviceRequest } from './ServiceCenter.jsx'
import './edition-center.css'

const date = value => new Date(value).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
const tiers = { seed: '体验', pro: '专业', team: '团队', enterprise: '企业' }
function validity(product, period) {
  if (product.deployment === 'Desktop') {
    if (product.licenseStatus === 'active') return product.expiresAt ? `授权有效至 ${date(product.expiresAt)}` : '永久授权'
    return ({ expired: '授权已到期，仍可单张创作和导出项目', invalid: '授权文件无效，请重新导入',
      unconfigured: '无法验证原授权，文件已保留' })[product.licenseStatus] || '免费使用，无需激活'
  }
  if (product.deployment === 'Private') return '企业私有部署 · 由组织管理授权与服务'
  if (period?.status === 'grace') return `订阅已到期，宽限至 ${date(period.graceUntil)}`
  if (period?.status === 'read_only') return '订阅已到期，仍可读取和导出项目'
  if (period?.endsAt) return `订阅有效至 ${date(period.endsAt)}`
  return '当前空间未设置订阅期限'
}

export default function EditionCenter({ auth, onClose, onProduct, onManage }) {
  const { product, activeWorkspace, period } = auth
  const local = product.deployment === 'Desktop'
  const cloud = product.deployment === 'SaaS'
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const features = [ ['批量生产', product.batch], ['多模型对比', product.compare],
    ...(local ? [['本机原生推理', product.native]] : [['成员管理', cloud ? product.manageMembers : product.privateMembers]]),
    ['企业品牌定制', product.brand], ...(cloud ? [['企业共享密钥', product.sharedByok], ['企业 SSO', product.sso]] : []) ]
  async function online(action, code) {
    setBusy(true); setError(''); setStatus('')
    try {
      const result = await serviceRequest('/api/admin/activation',{action,code})
      onProduct(result.product)
      setStatus(action === 'release' ? '本机已解绑' : '在线授权已核验')
    } catch (e) {
      setError(e.message)
      try { onProduct((await serviceRequest('/api/admin/service')).product) } catch { /* keep the original error */ }
    } finally { setBusy(false) }
  }
  async function activate() {
    setBusy(true); setError(''); setStatus('')
    try {
      const message = await window.desktopBridge.local('license')
      if (!message) return
      setStatus(message)
      const next = await serviceRequest('/api/admin/service')
      onProduct(next.product)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <WorkflowModal label="版本与授权" onClose={onClose} busy={busy}>
    <section className="workflow-dialog edition-center">
      <header><h2>版本与授权</h2><button className="td-close-btn" aria-label="关闭" disabled={busy} onClick={onClose}>×</button></header>
      <div className="edition-summary">
        <small>{local ? '本机桌面' : cloud ? `Web SaaS · ${activeWorkspace?.name || ''}` : '私有 Web'}{auth.version && ` · v${auth.version}`}{product.licensePreview && ' · 仅供验收'}</small>
        <h3>{product.edition}{cloud && <small>{tiers[product.planTier] || product.planTier}</small>}</h3>
        <p>{validity(product, period)}</p>
      </div>
      <h4>当前可用权限</h4>
      <dl>{features.map(([label, enabled]) => <div key={label}><dt>{label}</dt><dd data-active={Boolean(enabled)}>{enabled ? '可用' : '未开放'}</dd></div>)}</dl>
      {local ? <p>{!product.canImportLicense ? '此安装包未配置离线签发公钥。' : product.licensePreview ?
        '仅接受本次验收包配套的测试授权。数据与正式版隔离。' : '选择发行方提供的授权 JSON 即可离线升级或续期。'} 本机授权不含云端订阅和算力。</p>
        : <p>{cloud ? '套餐决定功能，订阅决定可创作期限。算力余额单独结算。权限还受空间角色限制。' : '仅显示当前账号可管理的功能。私有部署不包含平台运营后台。'}</p>}
      {product.activation && <form className="online-seat" onSubmit={e => {
        e.preventDefault(); const input = e.currentTarget.elements.code
        online('activate',input.value.trim()); input.value=''
      }}>
        <h4>在线授权{product.activation.deviceId && ` · 设备 ${product.activation.deviceId.slice(0,8)}`}</h4>
        <p>{product.activation.origin} · 需联网核验，断网最多保留 5 分钟，不影响已有离线授权。</p>
        {product.activation.linked ? <>
          <p>{product.activation.active ? '已通过在线核验' : '设备待核验'}</p>
          <button type="button" className="secondary-btn" disabled={busy} onClick={() => online('refresh')}>刷新授权</button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={() => { if (window.confirm('释放本机席位？再次使用需新激活码。')) online('release') }}>解绑本机</button>
        </> : <><input required aria-label="一次性激活码" name="code" autoComplete="off" className="masked-secret-input" placeholder="一次性激活码"/>
          <button className="primary-btn" disabled={busy}>在线激活</button></>}
      </form>}
      {status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}
      <footer>
        {(product.service || (cloud && activeWorkspace)) && <button className="secondary-btn" disabled={busy} onClick={onManage}>{cloud ? '查看当前空间与账单' : '打开服务管理中心'}</button>}
        {local && product.canImportLicense && window.desktopBridge?.local && <button className="primary-btn" disabled={busy} onClick={activate}>{busy ? '正在验证…' : '导入或续期离线授权'}</button>}
      </footer>
    </section>
  </WorkflowModal>
}
