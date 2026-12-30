import { artworkLayers, assertDeliverable, visibleLayers } from '../../artwork.mjs'
import WorkflowModal from './WorkflowModal.jsx'
import React,{useEffect,useMemo,useState} from 'react'
import JSZip from 'jszip'
import DeliverySettings from './DeliverySettings.jsx'
import {exportName,latestSubjectResults,validateDelivery,resultSource} from '../../workflow.mjs'
import {exportSettings,cleanExportRecord} from '../../../shared/export-settings.mjs'
import {renderDelivery,saveBlob,alphaBounds,imageExtension} from '../../imageDelivery.js'

function DeliveryPreview({item,delivery,overlayLayers,format,quality}) {
  const source=resultSource(item),[preview,setPreview]=useState(null)
  const layerSig=JSON.stringify(overlayLayers || [])
  useEffect(()=>{
    if(!source)return
    let alive=true,url
    const timer=setTimeout(()=>renderDelivery(source,delivery,{overlayLayers,format,quality}).then(async rendered=>{
      const extension=await imageExtension(rendered.blob)
      if(!alive)return
      url=URL.createObjectURL(rendered.blob)
      setPreview({source,delivery,layerSig,format,quality,url,width:rendered.width,height:rendered.height,bytes:rendered.blob.size,extension,scale:rendered.scale})
    }).catch(error=>{if(alive)setPreview({source,delivery,layerSig,format,quality,error:error.message})}),180)
    return()=>{alive=false;clearTimeout(timer);if(url)URL.revokeObjectURL(url)}
  },[source,delivery,layerSig,format,quality])
  const current=preview?.source===source&&preview?.delivery===delivery&&preview?.layerSig===layerSig&&preview?.format===format&&preview?.quality===quality?preview:null
  return <section className="export-preview" aria-label="交付预览"><div className="export-preview-image checker">{current?.url?<img src={current.url} alt="交付预览图"/>:<span role="status">{!source?'选择一张结果预览':current?.error?`预览失败：${current.error}`:'正在生成本地预览…'}</span>}</div>
    <small role="status">{current?.url?`${delivery.enabled?'规格排版':'原始画幅'} · ${current.width} × ${current.height} px · ${current.extension.toUpperCase()} · ${(current.bytes/1024).toFixed(1)} KB`:'预览不消耗算力'}{current?.scale>1?` · 放大 ${current.scale.toFixed(2)} 倍`:''}</small>
  </section>
}

