import React from 'react'
import { PROVIDERS } from '../../shared/provider-registry.mjs'

export default function EndpointGroup({ group, children, footer }) {
  return (
    <section className="endpoint-group" aria-label={group.label}>
      <div className="endpoint-heading" title={group.label}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
          <rect x="3" y="3" width="18" height="7" rx="2" />
          <rect x="3" y="14" width="18" height="7" rx="2" />
          <path d="M6 6.5h3M6 17.5h3" />
        </svg>
        <strong>{PROVIDERS[group.provider]?.label || group.provider || '连接'}</strong>
        <span>{group.profiles.length} 个模型</span>
        <small className="endpoint-address">{group.label}</small>
      </div>
      <div className="endpoint-models">{children}{footer}</div>
    </section>
  )
}

export function ModelRow({ profile, current, selected, onClick, disabled, editing }) {
  const alias = profile.name?.trim()
  const subtitle = [alias !== profile.model && alias, !profile.hasApiKey && '待配置'].filter(Boolean).join(' · ')
  return (
    <button type="button" className={`endpoint-model${editing ? ' settings-profile-item' : ''}`}
      title={[profile.model, subtitle].filter(Boolean).join(' · ')}
      aria-pressed={selected} disabled={disabled} onClick={onClick}>
      <span className="endpoint-model-copy">
        <strong>{profile.model || '未设置模型'}</strong>
        {subtitle && <small>{subtitle}</small>}
      </span>
      {current && <span className="endpoint-current">当前</span>}
    </button>
  )
}
