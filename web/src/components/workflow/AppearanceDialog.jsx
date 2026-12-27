import React, { useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { BRAND_ACCENT_PRESETS } from '../../../shared/brand-logo.mjs'

export default function AppearanceDialog({ value, fallback, onSave, onClose }) {
  const [color, setColor] = useState(value)
  const [error, setError] = useState('')
  return <WorkflowModal label="个人外观" onClose={onClose}>
    <section className="workflow-dialog service-center">
      <header><h2>个人外观</h2><button onClick={onClose} aria-label="关闭">×</button></header>
      <p>仅影响此设备的工作台。默认图标随主色变化，不修改企业标识或安装包。</p>
      <div className="brand-swatch-row">
        {BRAND_ACCENT_PRESETS.map(item => <button key={item.id} title={item.label} aria-label={item.label}
          aria-pressed={item.hex === (color || fallback).toUpperCase()} className="brand-swatch-dot"
          style={{ backgroundColor: item.hex }} onClick={() => setColor(item.hex)} />)}
        <input type="color" aria-label="自定义主色" value={color || fallback} onChange={e => setColor(e.target.value)} />
      </div>
      <div className="service-actions">
        <button onClick={() => setColor('')}>跟随默认品牌</button>
        <button onClick={async () => { try { await onSave(color); onClose() } catch { setError('保存失败，请检查本机存储。') } }}>保存外观</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  </WorkflowModal>
}