export default function ExportDialog({history,active,selectedOnly=false,layersMap={},projectName,preset,preferences,onPreferencesChange,onBusyChange,onClose}) {
  const native=Boolean(window.desktopBridge?.exports)
  const settings=useMemo(()=>exportSettings(preferences,native),[preferences,native])
  const {delivery,template,manifest,destination,format,quality,includeTextLayers}=settings
  const update=patch=>onPreferencesChange({...settings,...patch})
  const [selection,setSelection]=useState(() => new Set(selectedOnly ? history.map(item => item.id) : active ? [active.id] : [])),[previewId,setPreviewId]=useState(active?.id || ''),[allAttempts,setAllAttempts]=useState(selectedOnly)
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[completed,setCompleted]=useState(null)
  const visible=allAttempts?history:latestSubjectResults(history)
  // An explicitly active older result stays selectable; do not silently export a hidden item.
  const items=active&&!visible.some(x=>x.id===active.id)?[active,...visible]:visible
  const preview=history.find(x=>x.id===previewId&&selection.has(x.id)) || history.find(x=>selection.has(x.id))
  const hasAnyOverlayLayers=Object.values(layersMap || {}).some(arr=>Array.isArray(arr)&&arr.some(l=>l&&l.visible!==false&&String(l.text||'').trim()))
  const run=async()=>{
    let session,filesWritten=0
    setBusy(true);onBusyChange?.(true);setStatus('准备导出…');setCompleted(null)
    try {
      if(delivery.enabled)validateDelivery(delivery)
      const chosen=history.filter(item=>selection.has(item.id));if(!chosen.length)throw new Error('请选择至少一张结果。')
      chosen.forEach(assertDeliverable)
      if(destination==='files'){
        session=await window.desktopBridge.exports.begin(projectName)
        if(session.canceled){setStatus('已取消选择保存位置，未写入文件。');return}
      }
      const zip=destination==='zip'?new JSZip():null,used=new Set(),records=[]
      for(const [index,item] of chosen.entries()){
        setStatus(`正在编码导出 ${index+1}/${chosen.length}…`)
        const itemLayers=includeTextLayers?artworkLayers(item,layersMap):[]
        const rendered=await renderDelivery(resultSource(item),delivery,{overlayLayers:itemLayers,format,quality}),blob=rendered.blob
        const extension=await imageExtension(blob)
        const transparency=extension==='jpg'?false:alphaBounds(rendered.canvas.getContext('2d'),rendered.width,rendered.height).transparent
        const filename=exportName(template,{...item,background:transparency?'transparent':'opaque'},projectName,index,used,extension)
        if(zip)zip.file(filename,blob)
        else await window.desktopBridge.exports.write(session.id,filename,new Uint8Array(await blob.arrayBuffer()))
        filesWritten++
        records.push(cleanExportRecord({filename,resultId:item.id,taskGroupId:item.taskGroupId,subjectId:item.subjectId,subjectNumber:item.subjectNumber,subjectName:item.subjectName,parentResultId:item.parentResultId,attemptId:item.attemptId,prompt:item.prompt,revisedPrompt:item.revisedPrompt,parameters:item.parameters || {background:item.background},delivery:delivery.enabled?{...rendered.options}:{enabled:false},approvedAt:item.finalSnapshot?.createdAt,compositedTextLayers:visibleLayers(item.finalSnapshot?.layers || itemLayers).length,containsTransparentPixels:transparency,width:rendered.width,height:rendered.height,format:extension,bytes:blob.size,createdAt:item.createdAt}))
      }
      if(manifest){
        const text=JSON.stringify({schemaVersion:1,project:projectName,exportedAt:new Date().toISOString(),note:'用于追溯参数；生成具有随机性，不保证像素级复现。',items:records},null,2)
        if(zip)zip.file('参数清单.json',text)
        else await window.desktopBridge.exports.write(session.id,'参数清单.json',new TextEncoder().encode(text))
      }
      if(zip){setStatus('正在打包 ZIP…');saveBlob(await zip.generateAsync({type:'blob'}),`${(projectName || 'Image-Studio').replace(/[/\\?%*:|"<>]/g,'-')}-交付.zip`);setStatus(`✓ 已打包导出 ${chosen.length} 张图片${manifest?'及参数清单':''} (.zip)`)}
      else {
        const result=await window.desktopBridge.exports.finish(session.id,false)
        setCompleted({...result,id:session.id});setStatus(`✓ 已保存 ${chosen.length} 张图片${manifest?'及参数清单':''}。`)
      }
    } catch(error) {
      if(session?.id){
        try{const result=await window.desktopBridge.exports.finish(session.id,true);setCompleted({...result,id:session.id})}catch{}
        setStatus(`导出未完成：${error.message}。已写入 ${filesWritten} 张图片；请检查本次文件夹，不要当作完整交付。`)
      }else setStatus(`导出失败：${error.message}`)
    } finally {setBusy(false);onBusyChange?.(false)}
  }
  return <WorkflowModal label="批量交付与规格导出" onClose={onClose} busy={busy}><section className="workflow-dialog export-dialog">
    <header className="td-modal-header"><div><h2>批量交付与规格导出 <small>已选 {selection.size} 张</small></h2><p>定稿按快照交付，关闭文字合成仅影响未定稿作品。归档预览不能作为原图导出。</p></div><button type="button" className="td-close-btn" aria-label="关闭" disabled={busy} onClick={onClose}>×</button></header>
    <div className="export-body"><section className="export-selection" aria-label="选择交付结果">
      <div className="workflow-toolbar"><button disabled={busy} onClick={()=>{setSelection(new Set(items.filter(x=>!x.archived).map(x=>x.id)));setPreviewId(items[0]?.id)}}>全选（{items.length}）</button><button disabled={busy || !active} onClick={()=>{const chosen=latestSubjectResults(history.filter(x=>(x.taskGroupId || x.batchId || x.id)===(active.taskGroupId || active.batchId || active.id)));setSelection(new Set(chosen.filter(x=>!x.archived).map(x=>x.id)));setPreviewId(chosen[0]?.id)}}>选当前组</button><button disabled={busy} onClick={()=>setSelection(new Set())}>清空</button>{!selectedOnly && <label className="td-checkbox-inline"><input disabled={busy} type="checkbox" checked={allAttempts} onChange={e=>{setAllAttempts(e.target.checked);setSelection(new Set())}}/>含历史尝试</label>}</div>
      <div className="export-grid">{items.map(item=><article key={item.id} className={`${selection.has(item.id)?'selected':''} ${preview?.id===item.id?'previewing':''}`}><label><input disabled={busy} type="checkbox" aria-label={`导出 ${item.subjectLabel || item.filename}`} checked={selection.has(item.id)} onChange={e=>{setSelection(current=>{const next=new Set(current);e.target.checked?next.add(item.id):next.delete(item.id);return next});if(e.target.checked)setPreviewId(item.id)}}/>{item.archived?'已归档':'选择'}</label><button disabled={busy || item.archived} aria-label={`预览 ${item.subjectLabel || item.filename}`} onClick={()=>{setSelection(current=>new Set([...current,item.id]));setPreviewId(item.id)}}><img loading="lazy" decoding="async" src={resultSource(item)} alt={item.subjectName || item.filename}/><span title={item.versionName || item.subjectName || item.filename}>{item.subjectLabel} {item.versionName || item.subjectName || item.filename}</span></button></article>)}</div>
    </section><section className="export-options" aria-label="交付设置与预览">
      <DeliveryPreview item={preview} delivery={delivery} overlayLayers={includeTextLayers && preview?artworkLayers(preview,layersMap):[]} format={format} quality={quality}/>
      <div className="td-form-grid-2" style={{marginBottom:8}}>
        <label className="td-field">
          <span>输出图片格式</span>
          <select aria-label="输出图片格式" disabled={busy} value={format} onChange={e=>update({format:e.target.value})}>
            <option value="original">原始无损格式 (PNG)</option>
            <option value="webp">WebP 网页轻量高压缩</option>
            <option value="jpeg">JPG 电商通用白底</option>
            <option value="png">强制标准 PNG</option>
          </select>
        </label>
        {(format==='webp' || format==='jpeg') ? (
          <label className="td-field">
            <span>压缩画质（{quality}%）</span>
            <select aria-label="压缩画质" disabled={busy} value={String(quality)} onChange={e=>update({quality:Number(e.target.value)})}>
              <option value="96">96% 印刷/超清</option>
              <option value="92">92% 推荐均衡（省70%体积）</option>
              <option value="82">82% 网页极速加载</option>
            </select>
          </label>
        ) : (
          <div className="td-field" style={{alignContent:'end'}}>
            {hasAnyOverlayLayers && (
              <label className="td-checkbox-inline" style={{paddingBottom:6}}>
                <input type="checkbox" disabled={busy} checked={includeTextLayers} onChange={e=>update({includeTextLayers:e.target.checked})}/>
                合成画布悬浮排版文字
              </label>
            )}
          </div>
        )}
      </div>
      {(format==='webp' || format==='jpeg') && hasAnyOverlayLayers && (
        <label className="td-checkbox-inline" style={{marginBottom:8}}>
          <input type="checkbox" disabled={busy} checked={includeTextLayers} onChange={e=>update({includeTextLayers:e.target.checked})}/>
          合成画布悬浮排版文字
        </label>
      )}
      {preset?.enabled&&<div className="export-preset"><small>模板或旧项目含交付预设；不会自动替换上次导出设置。</small><button disabled={busy} onClick={()=>update({delivery:{...preset}})}>应用交付预设</button></div>}
      <DeliverySettings value={delivery} onChange={value=>update({delivery:value})} disabled={busy}/>
      <label className="export-template">文件名规则<input aria-label="导出文件名规则" maxLength={240} value={template} disabled={busy} onChange={e=>update({template:e.target.value})}/><small>可用变量：{'{项目名} {主体} {名称} {背景} {序号}'} · 重名自动递增编号。</small></label>
    </section></div>
    <footer className="export-footer"><div className="export-footer-actions"><label>保存方式<select aria-label="导出保存方式" disabled={busy} value={destination} onChange={e=>update({destination:e.target.value})}><option value="files" disabled={!native}>保存至独立文件夹</option><option value="zip">打包为 ZIP 压缩包</option></select></label><label className="td-checkbox-inline"><input type="checkbox" checked={manifest} disabled={busy} onChange={e=>update({manifest:e.target.checked})}/>附带无密钥参数清单</label><button className="primary-btn" disabled={busy || !selection.size} onClick={run}>{busy?'正在导出…':`导出 ${selection.size} 项`}</button></div>
      {status&&<p role="status">{status}</p>}{completed&&<div className="export-location"><span>{completed.directory}</span><button onClick={()=>window.desktopBridge.exports.open(completed.id).catch(error=>setStatus(`无法打开文件夹：${error.message}`))}>打开文件夹</button></div>}
    </footer>
  </section></WorkflowModal>
}
