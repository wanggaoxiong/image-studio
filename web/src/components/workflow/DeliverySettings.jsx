import React from 'react'
import {defaultDelivery} from '../../workflow.mjs'
export default function DeliverySettings({value,onChange,disabled=false}) {
  value={...defaultDelivery,...value}
  const update=(key,v)=>onChange({...value,[key]:v})
  return <fieldset className="delivery-settings" disabled={disabled}><legend>交付排版 · 本地副本</legend>
    <label><input type="checkbox" checked={value.enabled} onChange={e=>update('enabled',e.target.checked)}/>统一尺寸、居中和留白</label>
    {value.enabled && <><label className="delivery-mode">交付尺寸<select aria-label="交付尺寸模式" value={value.sizeMode} onChange={e=>update('sizeMode',e.target.value)}><option value="fixed">固定交付尺寸</option><option value="source">跟随每张原始结果尺寸</option></select></label>
      <div className="delivery-fields">{[['width','画布宽'],['height','画布高'],['margin','最小边距 px'],['occupancy','可用区占比 %']].filter(([key])=>value.sizeMode==='fixed'||!['width','height'].includes(key)).map(([key,label])=><label key={key}>{label}<input type="number" min={key==='margin'?0:1} max={key==='occupancy'?100:8192} value={value[key]} onChange={e=>update(key,Number(e.target.value))}/></label>)}</div>
      <label className="delivery-mode">交付画布背景<select aria-label="交付画布背景" value={value.background} onChange={e=>update('background',e.target.value)}><option value="transparent">透明</option><option value="white">白色</option><option value="custom">自定义底色</option></select></label>
      {value.background==='custom' && <label>交付底色<input type="color" aria-label="交付底色" value={value.color} onChange={e=>update('color',e.target.value)}/></label>}
      <label><input type="checkbox" checked={value.trim} onChange={e=>update('trim',e.target.checked)}/>先裁掉透明空白</label>
      <small>最终副本：{value.sizeMode==='source'?'跟随各张原始结果':`${value.width} × ${value.height} px`}。保持比例居中；占比按裁切外接矩形计算。不移除原图背景，放大不增加真实细节。</small></>}
    <small>只影响本次交付预览和导出副本，不改写生成原图，也不请求模型。</small>
  </fieldset>
}
