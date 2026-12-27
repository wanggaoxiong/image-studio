import React,{useEffect,useId,useRef,useState} from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import TemplatePanel from './TemplatePanel.jsx'
import VoiceDraftCapsule, { useVoiceDictation } from './VoiceDraftCapsule.jsx'
import { quickInspirationPresets } from '../../../shared/industry-scenes.mjs'

// One primary editing surface. Zero-CLS inline voice dictation, templates, and full-screen editor.
export default function PromptComposer({value,onChange,templates,onTemplateCommand,onApply,current,disabled,templatesDisabled}) {
  const id=useId(),editor=useRef(null),largeEditor=useRef(null)
  const [sheet,setSheet]=useState(null),[templateBusy,setTemplateBusy]=useState(false),[notice,setNotice]=useState('')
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
    const buildWith=text=>{
      if(mode==='cursor' && el && typeof el.selectionStart==='number'){
        const start=el.selectionStart,end=el.selectionEnd
        const before=snapshot.slice(0,start),after=snapshot.slice(end)
        const sepBefore=before && !/[\s，。！？,.!?\n]$/.test(before)?' ':''
        const sepAfter=after && !/^[\s，。！？,.!?\n]/.test(after)?' ':''
        return `${before}${sepBefore}${text}${sepAfter}${after}`
      }
      return snapshot.trim()?`${snapshot.replace(/\s+$/,'')}\n${text}`:text
    }
    onChange(buildWith(spoken))
    setNotice('已写入语音内容，确认无误后点击下方开始生成')
    focusEditor()
    return {
      revert: ()=>onChange(snapshot),
      replace: (polished)=>{if(polished)onChange(buildWith(polished))},
    }
  }
  const voice=useVoiceDictation({onInsert:insertVoiceDraft,disabled})
  return <section className="prompt-composer" aria-label="提示词编辑区">
    <div className="prompt-composer-heading"><label htmlFor={id}>提示词</label><div className="prompt-composer-actions">
      {value.trim() && !disabled && (
        <button type="button" className="clear-prompt-link" onClick={() => { onChange(''); focusEditor() }}>清空</button>
      )}
      <VoiceDraftCapsule voice={voice} disabled={disabled}/>
      <button type="button" aria-haspopup="dialog" aria-expanded={sheet==='templates'} disabled={templatesDisabled} onClick={()=>setSheet('templates')}>工作模板</button>
      <button type="button" aria-haspopup="dialog" aria-expanded={sheet==='editor'} onClick={()=>setSheet('editor')}>展开编辑</button>
    </div></div>
    <div className={`field prompt-field ${voice.recording?'dictating':''}`}>
      <textarea id={id} ref={editor} aria-label="提示词" rows={5} value={value} readOnly={disabled} onChange={e=>onChange(e.target.value)} placeholder={'描述【主体对象】+【场景台面/环境】+【主辅光影与色调】+【镜头景深/留白】…\n支持点击右上「语音输入」边想边说，或点击下方行业灵感一键填入。'}/>
      {voice.recording && (
        <div className="voice-inline-livebar" role="status" aria-live="polite">
          <span className="voice-live-text">
            {voice.liveText || (voice.pausing ? '保持聆听中，可继续口述…' : '请直接口述画面构想，停顿不会中断…')}
          </span>
          <div className="voice-live-btns">
            <button type="button" onClick={()=>voice.finishAndCommit('cursor')}>插入光标</button>
            <button type="button" className="voice-cancel-link" onClick={voice.cancelDictation}>取消</button>
          </div>
        </div>
      )}
    </div>
    {current?.workflow === 'generate' && (
      <div className="prompt-inspiration-strip" aria-label="大师级场景灵感快填">
        {quickInspirationPresets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            disabled={disabled}
            onClick={() => { onChange(preset.prompt); focusEditor() }}
            title="点击填入商业摄影级结构化提示词，替换【】内主体即可出片"
          >
            {preset.label}
          </button>
        ))}
      </div>
    )}
    {(disabled || voice.hint || notice || value.length > 0) && (
      <div className="prompt-composer-meta">
        <span role="status">{disabled ? '处理中 · 只读' : (voice.hint || notice || '')}</span>
        {value.length > 0 && <span aria-label="提示词字符数">{value.length.toLocaleString()} 字</span>}
      </div>
    )}
    {sheet==='templates' && <WorkflowModal label="工作模板" onClose={close} busy={templateBusy}><section className="workflow-dialog template-sheet">
      <header className="td-modal-header"><div><h2>工作模板</h2><p>选用或保存常用配方，浏览不覆盖当前提示词。</p></div><button type="button" className="td-close-btn" aria-label="关闭" disabled={templateBusy} onClick={close}>×</button></header>
      <div className="template-sheet-content"><TemplatePanel templates={templates} onCommand={onTemplateCommand} onApply={apply} current={current} disabled={templatesDisabled} onBusyChange={setTemplateBusy}/></div>
    </section></WorkflowModal>}
    {sheet==='editor' && <WorkflowModal label="展开编辑提示词" onClose={close}><section className="workflow-dialog prompt-editor-sheet">
      <header className="td-modal-header"><div><h2>编辑提示词</h2><p>实时同步至工作台，关闭不会丢失修改。</p></div><button type="button" className="td-close-btn" aria-label="关闭" onClick={close}>×</button></header>
      <textarea ref={largeEditor} aria-label="完整提示词" value={value} readOnly={disabled} onChange={e=>onChange(e.target.value)} spellCheck={false} placeholder="描述生成目标，或粘贴完整的图示、排版与修改要求。"/>
      <footer><span>{disabled?'处理中 · 只读查看':'修改同步到项目 · 不会自动发起生成'}</span><span>{value.length.toLocaleString()} 字符</span></footer>
    </section></WorkflowModal>}
  </section>
}
