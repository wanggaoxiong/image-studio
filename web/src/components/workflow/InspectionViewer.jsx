import WorkflowModal from './WorkflowModal.jsx'
import React,{useEffect,useRef,useState} from 'react'
import {imageMetadata} from '../../imageDelivery.js'
function Metadata({source,title}) {
  const [value,setValue]=useState(null),[error,setError]=useState('')
  useEffect(()=>{let alive=true;setValue(null);setError('');if(source) imageMetadata(source).then(v=>{if(alive)setValue(v)}).catch(e=>{if(alive)setError(e.message)});return()=>{alive=false}},[source])
  return <div className="inspection-meta"><strong>{title}</strong>{value?<span>{value.width} × {value.height} px · {value.format.replace('image/','').toUpperCase()} · {(value.bytes/1024).toFixed(1)} KB · {value.alphaChannel===null?'透明通道：格式未检测':value.alphaChannel?'含透明通道':'无透明通道'} · {value.transparent?'有透明像素':'无透明像素'}</span>:<span>{error || (source?'读取实际图片信息…':'未提供原图')}</span>}</div>
}
export default function InspectionViewer({before,after,onClose}) {
  const [mode,setMode]=useState('slider'),[background,setBackground]=useState('checker'),[color,setColor]=useState('#808080'),[split,setSplit]=useState(50),[scale,setScale]=useState(1),[fit,setFit]=useState(true),[pan,setPan]=useState({x:0,y:0}),[dimensions,setDimensions]=useState(null),[viewport,setViewport]=useState({width:1,height:1})
  const stage=useRef(null),drag=useRef(null)
  useEffect(()=>{if(!stage.current)return;const observer=new ResizeObserver(entries=>setViewport({width:entries[0].contentRect.width,height:entries[0].contentRect.height}));observer.observe(stage.current);return()=>observer.disconnect()},[])
  useEffect(()=>{let alive=true;setDimensions(null);setFit(true);setPan({x:0,y:0});const load=src=>new Promise(resolve=>{if(!src)return resolve({width:0,height:0});const img=new Image();img.onload=()=>resolve({width:img.naturalWidth,height:img.naturalHeight});img.onerror=()=>resolve({width:0,height:0});img.src=src});Promise.all([load(before),load(after)]).then(([original,result])=>{if(alive)setDimensions({width:Math.max(original.width,result.width,1),height:Math.max(original.height,result.height,1),original,result})});return()=>{alive=false}},[after,before])
  const paneWidth=mode==='pair'?viewport.width/2:viewport.width
  const zoom=fit && dimensions?Math.min(paneWidth/dimensions.width,viewport.height/dimensions.height):scale
  const reset=(fitValue)=>{setFit(fitValue);setScale(1);setPan({x:0,y:0})}
  const style={width:dimensions?.width || 1,height:dimensions?.height || 1,transform:`translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) scale(${zoom})`}
  const picture=(src,alt)=>src?<img draggable="false" src={src} alt={alt} style={{...style,width:(alt==='验收原图'?dimensions?.original:dimensions?.result)?.width || 1,height:(alt==='验收原图'?dimensions?.original:dimensions?.result)?.height || 1}}/>:<span className="inspection-empty">没有原图</span>
  return <WorkflowModal label="图片验收" onClose={onClose}>
    <section className="workflow-dialog inspection-dialog"><header><div><h2>图片验收</h2><p>拖动平移，滚轮缩放 · 两图使用相同的显示画布，比例不同时留空，不拉伸。</p></div><button onClick={onClose} autoFocus>关闭验收</button></header>
      <div className="workflow-toolbar">
        <button aria-pressed={mode==='slider'} onClick={()=>{setMode('slider');reset(true)}}>滑杆对比</button><button aria-pressed={mode==='pair'} onClick={()=>{setMode('pair');reset(true)}}>同步双图</button>
        <button onClick={()=>reset(true)}>适合窗口</button><button onClick={()=>reset(false)}>100%</button><span>{Math.round(zoom*100)}%</span>
        <label>预览背景 <select value={background} onChange={e=>setBackground(e.target.value)}><option value="checker">棋盘格</option><option value="white">白色</option><option value="black">黑色</option><option value="custom">自定义</option></select></label>
        {background==='custom' && <input aria-label="自定义预览色" type="color" value={color} onChange={e=>setColor(e.target.value)}/>}
        <small>仅预览，不改变导出的透明图片</small>
      </div>
      <div ref={stage} className={`inspection-stage ${background==='checker'?'checker':''}`} style={{backgroundColor:background==='custom'?color:background==='checker'?'#eee':background}}
        onWheel={e=>{setFit(false);setScale(Math.max(.02,Math.min(16,zoom*(e.deltaY>0?.9:1.1))))}}
        onPointerDown={e=>{drag.current={x:e.clientX,y:e.clientY,pan};e.currentTarget.setPointerCapture(e.pointerId)}}
        onPointerMove={e=>{if(drag.current)setPan({x:drag.current.pan.x+e.clientX-drag.current.x,y:drag.current.pan.y+e.clientY-drag.current.y})}}
        onPointerUp={()=>{drag.current=null}} onPointerCancel={()=>{drag.current=null}}>
        {mode==='pair'?<div className="inspection-pair"><div>{picture(before,'验收原图')}<b>原图</b></div><div>{picture(after,'验收结果')}<b>结果</b></div></div>:<>
          <div className={`inspection-layer ${background==='checker'?'checker':''}`} style={{backgroundColor:background==='custom'?color:background==='checker'?'#eee':background}}>{picture(after,'验收结果')}</div><div className={`inspection-layer ${background==='checker'?'checker':''}`} style={{backgroundColor:background==='custom'?color:background==='checker'?'#eee':background,clipPath:`inset(0 ${100-split}% 0 0)`}}>{picture(before,'验收原图')}</div><div className="inspection-divider" style={{left:`${split}%`}}/><b className="inspection-label">左：原图 / 右：结果</b>
        </>}
      </div>
      {mode==='slider' && <label className="inspection-slider">原图 / 结果分界 <input aria-label="对比滑杆" type="range" min="0" max="100" value={split} onChange={e=>setSplit(Number(e.target.value))}/></label>}
      <footer><Metadata title="原图" source={before}/><Metadata title="结果" source={after}/></footer>
    </section>
  </WorkflowModal>
}
