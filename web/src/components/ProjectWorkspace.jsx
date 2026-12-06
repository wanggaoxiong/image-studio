import {countInterrupted} from '../recoverySummary.mjs'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import App from '../App.jsx'
import ToolbarMenu from './workflow/ToolbarMenu.jsx'
import WorkflowModal from './workflow/WorkflowModal.jsx'
import ProjectManager from './workflow/ProjectManager.jsx'
import BuildVersionDialog from './workflow/BuildVersionDialog.jsx'
import { unlockStudioAccess } from '../api.js'
import { projectStore, libraryStore, embedProjectImages } from '../projectStore.js'
import { loadHistoryEntries } from '../historyStore.js'
import { recoverWorkspace } from '../../shared/project-schema.mjs'

export default function ProjectWorkspace() {
  const [headerTarget,setHeaderTarget]=useState(null)
  const [renaming,setRenaming]=useState(false)
  const [renameDraft,setRenameDraft]=useState('')
  const [interrupted,setInterrupted]=useState(0)
  const [recoveryDetails,setRecoveryDetails]=useState(false)
  const [library,setLibrary]=useState(null)
  const [managerOpen,setManagerOpen]=useState(false)
  const [versionOpen,setVersionOpen]=useState(false)
  const [accessPrompt,setAccessPrompt]=useState('')
  const [accessDraft,setAccessDraft]=useState('')
  const [accessBusy,setAccessBusy]=useState(false)
  const [accessError,setAccessError]=useState('')
  const [ready,setReady]=useState(false)
  const operationLock=useRef(false)
  const suspendedProject=useRef(null)
  const [project, setProject] = useState(null)
  const [projects, setProjects] = useState([])
  const [name, setName] = useState('')
  const [status, setStatus] = useState('正在读取项目…')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [restored, setRestored] = useState(false)
  const latest = useRef(null)
  const writer = useRef(Promise.resolve())
  const timer = useRef(null)
  const imageCache = useRef(new Map())
  const busyRef = useRef(false)
  const save = useCallback(() => {
    clearTimeout(timer.current)
    const task = writer.current.catch(() => {}).then(async () => {
      const state = latest.current
      if (!state || suspendedProject.current===state.id || state.savedSequence === state.sequence) return
      const sequence = state.sequence
      const id = state.id
      setStatus('保存中…')
      const workspace = await embedProjectImages(state.workspace, imageCache.current)
      const result = await projectStore.save({ id, name: state.name, revision: state.revision, workspace })
      if (latest.current?.id !== id) return
      latest.current.revision = result.revision
      latest.current.savedSequence = sequence
      setStatus(latest.current.sequence === sequence ? '已保存到本机' : '有更改，等待保存')
      setError('')
      setProjects((items) => [result, ...items.filter((item) => item.id !== id)])
    }).catch((cause) => {
      setError(`项目未保存：${cause.message}`)
      setStatus('保存失败')
      throw cause
    })
    writer.current = task
    return task
  }, [])
  const apply = useCallback((record, isRestored) => {
    const workspace = recoverWorkspace(record.workspace)
    latest.current = { ...record, workspace, sequence: 0, savedSequence: -1 }
    imageCache.current.clear()
    setName(record.name)
    setProject({ ...record, workspace })
    setRestored(isRestored);setRecoveryDetails(false)
    setInterrupted(countInterrupted(workspace))
    setStatus('已恢复，等待保存')
    setError('')
  }, [])
  useEffect(() => {
    let ignore = false
    async function boot() {
      const catalog=await projectStore.catalog()
      if(ignore)return
      let state=catalog.library
      setProjects(catalog.projects);setLibrary(state)
      const active=catalog.projects.filter(item=>!item.deletedAt)
      if(active.length){
        try{const record=await projectStore.load(active[0].id);if(!ignore)apply(record,true)}
        catch(cause){if(!ignore)setError(`上次项目未能恢复：${cause.message} 可从列表打开其他项目；原文件未覆盖。`)}
      }
      else if(!state.initialized && !catalog.projects.length){
        const history=await loadHistoryEntries()
        if(history.length){
          const record={id:crypto.randomUUID(),name:'原有历史',revision:0,workspace:{schemaVersion:1,history}}
          const saved=await projectStore.save(record)
          if(!ignore){apply({...record,revision:saved.revision},true);setProjects([saved])}
        }
      }
      if(!state.initialized)state=await libraryStore.update({type:'initialize'})
      if(!ignore){setLibrary(state);setReady(true);if(!active.length)setStatus('请选择或新建项目')}

    }
    boot().catch((cause) => { if (!ignore) { setError(`无法恢复项目：${cause.message}`); setStatus('恢复失败，未覆盖原文件') } })
    return () => { ignore = true; clearTimeout(timer.current) }
  }, [apply])

  const changed = useCallback((workspace) => {
    if (!latest.current || suspendedProject.current===latest.current.id) return
    latest.current = { ...latest.current, workspace, sequence: latest.current.sequence + 1 }
    setStatus('有更改，等待保存')
    setInterrupted(countInterrupted(workspace))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { save().catch(() => {}) }, 500)
  }, [save])
  const checkpoint = useCallback(async (workspace) => {
    changed(workspace)
    await save()
  }, [changed, save])
  const onBusy = useCallback((value) => { busyRef.current = value; setBusy(value);window.desktopBridge?.projects?.setBusy(value).catch(cause=>setError(cause.message)) }, [])

  async function switchProject(id) {
    if (busyRef.current || operationLock.current) return
    operationLock.current=true
    setSwitching(true)
    try {
      await save()
      const record = id ? await projectStore.load(id) : { id: crypto.randomUUID(), name: '未命名项目', revision: 0, workspace: { schemaVersion: 1 } }
      if(record.deletedAt)throw new Error('项目已删除，请先在管理项目中恢复。')
      apply(record, Boolean(id));setManagerOpen(false)
    } catch (cause) { setError(`未切换项目：${cause.message}`) }
    finally { operationLock.current=false;setSwitching(false) }
  }
  const updateTemplates=useCallback(async command=>{
    const state=await libraryStore.update(command);setLibrary(state);return state.templates
  },[])
  async function refreshProjects(){
    try{setProjects(await projectStore.list({includeBytes:true}));setError('')}catch(cause){setError(cause.message)}
  }
  async function openManager(){
    if(busyRef.current || operationLock.current)return
    operationLock.current=true;setSwitching(true)
    try{await save();setProjects(await projectStore.list({includeBytes:true}));setManagerOpen(true);setError('')}
    catch(cause){setError(cause.message)}finally{operationLock.current=false;setSwitching(false)}
  }
  async function manageProject(item,action,fields={}){
    if(busyRef.current || operationLock.current)return false
    operationLock.current=true;setSwitching(true);setError('')
    try{
      clearTimeout(timer.current);await save();await save()
      const current=latest.current?.id===item.id
      const revision=current?latest.current.revision:item.revision
      if(current)suspendedProject.current=item.id
      const result=await projectStore.mutate({id:item.id,revision,action,...fields})
      if(current && action==='trash'){
        // Detach autosave before publishing the empty workspace. No new project is created.
        clearTimeout(timer.current);latest.current=null;setProject(null);setName('');setRestored(false);imageCache.current.clear();setStatus('项目已移入最近删除')
      }else if(current && action==='rename'){
        latest.current={...latest.current,name:result.name,revision:result.revision};setName(result.name);setProject(value=>({...value,name:result.name,revision:result.revision}))
      }
      setProjects(await projectStore.list({includeBytes:true}));setLibrary(await libraryStore.read());return true
    }catch(cause){setError(`项目操作失败：${cause.message}`);return false}
    finally{suspendedProject.current=null;operationLock.current=false;setSwitching(false)}
  }
  const prepareClose = useCallback(async () => {
    if (busyRef.current && !window.confirm('任务仍在处理中。退出会中断本地等待，云端可能继续处理或计费。保存项目并退出？')) return false
    try {
      await save()
      // Capture changes that arrived while the first write was awaiting disk.
      await save()
      return true
    } catch { return false }
  }, [save])
  useEffect(() => {
    const off = window.desktopBridge?.projects?.onBeforeClose(prepareClose)
    const beforeUnload = (event) => {
      if (busyRef.current || (latest.current && latest.current.sequence !== latest.current.savedSequence)) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    if (!off) window.addEventListener('beforeunload', beforeUnload)
    const shortcut = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault(); save().catch(() => {})
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => { off?.(); window.removeEventListener('beforeunload', beforeUnload); window.removeEventListener('keydown', shortcut) }
  }, [prepareClose, save])

  useEffect(()=>{
    const onRequired=event=>{setAccessPrompt(event.detail?.message || '请输入访问口令以解锁 Web 工作台');setAccessError('')}
    const onUnlocked=()=>{setAccessPrompt('');setAccessDraft('');setAccessError('')}
    window.addEventListener('studio:access-required',onRequired)
    window.addEventListener('studio:access-unlocked',onUnlocked)
    return()=>{window.removeEventListener('studio:access-required',onRequired);window.removeEventListener('studio:access-unlocked',onUnlocked)}
  },[])
  async function submitAccess(event){
    event.preventDefault();if(!accessDraft.trim() || accessBusy)return
    setAccessBusy(true);setAccessError('')
    try{await unlockStudioAccess(accessDraft)}
    catch(cause){setAccessError(cause.message || '访问口令验证失败')}
    finally{setAccessBusy(false)}
  }
  useEffect(()=>{
    if(!restored || interrupted)return
    const timer=setTimeout(()=>setRestored(false),4500)
    return()=>clearTimeout(timer)
  },[restored,interrupted,project?.id])
  async function renameCurrent(){
    const value=renameDraft.trim();if(!value || !latest.current)return
    latest.current.name=value;setName(value);changed(latest.current.workspace)
    try{await save();setRenaming(false)}catch{/* Preserve the draft and persistent save error. */}
  }
  return (
    <div className="project-workspace">
      <header className="project-bar studio-appbar" aria-label="项目管理">
        <div className="compact-brand" aria-label="Image Studio"><span aria-hidden="true">▧</span> Image Studio</div>
        <ToolbarMenu ariaLabel="项目菜单" align="left" className="project-switcher" disabled={!ready || switching} label={<><span className="project-current-name" title={name || '选择项目'}>{project?name || '未命名项目':'选择项目'}</span><span aria-hidden="true">⌄</span></>}>
          {close=><><span className="popover-heading">项目</span><label className="popover-field">切换项目<select aria-label="打开项目" value={project?.id || ''} disabled={!ready || busy || switching} onChange={event=>{close();switchProject(event.target.value)}}><option value="" disabled>打开项目…</option>{project && !projects.some(item=>item.id===project.id) && <option value={project.id}>{name || '未命名项目'}</option>}{projects.filter(item=>!item.deletedAt).map(item=><option key={item.id} value={item.id}>{item.name} · {item.assetCount || 0} 素材 / {item.resultCount || 0} 结果</option>)}</select></label>
          <button aria-label="保存项目" disabled={!project || switching} onClick={()=>{close();save().catch(()=>{})}}>保存项目 <kbd>⌘S</kbd></button>
          <button disabled={!project || switching} onClick={()=>{close();setRenameDraft(name);setRenaming(true)}}>重命名项目</button>
          <div className="popover-divider"/><button disabled={!ready || busy || switching} onClick={()=>{close();switchProject('')}}>新建项目</button><button disabled={!ready || busy || switching} onClick={()=>{close();openManager()}}>管理项目</button>
          <div className="popover-divider"/><button onClick={()=>{close();setVersionOpen(true)}}>版本与构建</button></>}
        </ToolbarMenu>
        <span className={error?'project-save-error compact-save':'project-save-status compact-save'} role="status" title={error || status}>{error?'保存 / 项目操作异常':status==='已保存到本机'?'✓ 已保存':status==='有更改，等待保存'?'待保存':status}</span>
        {interrupted>0?<button className="recovery-chip" aria-expanded={recoveryDetails} onClick={()=>setRecoveryDetails(value=>!value)}>有 {interrupted} 个中断任务 · 查看</button>:restored?<span className="recovery-toast" role="status">已恢复上次工作</span>:null}
        <div className="appbar-right" ref={setHeaderTarget}/>
      </header>
      {error && <div className="project-error-banner" role="alert"><span>{error}</span><button onClick={()=>save().catch(()=>{})} disabled={!project || switching}>重试保存</button></div>}
      {interrupted>0 && recoveryDetails && <div className="project-recovery-details"><strong>上次任务未收到完整结果</strong><p>成功结果已保留，不会自动重新发起请求。请在主体清单或队列查看中断项，确认后手动继续。云端可能仍已处理或计费。</p><button onClick={()=>setRecoveryDetails(false)}>收起说明</button></div>}
      {renaming && <WorkflowModal label="重命名项目" onClose={()=>setRenaming(false)}><section className="workflow-dialog rename-dialog"><header><h2>重命名项目</h2><button onClick={()=>setRenaming(false)}>取消重命名</button></header><form onSubmit={event=>{event.preventDefault();renameCurrent()}}><label>项目名称<input aria-label="项目名称" autoFocus maxLength={80} value={renameDraft} onChange={event=>setRenameDraft(event.target.value)}/></label><button className="primary-btn" disabled={!renameDraft.trim()} type="submit">保存名称</button></form></section></WorkflowModal>}
      {project ? <div className={switching ? 'project-content switching' : 'project-content'}>
        <App headerTarget={headerTarget} templates={library?.templates || []} onTemplateCommand={updateTemplates} projectName={name} key={project.id} initialWorkspace={project.workspace} onWorkspaceChange={changed} onCheckpoint={checkpoint} onBusyChange={onBusy} />
      </div> : <div className="project-home"><h1>Image Studio</h1><p>{ready?'选择一个项目继续，或创建新项目。我的模板可在所有项目中使用。':'正在读取本机项目与模板…'}</p>{error && <p className="project-save-error">{error}</p>}{ready?<><div className="workflow-toolbar"><button className="primary-btn" onClick={()=>switchProject('')} disabled={switching}>新建项目开始</button><button onClick={openManager} disabled={switching}>查看所有项目 / 最近删除</button><button onClick={()=>setVersionOpen(true)}>版本与构建</button></div><div className="project-list">{projects.filter(item=>!item.deletedAt).map(item=><article key={item.id}><strong>{item.name}</strong><button disabled={switching} onClick={()=>switchProject(item.id)}>继续此项目</button></article>)}</div></>:error && <button onClick={()=>location.reload()}>重新读取</button>}</div>}
      {managerOpen && <ProjectManager items={projects} currentId={project?.id} busy={busy || switching} error={error} onOpen={switchProject} onAction={manageProject} onRefresh={refreshProjects} onClose={()=>{if(!switching)setManagerOpen(false)}}/>}
      {versionOpen && <BuildVersionDialog onClose={()=>setVersionOpen(false)}/>}
      {accessPrompt && <WorkflowModal label="解锁 Web 工作台" busy={accessBusy} onClose={()=>{}}><section className="workflow-dialog rename-dialog"><header><div><h2>解锁 Image Studio</h2><p>{accessPrompt}</p></div></header><form onSubmit={submitAccess}><label>访问口令<input aria-label="访问口令" autoFocus autoComplete="off" data-1p-ignore="true" data-lpignore="true" className="masked-secret-input" value={accessDraft} onChange={event=>setAccessDraft(event.target.value)} placeholder="输入访问口令"/></label>{accessError && <p className="project-save-error" role="alert">{accessError}</p>}<button className="primary-btn" disabled={!accessDraft.trim() || accessBusy} type="submit">{accessBusy?'正在验证…':'验证并进入工作台'}</button></form></section></WorkflowModal>}

    </div>
  )
}
