import React,{useEffect,useRef,useState} from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import {drawnRegion} from '../../../shared/subject-regions.mjs'
import {selectFailedSubjects,selectUnfinishedSubjects,subjectStatusLabels} from '../../subjectTasks.mjs'
const clamp=(n,min=0,max=1)=>Math.min(max,Math.max(min,n))

export default function SubjectRegionEditor({imageUrl,regions,onChange,onDetect,detecting,outcomes={},busy=false,focused,onFocus,onEditStart,onEditEnd,inventory}) {
  const stage=useRef(null),viewport=useRef(null),interaction=useRef(null),latest=useRef(regions)
  latest.current=regions
  const [ratio,setRatio]=useState(1),[expanded,setExpanded]=useState(false),[zoom,setZoom]=useState(100),[drawing,setDrawing]=useState(false),[draft,setDraft]=useState(null),[solo,setSolo]=useState(false)
  const [viewportSize,setViewportSize]=useState({width:800,height:500})
  useEffect(()=>{if(!expanded||!viewport.current)return;const observer=new ResizeObserver(([entry])=>setViewportSize({width:entry.contentRect.width,height:entry.contentRect.height}));observer.observe(viewport.current);return()=>observer.disconnect()},[expanded])
  useEffect(()=>{let alive=true;const image=new Image();image.onload=()=>{if(alive)setRatio(image.naturalWidth/image.naturalHeight)};image.src=imageUrl;return()=>{alive=false}},[imageUrl])
  useEffect(()=>{setDrawing(false);setDraft(null);setSolo(false);setZoom(100)},[imageUrl])
  const point=e=>{const r=stage.current.getBoundingClientRect();return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)}}
  const nextRegion=box=>({...box,id:crypto.randomUUID(),label:Math.max(0,...latest.current.map(r=>r.label||0))+1,selected:true,instruction:''})
  const begin=(e,region,mode)=>{
    if(busy||detecting||e.button!==0)return
    if(drawing && region)return
    if(region)onFocus?.(region.id)
    if(!region&&!drawing)return
    e.preventDefault();e.stopPropagation()
    if(region)onEditStart?.()
    interaction.current={mode:region?mode:'draw',start:point(e),original:region?{...region}:null,id:region?.id,pointerId:e.pointerId}
    stage.current.setPointerCapture(e.pointerId)
  }
  const move=e=>{
    const state=interaction.current;if(!state)return
    const p=point(e)
    if(state.mode==='draw'){setDraft(drawnRegion(state.start,p));return}
    const dx=p.x-state.start.x,dy=p.y-state.start.y,r=state.original
    onChange(latest.current.map(item=>item.id!==state.id?item:{...r,...(state.mode==='resize'?{w:clamp(r.w+dx,.005,1-r.x),h:clamp(r.h+dy,.005,1-r.y)}:{x:clamp(r.x+dx,0,1-r.w),y:clamp(r.y+dy,0,1-r.h)})}))
  }
  const finish=(e,cancel=false)=>{
    const state=interaction.current;if(!state)return
    if(state.mode==='draw'){
      const box=drawnRegion(state.start,point(e))
      if(!cancel&&box.w>=.005&&box.h>=.005){const r=nextRegion(box);onChange([...latest.current,r]);onFocus?.(r.id);setDrawing(false)}
    }else{
      if(cancel)onChange(latest.current.map(r=>r.id===state.id?state.original:r))
      onEditEnd?.()
    }
    interaction.current=null;setDraft(null)
    if(stage.current?.hasPointerCapture(state.pointerId))stage.current.releasePointerCapture(state.pointerId)
  }
  const close=()=>{
    const state=interaction.current
    if(state){
      if(state.mode!=='draw'){onChange(latest.current.map(r=>r.id===state.id?state.original:r));onEditEnd?.()}
      if(stage.current?.hasPointerCapture(state.pointerId))stage.current.releasePointerCapture(state.pointerId)
      interaction.current=null
    }
    setExpanded(false);setZoom(100);setDrawing(false);setDraft(null)
  }
  const controls=<div className="region-controls">
    <button disabled={busy||detecting} onClick={()=>{const r=nextRegion({x:.35,y:.35,w:.3,h:.3});onChange([...regions,r]);onFocus?.(r.id)}}>手动添加</button>
    <button aria-pressed={drawing} disabled={busy||detecting} onClick={()=>setDrawing(!drawing)}>{drawing?'取消框选':'拖拽框选'}</button>
    {!expanded?<button onClick={()=>setExpanded(true)}>放大编辑</button>:<label>缩放<select aria-label="选区画布缩放" value={zoom} onChange={e=>setZoom(Number(e.target.value))}>{[100,150,200,300].map(n=><option key={n} value={n}>{n===100?'适合窗口':`${n}%`}</option>)}</select></label>}
    <label className="region-solo"><input type="checkbox" checked={solo} onChange={e=>{if(!focused&&regions[0])onFocus?.(regions[0].id);setSolo(e.target.checked)}}/>只显示当前选区</label>
    {expanded&&<label>当前选区<select aria-label="当前选区" value={focused||''} onChange={e=>onFocus?.(e.target.value)}><option value="">请选择</option>{regions.map(r=><option key={r.id} value={r.id}>主体 {r.label}{r.name?` · ${r.name}`:''}</option>)}</select></label>}
  </div>
  const canvas=<div ref={viewport} className={`region-viewport ${expanded?'expanded':''}`}><div className="region-canvas-sizer" style={expanded?{width:Math.max(20,Math.min(viewportSize.width,viewportSize.height*ratio)-4)*zoom/100}:{width:'100%',maxWidth:`${330*ratio}px`}}><div ref={stage} className={`subject-stage ${drawing?'drawing':''}`} style={{aspectRatio:ratio,maxHeight:'none'}} onPointerDown={e=>begin(e,null,'draw')} onPointerMove={move} onPointerUp={e=>finish(e)} onPointerCancel={e=>finish(e,true)}>
    <img alt="多主体识别" src={imageUrl} draggable={false}/>
    {regions.filter(r=>!solo||r.id===focused).map(r=><div key={r.id} data-region-id={r.id} className={`subject-box ${focused===r.id?'focused':''} ${r.selected===false?'disabled':''} status-${outcomes[r.id]?.status||'unprocessed'}`} title={`主体 ${r.label} · ${r.name||subjectStatusLabels[outcomes[r.id]?.status]||'未处理'}`} onPointerDown={e=>begin(e,r,'move')} style={{left:`${r.x*100}%`,top:`${r.y*100}%`,width:`${r.w*100}%`,height:`${r.h*100}%`}}>
      <span>{r.label}{outcomes[r.id]?.status==='failed'?' 失败':outcomes[r.id]?.status==='succeeded'?' ✓':''}</span>
      <button disabled={busy||detecting} aria-label={`删除主体 ${r.label}`} onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();onChange(regions.filter(item=>item.id!==r.id))}}>×</button>
      <i role="button" aria-label={`调整主体 ${r.label} 大小`} onPointerDown={e=>begin(e,r,'resize')}/>
    </div>)}
    {draft&&<div className="subject-box region-draft" style={{left:`${draft.x*100}%`,top:`${draft.y*100}%`,width:`${draft.w*100}%`,height:`${draft.h*100}%`}}/>}
  </div></div></div>
  const failures=regions.filter(r=>['failed','interrupted'].includes(outcomes[r.id]?.status)),interrupted=failures.some(r=>outcomes[r.id]?.status==='interrupted')
  return <div className="subject-editor"><div className="subject-toolbar"><div><strong>主体选区</strong><span>矩形框选不是图层分离。框内其他物体、文字也会进入输入图。</span></div><button className="toolbar-link" disabled={busy||detecting} onClick={onDetect}>{detecting?'识别中...':'重新识别'}</button></div>
    {expanded?<WorkflowModal label="放大编辑主体选区" onClose={close}><section className="workflow-dialog region-dialog"><header><h2>精确框选 · 矩形区域</h2><button onClick={close}>完成选区编辑</button></header>{controls}<small>拖拽框选建立新区域；移动选框或拖动右下角调整大小。放大后使用滚动条移动画布，重叠区域可从下拉列表选择。关闭后可撤销画布编辑。</small>{canvas}</section></WorkflowModal>:<>{controls}{canvas}</>}
    {drawing&&!expanded&&<small className="workflow-muted">在画布上拖拽创建矩形；也可以先放大编辑。</small>}
    {inventory}
    <div className="subject-summary">已选择 {regions.filter(r=>r.selected!==false).length} / {regions.length} 个主体，每个主体固定输出 1 张。</div>
    {!!failures.length&&<div className="subject-failures" aria-label="失败主体"><div className="subject-retry-actions"><strong>{interrupted?'失败 / 中断主体':'失败主体'}：{failures.map(r=>r.label).join('、')}</strong><button className="secondary-btn slim" disabled={busy||detecting} onClick={()=>onChange(interrupted?selectUnfinishedSubjects(regions,outcomes):selectFailedSubjects(regions,outcomes))}>{interrupted?'选择失败 / 中断主体':'仅选择失败主体'}</button></div><span>选择后手动重试，使用当前参数。中断请求可能已处理或计费。</span><details><summary>查看失败原因（{failures.length}）</summary><ul>{failures.map(r=><li key={r.id}>主体 {r.label}：{outcomes[r.id].error}</li>)}</ul></details></div>}
  </div>
}
