import WorkflowModal from './WorkflowModal.jsx'
import React,{useState} from 'react'
import {getEntryLifecycleState} from '../../../shared/version-lifecycle.mjs'

export default function VersionPanel({history,trash,activeId,onSelect,onBranch,onTrash,onRestore,onRename,onToggleStar,onArchiveIntermediates,onClose,busy}) {
  const [tab,setTab]=useState('versions'),[details,setDetails]=useState(null)
  const starredList=history.filter(x=>getEntryLifecycleState(x)==='starred')
  const list=tab==='trash'?trash:tab==='starred'?starredList:history
  const byId=new Map([...trash,...history].map(x=>[x.id,x]))
  const lineage=item=>{const parents=[],seen=new Set([item.id]);let parent=item.parentResultId;while(parent && !seen.has(parent)){seen.add(parent);const entry=byId.get(parent);parents.unshift(entry?.versionName || entry?.subjectName || entry?.filename || '早期版本');parent=entry?.parentResultId}return parents}
  return <WorkflowModal label="版本与最近删除" onClose={onClose}><section className="workflow-dialog"><header><div><h2>版本演进与生命周期管理</h2><p>星标定稿永久保护不被清空或归档；中间探索过程支持一键瘦身归档释放内存，随时可从任意节点继续分叉。</p></div><button onClick={onClose} autoFocus>关闭版本</button></header>
    <div className="workflow-toolbar">
      <button aria-pressed={tab==='versions'} onClick={()=>setTab('versions')}>全部版本（{history.length}）</button>
      <button aria-pressed={tab==='starred'} onClick={()=>setTab('starred')}>★ 星标定稿（{starredList.length}）</button>
      <button aria-pressed={tab==='trash'} onClick={()=>setTab('trash')}>最近删除（{trash.length}）</button>
      {onArchiveIntermediates && history.length>1 && tab!=='trash' && <button disabled={busy} onClick={onArchiveIntermediates}>一键瘦身归档中间过程</button>}
    </div>
    <div className="version-list">{list.map(item=>{const state=getEntryLifecycleState(item);return <article key={item.id} className={activeId===item.id?'selected':''}><img src={item.afterUrl} alt={item.filename}/><div><small>{lineage(item).length?`${lineage(item).join(' → ')} → 当前版`:'原图/初稿 → 首次结果'}{state==='archived'?' · 已冷存归档':state==='starred'?' · ★ 定稿保护':''}{item.parentResultId && trash.some(x=>x.id===item.parentResultId)?'（父版本在最近删除）':''}</small><strong>{item.subjectLabel} {item.subjectName || item.filename}</strong><input aria-label={`版本名称 ${item.id}`} value={item.versionName || ''} placeholder="命名此版本，如：v1 初稿 / 改书名层 / 客户定稿" disabled={busy || tab==='trash'} maxLength={80} onChange={e=>onRename(item.id,e.target.value)}/><span>{new Date(item.createdAt).toLocaleString()}{item.attemptId?' · 幂等记录':''}</span><div className="workflow-toolbar">{tab==='trash'?<button disabled={busy} onClick={()=>onRestore(item.id)}>恢复结果</button>:<><button onClick={()=>onSelect(item)}>返回此版</button>{onToggleStar && <button disabled={busy} aria-pressed={state==='starred'} onClick={()=>onToggleStar(item.id)}>{state==='starred'?'★ 已设为定稿':'☆ 设为星标定稿'}</button>}<button disabled={busy} onClick={()=>onBranch(item)}>从此版继续分支</button><button disabled={busy || state==='starred'} title={state==='starred'?'星标定稿受保护，请先取消星标再删除':undefined} onClick={()=>onTrash(item.id)}>移入最近删除</button></>}<button onClick={()=>setDetails(details===item.id?null:item.id)}>提示词与参数</button></div>{details===item.id && <div className="version-details"><p>{item.prompt || '无提示词记录'}</p><pre>{JSON.stringify(item.parameters || {background:item.background,note:'旧版本未记录完整参数'},null,2)}</pre></div>}</div></article>})}{!list.length && <p>暂无记录。星标定稿永久保护，最近删除可随时恢复。</p>}</div>
  </section></WorkflowModal>
}
