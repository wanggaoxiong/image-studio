import React,{useEffect,useState} from 'react'
import {subjectStatusLabels} from '../../subjectTasks.mjs'
export default function QueuePanel({run,regions,running,control,state,onRetry}) {
  const [now,setNow]=useState(Date.now())
  useEffect(()=>{if(!running)return;const id=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(id)},[running])
  if(!run)return null
  const items=Object.entries(run.outcomes || {})
  const hasAttention=items.some(([,item])=>item.receipt?.partial || ['failed','interrupted','stopped'].includes(item.status))
  // Auto-hide finished single-shot clean runs so completed queue banners don't permanently consume sidebar space.
  if(!running && !hasAttention && items.length<=1)return null
  const start=run.progress?.startedAt || now,end=running?now:run.finishedAt || run.progress?.finishedAt || Math.max(start,...items.map(([,item])=>item.finishedAt || item.startedAt || start)),elapsed=Math.max(0,Math.floor((end-start)/1000))
  return <details className="queue-panel" open={running || hasAttention || undefined}><summary>任务队列 · {running?state.stopped?'正在完成已提交请求':state.paused?'后续已暂停':'正在执行':hasAttention?'存在待确认项':'批量已完成'} · {Math.floor(elapsed/60)}分{elapsed%60}秒</summary>
    {running && <div className="workflow-toolbar"><button disabled={state.stopped} onClick={()=>state.paused?control.current?.resume():control.current?.pause()}>{state.paused?'继续后续主体':'暂停后续主体'}</button><button disabled={state.stopped} onClick={()=>control.current?.stop()}>停止剩余任务</button></div>}
    <small>暂停 / 停止仅作用于尚未提交的排队项；已发出请求由幂等账本保护，不重复计费。</small>
    {items.some(([,item])=>item.status==='interrupted') && <p>请先在「系统 → 云端任务」核对结果，避免重复扣点。</p>}
    {onRetry && items.length===1 && ['failed','stopped'].includes(items[0][1].status) && !['RECONCILIATION_REQUIRED','DELIVERY_SAVE_FAILED'].includes(items[0][1].errorCode) &&
      <button type="button" onClick={onRetry}>按当前设置重试</button>}
    <ol>{items.map(([id,item])=><li key={id}><strong>{regions.find(x=>x.id===id)?.name || (typeof item.label==='number'?`主体 ${item.label}`:item.label)}</strong><span>{item.status==='running' || item.receipt?.partial ? item.stage : subjectStatusLabels[item.status]}{item.status==='running' && item.startedAt?` · ${Math.max(0,Math.floor((now-item.startedAt)/1000))}秒`:''}</span></li>)}</ol>
  </details>
}
