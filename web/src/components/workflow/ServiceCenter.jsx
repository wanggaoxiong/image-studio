import React, { useEffect, useState } from 'react'
import { availableReleases } from '../../../shared/releases.mjs'
import { apiFetch } from '../../api.js'
import WorkflowModal from './WorkflowModal.jsx'
import './service-center.css'

export async function serviceRequest(url, body) {
  const response = await apiFetch(url, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store' })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || '服务暂不可用')
  return result
}
const states = { running: '运行中', draining: '正在清空队列', paused: '已暂停接单', maintenance: '升级维护中', stopping: '正在退出' }
export function UpdateChannel({ value, onChange }) {
  return <label>更新渠道 <select value={value} onChange={e => onChange(e.target.value)}>
    <option value="stable">Stable · 正式版</option><option value="beta">Beta · 含候选版</option>
  </select></label>
}
export default function ServiceCenter({ onClose, onProduct }) {
  const [channel, setChannel] = useState(() => localStorage.getItem('studio.updateChannel') === 'beta' ? 'beta' : 'stable')
  const [info, setInfo] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function refresh(action) {
    setBusy(true)
    setMessage('')
    try {
      const data = await serviceRequest('/api/admin/service', action && { action })
      setInfo(data)
      onProduct?.(data.product)
    }
    catch (e) { setMessage(e.message) }
    finally { setBusy(false) }
  }
  useEffect(() => { refresh() }, [])
  async function exportAudit() {
    try {
      const data = await serviceRequest('/api/admin/service-audit')
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      link.download = 'studio-service-audit.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch (e) { setMessage(e.message) }
  }
  async function local(action) {
    setBusy(true)
    try {
      if (action === 'update') {
        const data = await serviceRequest('/api/admin/releases?force=1')
        if (!data.ok) throw new Error(data.error || '无法检查更新')
        if (!data.releases?.length) return setMessage('暂无可见的发布版本。')
        const [release] = availableReleases(data.releases, info.version, channel)
        if (!release) return setMessage('当前渠道未发现更高版本')
        if (window.confirm(`当前 v${info.version}，当前渠道可更新至 ${release.tag}。打开官方发布页手动更新？`)) {
          await window.desktopBridge.openExternal(`https://github.com/wanggaoxiong/image-studio/releases/tag/${release.tag}`)
        }
      } else {
        const result = await window.desktopBridge.local(action)
        if (result && action === 'license') await refresh()
        if (result) setMessage(result)
      }
    } catch (e) { setMessage(e.message) } finally { setBusy(false) }
  }
  return <WorkflowModal label="服务管理中心" onClose={onClose} busy={busy}>
    <section className="workflow-dialog service-center">
      <header><div><h2>服务管理中心</h2><p>{info ? `${info.studioMode} · v${info.version} · 已运行 ${Math.floor(info.uptime / 60)} 分钟` : '正在读取服务状态'}</p></div>
        <button className="td-close-btn" aria-label="关闭" disabled={busy} onClick={onClose}>×</button></header>
      {info && <>
        <div className="service-stats">{[
          ['核心服务', states[info.state]], ['异步执行 / 并发', `${info.running} / ${info.limit}`], ['排队中', info.queued],
          ['本机可用空间', `${(info.freeBytes / 2 ** 30).toFixed(1)} GB`], ['待核对', info.summary.needsReview], ['超时预留', info.summary.staleReservations],
        ].map(([label, value]) => <div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>
        <p>SQLite v{info.summary.schema} · {info.storage} · 上次启动处理 {info.bootRecovery.recoveredJobs} 个中断任务，释放 {info.bootRecovery.refundedLedgers} 笔预留。</p>
        {info.warnings.map(text => <p key={text}>{text}</p>)}
        <p>暂停仅影响当前实例的新生成请求。已有任务继续，仍可保存项目和导出。重启后恢复接单。</p>
        <div className="service-actions"><button disabled={busy || info.state === 'maintenance'} onClick={() => refresh(info.state === 'running' ? 'pause' : 'resume')}>{info.state === 'running' ? '暂停接单' : '恢复接单'}</button>
          <button disabled={busy} onClick={() => refresh()}>刷新诊断</button><button onClick={exportAudit}>导出最近 500 条运维事件</button></div>
        {info.local?.kind === 'enterprise' && <p>企业固定网关 · {info.local.model} · 不计平台算力</p>}
        {info.studioMode === 'desktop' && <fieldset disabled={busy}><legend>桌面与数据 · {info.offline ? '纯本地' : '允许联网'}</legend>
          <p>本机授权：<strong>{info.product.edition}</strong> · {({ community: '基础功能', active: info.license.expiresAt ? `有效至 ${new Date(info.license.expiresAt).toLocaleString()}` : '永久有效', expired: '已到期，保留单张创作和项目导出', invalid: '签名无效，请重新导入', unconfigured: '无法验证原授权，原文件已保留' })[info.license.status]}</p>
          {!info.product.native && <p>Local Pro 支持批量生产、多模型对比与原生推理。基础版可单张使用 Images 或 ComfyUI。</p>}
          {window.desktopBridge?.local && (info.canImportLicense
            ? <button onClick={() => local('license')}>导入或续期离线授权</button>
            : <p>此安装包未配置离线签发公钥。</p>)}
          <p>备份已保存的项目、模板和历史，不含密钥与模型。切换网络策略需要完全重启。</p>
          {window.desktopBridge?.local && <div className="service-actions">
            <button onClick={() => local('directory')}>打开数据目录</button><button onClick={() => local('backup')}>备份项目</button>
            <button onClick={() => local(info.offline ? 'online' : 'offline')}>{info.offline ? '允许联网' : '切换纯本地'}</button>
            <button disabled={info.summary.activeJobs > 0} onClick={() => { if (window.confirm('保存项目后重启应用并应用网络策略？')) local('restart') }}>重启应用</button>
            {!info.offline && <><UpdateChannel value={channel} onChange={value => { setChannel(value); localStorage.setItem('studio.updateChannel',value); setMessage('') }}/><button onClick={() => local('update')}>检查桌面更新</button></>}
          </div>}
        </fieldset>}
        {info.localEnabled && <ModelSource key={info.product.edition} info={info} refresh={refresh}/>}
      </>}
      {message && <p role="alert">{message}</p>}
    </section>
  </WorkflowModal>
}

function ModelSource({ info, refresh }) {
  const [kind, setKind] = useState(info.local?.kind === 'native' && !info.product.native ? 'images' : info.local?.kind || 'images')
  const [port, setPort] = useState(info.local?.port || 8080)
  const [cpu, setCpu] = useState(info.local?.cpu || false)
  const [devices, setDevices] = useState(null)
  const [model, setModel] = useState(info.local?.model || '')
  const [models, setModels] = useState([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  async function native(action) {
    setBusy(true)
    try {
      const value = await window.desktopBridge.native(action, model)
      if (action === 'hardware') setDevices(value)
      else { setModels([]); setNotice(value) }
    } catch (e) { setNotice(e.message) } finally { setBusy(false) }
  }
  async function apply(action) {
    setBusy(true)
    try {
      const result = await serviceRequest('/api/admin/local-model', { action, port, kind, cpu, model: model || 'probe' })
      if (result.available) {
        setModels(result.available)
        setModel(result.available.includes(model) ? model : result.available[0] || '')
        setNotice(`检测到 ${result.available.length} 个模型。请确认该服务支持文生图。`)
      } else {
        setNotice('模型来源已切换')
        window.dispatchEvent(new Event('studio:model-changed'))
        await refresh()
      }
    } catch (e) { setNotice(e.message) } finally { setBusy(false) }
  }
  return <fieldset disabled={busy}><legend>自有推理 · BYOM</legend>
    <p>当前：{info.local ? `${info.local.kind} · ${info.local.kind === 'native' ? info.local.model.slice(0, -65) : info.local.model}` : info.offline ? '未选择本机模型' : '常规连接 / BYOK'}</p>
    <p>仅文生图，标准尺寸，不扣平台算力。只选择你信任的本机引擎。外部服务由你维护，Studio 只启停自己启动的进程。失败不会切回云端。</p>
    {info.local?.kind === 'native' && !info.product.native && <p role="alert">原生推理已暂停。请续期或停用此模型，不会自动切换到云端。</p>}
    <label>引擎<select value={kind} onChange={e => { setKind(e.target.value); setPort(e.target.value === 'comfy' ? 8188 : 8080); setModels([]); setModel('') }}>
      <option value="images">兼容 Images API · Base64 PNG</option>
      {info.product.native && window.desktopBridge?.native && <option value="native">原生推理 · stable-diffusion.cpp</option>}
      <option value="comfy">ComfyUI · SD / SDXL 单文件模型</option>
    </select></label>
    {kind === 'comfy' && <p>使用固定工作流。停止时撤销指定排队任务，已运行的推理仍可能在 ComfyUI 完成并保存。</p>}
    {kind === 'native' ? <>
      <p>使用已安装的 sd-cli 与单文件 SD / SDXL 权重。每次只运行一个推理进程，任务结束即释放。自动模式由引擎选择可用设备。</p>
      <div className="service-actions">
        <button onClick={() => native('hardware')}>检测硬件</button><button onClick={() => native('engine')}>选择引擎</button>
        <button onClick={() => native('install')}>导入权重</button>
        <button disabled={!models.includes(model) || model === info.local?.model} onClick={() => native('remove')}>移除副本</button>
      </div>
      {devices && <p>{devices.platform} · {devices.arch} · {(devices.memory / 2 ** 30).toFixed(1)} GB 内存 · {devices.devices.join(' / ') || '未检测到 GPU'}</p>}
      <label>计算设备<select value={cpu ? 'cpu' : 'auto'} onChange={e => setCpu(e.target.value === 'cpu')}><option value="auto">自动</option><option value="cpu">仅 CPU</option></select></label>
    </> : <label>本机端口 · 127.0.0.1<input type="number" min="1024" max="65535" value={port} onChange={e => { setPort(e.target.value); setModels([]); setModel('') }}/></label>}
    {models.length > 0 && <label>可用模型<select value={model} onChange={e => setModel(e.target.value)}>{models.map(id => <option value={id} key={id}>{kind === 'native' ? id.slice(0, -65) : id}</option>)}</select></label>}
    <div className="service-actions"><button onClick={() => apply('probe')}>检测模型</button>
      <button disabled={!models.includes(model)} onClick={() => apply('enable')}>启用所选模型</button>
      {info.local && <button onClick={() => apply('disable')}>停用自有推理</button>}
    </div><p role="status">{busy ? '正在连接…' : notice}</p>
  </fieldset>
}
