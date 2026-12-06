import WorkflowModal from './WorkflowModal.jsx'
import React,{useEffect,useMemo,useState} from 'react'
import JSZip from 'jszip'
import DeliverySettings from './DeliverySettings.jsx'
import {exportName,latestSubjectResults,validateDelivery,resultSource} from '../../workflow.mjs'
import {exportSettings,cleanExportRecord} from '../../../shared/export-settings.mjs'
import {renderDelivery,saveBlob,alphaBounds,imageExtension} from '../../imageDelivery.js'

function DeliveryPreview({item,delivery}) {
  const source=resultSource(item),[preview,setPreview]=useState(null)
  useEffect(()=>{
    if(!source)return
    let alive=true,url
    const timer=setTimeout(()=>renderDelivery(source,delivery).then(async rendered=>{
      const extension=await imageExtension(rendered.blob)
      if(!alive)return
      url=URL.createObjectURL(rendered.blob)
      setPreview({source,delivery,url,width:rendered.width,height:rendered.height,extension,scale:rendered.scale})
    }).catch(error=>{if(alive)setPreview({source,delivery,error:error.message})}),180)
    return()=>{alive=false;clearTimeout(timer);if(url)URL.revokeObjectURL(url)}
  },[source,delivery])
  const current=preview?.source===source&&preview?.delivery===delivery?preview:null
  return <section className="export-preview" aria-label="交付预览"><div className="export-preview-image checker">{current?.url?<img src={current.url} alt="交付预览图"/>:<span role="status">{!source?'选择一张结果预览':current?.error?`预览失败：${current.error}`:'正在生成本地预览…'}</span>}</div>
    <small role="status">{current?.url?`${delivery.enabled?'交付副本':'原始文件'} · ${current.width} × ${current.height} px · ${current.extension.toUpperCase()}`:'预览不发送模型请求'}{current?.scale>1?` · 放大 ${current.scale.toFixed(2)} 倍，不增加真实细节`:''}</small>
  </section>
}

