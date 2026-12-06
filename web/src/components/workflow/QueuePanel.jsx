import React,{useEffect,useState} from 'react'
import {subjectStatusLabels} from '../../subjectTasks.mjs'
export default function QueuePanel({run,regions,running,control,state}) {
  const [now,setNow]=useState(Date.now())
  useEffect(()=>{if(!running)return;const id=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(id)},[running])
  if(!run)return null
  const items=Object.entries(run.outcomes || {}),start=run.progress?.startedAt || now,end=running?now:run.finishedAt || run.progress?.finishedAt || Math.max(start,...items.map(([,item])=>item.finishedAt || item.startedAt || start)),elapsed=Math.max(0,Math.floor((end-start)/1000))
  return <details className="queue-panel" open={running || undefined}><summary>任务队列 · {running?state.stopped?'正在完成已提交请求':state.paused?'后续已暂停':'正在执行':'本轮已结束'} · 已耗时 {Math.floor(elapsed/60)}分{elapsed%60}秒</summary>
    {running && <div className="workflow-toolbar"><button disabled={state.stopped} onClick={()=>state.paused?control.current?.resume():control.current?.pause()}>{state.paused?'继续后续主体':'暂停后续主体'}</button><button disabled={state.stopped} onClick={()=>control.current?.stop()}>停止剩余任务</button></div>}
    <small>本轮使用启动时的参数。暂停 / 停止只影响尚未提交的任务。当前请求继续完成；不承诺云端取消或免于计费。</small>
    <ol>{items.map(([id,item])=><li key={id}><strong>{regions.find(x=>x.id===id)?.name || (typeof item.label==='number'?`主体 ${item.label}`:item.label)}</strong><span>{item.status==='running'?item.stage:subjectStatusLabels[item.status]}{item.status==='running' && item.startedAt?` · ${Math.max(0,Math.floor((now-item.startedAt)/1000))}秒`:''}</span></li>)}</ol>
  </details>
}
