import React,{useEffect,useRef,useState} from 'react'
import {subjectStatusLabels} from '../../subjectTasks.mjs'
import SubjectThumbnail from './SubjectThumbnail.jsx'
import WorkflowModal from './WorkflowModal.jsx'
export default function SubjectInventory({regions,outcomes,imageUrl,onChange,focused,onFocus,onView,onDownload,onRetry,results,busy,quoteFor}) {
  const [filter,setFilter]=useState('all'),[reason,setReason]=useState(null), rows=useRef(new Map()),scroll=useRef(null)
  const [image,setImage]=useState(null),[preview,setPreview]=useState(null),[instructions,setInstructions]=useState(null),[imageError,setImageError]=useState('')
  useEffect(()=>{let alive=true;setImage(null);setImageError('');const img=new Image();img.onload=()=>{if(alive)setImage(img)};img.onerror=()=>{if(alive)setImageError('缩略图读取失败，请重新选择素材。')};img.src=imageUrl;return()=>{alive=false}},[imageUrl])
  useEffect(()=>{if(focused){setFilter('all');const frame=requestAnimationFrame(()=>{
    const row=rows.current.get(focused),container=scroll.current;if(!row||!container)return
    const box=row.getBoundingClientRect(),view=container.getBoundingClientRect()
    if(box.top<view.top)container.scrollTop+=box.top-view.top
    else if(box.bottom>view.bottom)container.scrollTop+=Math.min(box.bottom-view.bottom,box.top-view.top)
  });return()=>cancelAnimationFrame(frame)}},[focused])
  const shown=regions.filter(region=>{const status=outcomes[region.id]?.status;return filter==='all'||filter==='success'&&status==='succeeded'||filter==='failed'&&['failed','interrupted'].includes(status)||filter==='pending'&&(!status||['pending','stopped'].includes(status))})
  return <div className="subject-inventory"><div className="inventory-filters" role="group" aria-label="筛选主体">{[['all','全部'],['success','成功'],['failed','失败'],['pending','未处理']].map(([key,label])=><button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label}</button>)}</div>
    {imageError && <p role="alert">{imageError}</p>}
    <div className="inventory-scroll" ref={scroll}>{shown.map(region=>{const outcome=outcomes[region.id],result=results.find(item=>item.subjectId===region.id);return <article key={region.id} ref={node=>{if(node)rows.current.set(region.id,node);else rows.current.delete(region.id)}} className={`inventory-row ${focused===region.id?'focused':''}`} onClick={()=>onFocus(region.id)}>
      <div className="inventory-row-head"><input type="checkbox" disabled={busy} aria-label={`选择主体 ${region.label}`} checked={region.selected!==false} onChange={()=>onChange(regions.map(item=>item.id===region.id?{...item,selected:item.selected===false}:item))}/><strong>主体 {String(region.label).padStart(2,'0')}</strong><span className={`status-${outcome?.status}`}>{subjectStatusLabels[outcome?.status] || '未处理'}</span></div>
      <div className="inventory-body"><button className="subject-thumb checker" aria-label={`预览主体 ${region.label} 选区`} onClick={e=>{e.stopPropagation();setPreview(region.id)}}><SubjectThumbnail image={image} region={region}/></button><input aria-label={`主体 ${region.label} 名称`} placeholder="点击命名，如：挥手人物" value={region.name || ''} disabled={busy} onChange={e=>onChange(regions.map(item=>item.id===region.id?{...item,name:e.target.value.slice(0,80)}:item))}/></div>
      <button className="subject-instruction-toggle" onClick={()=>setInstructions(instructions===region.id?null:region.id)}>{region.instruction?'编辑独立处理说明':'添加独立处理说明'}</button>
      {instructions===region.id && <label className="subject-instruction">只用于此主体，补充全局提示词<textarea aria-label={`主体 ${region.label} 处理说明`} maxLength={2000} value={region.instruction || ''} disabled={busy} placeholder="例如：只保留红色商品，移除框内其他物体和文字。" onChange={e=>onChange(regions.map(item=>item.id===region.id?{...item,instruction:e.target.value}:item))}/><small>填写后会请求模型处理，不再使用直接本地裁切。</small></label>}
      {outcome?.error && <small className="inventory-error">{outcome.error}</small>}
      <div className="inventory-actions"><button onClick={e=>{e.stopPropagation();onFocus(region.id,true)}}>定位选区</button>{outcome?.attempts?.length || outcome?.error?<button onClick={()=>setReason(reason===region.id?null:region.id)}>查看记录</button>:null}{result && <><button onClick={()=>onView(result)}>查看</button><button onClick={()=>onDownload(result)}>下载</button></>}<button disabled={busy} onClick={()=>onRetry(region.id)}>{result?'重新生成':'重试 / 处理'} {quoteFor?.(region)}</button></div>
      {reason===region.id && <div className="attempt-records">{outcome?.attempts?.length?outcome.attempts.map((attempt,index)=><p key={attempt.id}>尝试 {index+1} · {new Date(attempt.startedAt).toLocaleString()} · {subjectStatusLabels[attempt.status]}{attempt.error?`：${attempt.error}`:''}{attempt.resultIds?.map(id=>{const item=results.find(x=>x.id===id);return item?<button key={id} onClick={()=>onView(item)}>查看此版</button>:null})}</p>):<p>{outcome?.error || '尚无记录'}</p>}</div>}
    </article>})}{!shown.length && <p className="workflow-muted">没有匹配的主体。</p>}</div>
    {preview && regions.find(r=>r.id===preview) && <WorkflowModal label="主体选区预览" onClose={()=>setPreview(null)}><section className="workflow-dialog"><header><h2>完整选区预览</h2><button onClick={()=>setPreview(null)}>关闭预览</button></header><SubjectThumbnail image={image} region={regions.find(r=>r.id===preview)} large/><p>等比例显示框选区域；框内背景、文字和重叠物体都属于输入，不代表已经分离成图层。</p></section></WorkflowModal>}
  </div>
}