export default function ExportDialog({history,active,projectName,preset,preferences,onPreferencesChange,onBusyChange,onClose}) {
  const native=Boolean(window.desktopBridge?.exports)
  const settings=useMemo(()=>exportSettings(preferences,native),[preferences,native])
  const {delivery,template,manifest,destination}=settings
  const update=patch=>onPreferencesChange({...settings,...patch})
  const [selection,setSelection]=useState(new Set(active?[active.id]:[])),[previewId,setPreviewId]=useState(active?.id || ''),[allAttempts,setAllAttempts]=useState(false)
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[completed,setCompleted]=useState(null)
  const visible=allAttempts?history:latestSubjectResults(history)
  // An explicitly active older result stays selectable; do not silently export a hidden item.
  const items=active&&!visible.some(x=>x.id===active.id)?[active,...visible]:visible
  const preview=history.find(x=>x.id===previewId&&selection.has(x.id)) || history.find(x=>selection.has(x.id))
  const run=async()=>{
    let session,filesWritten=0
    setBusy(true);onBusyChange?.(true);setStatus('准备导出…');setCompleted(null)
    try {
      if(delivery.enabled)validateDelivery(delivery)
      const chosen=history.filter(item=>selection.has(item.id));if(!chosen.length)throw new Error('请选择至少一张结果。')
      if(destination==='files'){
        session=await window.desktopBridge.exports.begin(projectName)
        if(session.canceled){setStatus('已取消选择保存位置，未写入文件。');return}
      }
      const zip=destination==='zip'?new JSZip():null,used=new Set(),records=[]
      for(const [index,item] of chosen.entries()){
        setStatus(`${delivery.enabled?'排版':'读取原始文件'} ${index+1}/${chosen.length}…`)
        const rendered=await renderDelivery(resultSource(item),delivery),blob=rendered.blob
        const extension=await imageExtension(blob)
        const transparency=alphaBounds(rendered.canvas.getContext('2d'),rendered.width,rendered.height).transparent
        const filename=exportName(template,{...item,background:transparency?'transparent':'opaque'},projectName,index,used,extension)
        if(zip)zip.file(filename,blob)
        else await window.desktopBridge.exports.write(session.id,filename,new Uint8Array(await blob.arrayBuffer()))
        filesWritten++
        records.push(cleanExportRecord({filename,resultId:item.id,taskGroupId:item.taskGroupId,subjectId:item.subjectId,subjectNumber:item.subjectNumber,subjectName:item.subjectName,parentResultId:item.parentResultId,attemptId:item.attemptId,prompt:item.prompt,revisedPrompt:item.revisedPrompt,parameters:item.parameters || {background:item.background},delivery:delivery.enabled?{...rendered.options}:{enabled:false},containsTransparentPixels:transparency,width:rendered.width,height:rendered.height,format:extension,bytes:blob.size,createdAt:item.createdAt}))
      }
      if(manifest){
        const text=JSON.stringify({schemaVersion:1,project:projectName,exportedAt:new Date().toISOString(),note:'用于追溯参数；生成具有随机性，不保证像素级复现。未排版时保留原始图片编码。',items:records},null,2)
        if(zip)zip.file('参数清单.json',text)
        else await window.desktopBridge.exports.write(session.id,'参数清单.json',new TextEncoder().encode(text))
      }
      if(zip){setStatus('正在打包 ZIP…');saveBlob(await zip.generateAsync({type:'blob'}),'Image-Studio-交付.zip');setStatus(`已准备 ${chosen.length} 张图片${manifest?'和参数清单':''}的 ZIP，并发起下载；请确认系统下载结果。`)}
      else {
        const result=await window.desktopBridge.exports.finish(session.id,false)
        setCompleted({...result,id:session.id});setStatus(`已保存 ${chosen.length} 张图片${manifest?'和参数清单':''}。原始结果未修改。`)
      }
    } catch(error) {
      if(session?.id){
        try{const result=await window.desktopBridge.exports.finish(session.id,true);setCompleted({...result,id:session.id})}catch{}
        setStatus(`导出未完成：${error.message}。已写入 ${filesWritten} 张图片；请检查本次文件夹，不要当作完整交付。`)
      }else setStatus(`导出失败：${error.message}`)
    } finally {setBusy(false);onBusyChange?.(false)}
  }
  return <WorkflowModal label="交付导出" onClose={onClose} busy={busy}><section className="workflow-dialog export-dialog">
    <header><div><h2>交付导出 <small>已选 {selection.size} 张</small></h2><p>选择结果 → 可选排版 → 保存。默认保留原文件；不改写历史、不请求模型。</p></div><button disabled={busy} onClick={onClose}>关闭导出</button></header>
    <div className="export-body"><section className="export-selection" aria-label="选择交付结果">
      <div className="workflow-toolbar"><button disabled={busy} onClick={()=>{setSelection(new Set(items.map(x=>x.id)));setPreviewId(items[0]?.id)}}>全选可见结果</button><button disabled={busy || !active} onClick={()=>{const chosen=latestSubjectResults(history.filter(x=>(x.taskGroupId || x.batchId || x.id)===(active.taskGroupId || active.batchId || active.id)));setSelection(new Set(chosen.map(x=>x.id)));setPreviewId(chosen[0]?.id)}}>当前任务全部成功项</button><button disabled={busy} onClick={()=>setSelection(new Set())}>清除选择</button><label><input disabled={busy} type="checkbox" checked={allAttempts} onChange={e=>{setAllAttempts(e.target.checked);setSelection(new Set())}}/>包含旧尝试</label></div>
      <div className="export-grid">{items.map(item=><article key={item.id} className={`${selection.has(item.id)?'selected':''} ${preview?.id===item.id?'previewing':''}`}><label><input disabled={busy} type="checkbox" aria-label={`导出 ${item.subjectLabel || item.filename}`} checked={selection.has(item.id)} onChange={e=>{setSelection(current=>{const next=new Set(current);e.target.checked?next.add(item.id):next.delete(item.id);return next});if(e.target.checked)setPreviewId(item.id)}}/>选择</label><button disabled={busy} aria-label={`预览 ${item.subjectLabel || item.filename}`} onClick={()=>{setSelection(current=>new Set([...current,item.id]));setPreviewId(item.id)}}><img src={resultSource(item)} alt={item.subjectName || item.filename}/><span title={item.subjectName || item.filename}>{item.subjectLabel} {item.subjectName || item.filename}</span></button></article>)}</div>
    </section><section className="export-options" aria-label="交付设置与预览">
      <DeliveryPreview item={preview} delivery={delivery}/>
      {preset?.enabled&&<div className="export-preset"><small>模板或旧项目含交付预设；不会自动替换上次导出设置。</small><button disabled={busy} onClick={()=>update({delivery:{...preset}})}>应用交付预设</button></div>}
      <DeliverySettings value={delivery} onChange={value=>update({delivery:value})} disabled={busy}/>
      <label className="export-template">文件名规则<input aria-label="导出文件名规则" maxLength={240} value={template} disabled={busy} onChange={e=>update({template:e.target.value})}/><small>可用：{'{项目名} {主体} {名称} {背景} {序号}'} · 同名自动编号。未排版保留 PNG/JPEG/WebP/GIF/AVIF 原编码，排版后输出 PNG；原动图按原文件保存，排版只导出当前静态帧。</small></label>
    </section></div>
    <footer className="export-footer"><div className="export-footer-actions"><label>保存方式<select aria-label="导出保存方式" disabled={busy} value={destination} onChange={e=>update({destination:e.target.value})}><option value="files" disabled={!native}>保存为文件（图片及清单）</option><option value="zip">打包为 ZIP</option></select></label><label><input type="checkbox" checked={manifest} disabled={busy} onChange={e=>update({manifest:e.target.checked})}/>附带参数清单（无密钥）</label><button className="primary-btn" disabled={busy || !selection.size} onClick={run}>{busy?'正在导出…':`导出 ${selection.size} 项`}</button></div>
      <small>{destination==='files'?'选择一次保存位置，自动新建本次导出文件夹，不覆盖已有文件。':'打包选中图片及可选清单。'}{!native?' 浏览器模式仅提供 ZIP；保存为文件请使用桌面应用。':''}</small>
      {status&&<p role="status">{status}</p>}{completed&&<div className="export-location"><span>{completed.directory}</span><button onClick={()=>window.desktopBridge.exports.open(completed.id).catch(error=>setStatus(`无法打开文件夹：${error.message}`))}>打开文件夹</button></div>}
    </footer>
  </section></WorkflowModal>
}
