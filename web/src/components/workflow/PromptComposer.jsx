import React,{useEffect,useId,useRef,useState} from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import TemplatePanel from './TemplatePanel.jsx'
import VoiceDraftCapsule from './VoiceDraftCapsule.jsx'

// One primary editing surface. Templates, hybrid pause-safe voice draft, and long-form editing are opt-in.
export default function PromptComposer({value,onChange,templates,onTemplateCommand,onApply,current,disabled,templatesDisabled}) {
  const id=useId(),editor=useRef(null),largeEditor=useRef(null)
  const [sheet,setSheet]=useState(null),[templateBusy,setTemplateBusy]=useState(false),[notice,setNotice]=useState('')
  // The enlarged editor edits the same value live: Escape/closing never discards text,
  // and project autosave/save-before-exit retain the normal guarantees.
  useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),5000);return()=>clearTimeout(timer)},[notice])
  useEffect(()=>{if(sheet!=='editor')return;const frame=requestAnimationFrame(()=>largeEditor.current?.focus());return()=>cancelAnimationFrame(frame)},[sheet])
  const focusEditor=()=>requestAnimationFrame(()=>{editor.current?.focus({preventScroll:true})})
  const close=()=>{if(templateBusy)return;setSheet(null);focusEditor()}
  const apply=settings=>{
    const applied=onApply(settings)
    if(applied){setSheet(null);setNotice('模板已应用，可继续编辑');focusEditor()}
    return applied
  }
  const insertVoiceDraft=(spoken,mode='append')=>{
    const snapshot=value
    const el=editor.current
    if(mode==='cursor' && el && typeof el.selectionStart==='number'){
      const start=el.selectionStart,end=el.selectionEnd
      const before=value.slice(0,start),after=value.slice(end)
      const sepBefore=before && !/[\s，。！？,.!?\n]$/.test(before)?' ':''
      const sepAfter=after && !/^[\s，。！？,.!?\n]/.test(after)?' ':''
      onChange(`${before}${sepBefore}${spoken}${sepAfter}${after}`)
    } else {
      onChange(value.trim()?`${value.replace(/\s+$/,'')}\n${spoken}`:spoken)
    }
    setNotice('已写入语音草稿，可继续编辑确认后再开始')
    focusEditor()
    return ()=>onChange(snapshot)
  }
  return <section className="prompt-composer" aria-label="提示词编辑区">
    <div className="prompt-composer-heading"><label htmlFor={id}>提示词</label><div className="prompt-composer-actions">
      <VoiceDraftCapsule disabled={disabled} onInsert={insertVoiceDraft}/>
      <button type="button" aria-haspopup="dialog" aria-expanded={sheet==='templates'} disabled={templatesDisabled} onClick={()=>setSheet('templates')}>工作模板</button>
      <button type="button" aria-haspopup="dialog" aria-expanded={sheet==='editor'} onClick={()=>setSheet('editor')}>展开编辑</button>
    </div></div>
    <div className="field prompt-field"><textarea id={id} ref={editor} aria-label="提示词" rows={7} value={value} readOnly={disabled} onChange={e=>onChange(e.target.value)} placeholder={'描述你想生成或修改的内容…\n\n支持点击语音草稿边想边说，或在图上点选 📍@位置1 配合 @参考图 指哪改哪。'}/></div>
    <div className="prompt-composer-meta"><span role="status">{disabled?'处理中 · 当前提示词只读':notice || '描述目标、保留内容与修改要求'}</span><span aria-label="提示词字符数">{value.length.toLocaleString()} 字符</span></div>
    {sheet==='templates' && <WorkflowModal label="工作模板" onClose={close} busy={templateBusy}><section className="workflow-dialog template-sheet">
      <header><div><h2>工作模板</h2><p>从已有设置开始，或保存常用设置。浏览不会改动当前提示词。</p></div><button disabled={templateBusy} onClick={close}>关闭模板</button></header>
      <div className="template-sheet-content"><TemplatePanel templates={templates} onCommand={onTemplateCommand} onApply={apply} current={current} disabled={templatesDisabled} onBusyChange={setTemplateBusy}/></div>
    </section></WorkflowModal>}
    {sheet==='editor' && <WorkflowModal label="展开编辑提示词" onClose={close}><section className="workflow-dialog prompt-editor-sheet">
      <header><div><h2>编辑提示词</h2><p>与任务中心同步，保留换行与原始文本；关闭后不会丢失修改。</p></div><button onClick={close}>完成编辑</button></header>
      <textarea ref={largeEditor} aria-label="完整提示词" value={value} readOnly={disabled} onChange={e=>onChange(e.target.value)} spellCheck={false} placeholder="描述生成目标，或粘贴完整的图示、排版与修改要求。"/>
      <footer><span>{disabled?'处理中 · 只读查看':'修改同步到项目 · 不会自动发起生成'}</span><span>{value.length.toLocaleString()} 字符</span></footer>
    </section></WorkflowModal>}
  </section>
}
