import React,{useEffect,useId,useRef,useState} from 'react'
import {createPortal} from 'react-dom'

// Render outside clipped studio panels; native buttons retain keyboard/Tab semantics.
// Strictly isolate trigger `className` from `popoverClassName` so pill triggers (`border-radius: 999px`) never warp rectangular popovers!
export default function ToolbarMenu({label,children,disabled=false,className='',popoverClassName='',align='right',title,ariaLabel}) {
  const [open,setOpen]=useState(false),[position,setPosition]=useState({}),trigger=useRef(null),panel=useRef(null),id=useId()
  const close=(restore=false)=>{setOpen(false);if(restore)trigger.current?.focus()}
  useEffect(()=>{
    if(!open)return
    const place=()=>{if(!trigger.current || !panel.current)return;const rect=trigger.current.getBoundingClientRect();setPosition({top:rect.bottom+7,...(align==='left'?{left:Math.max(8,rect.left)}:{right:Math.max(8,window.innerWidth-rect.right)})})}
    place()
    const pointer=event=>{if(!panel.current?.contains(event.target)&&!trigger.current?.contains(event.target))close()}
    const key=event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true)}
      if(['ArrowDown','ArrowUp','Home','End'].includes(event.key) && !['INPUT','SELECT','TEXTAREA'].includes(event.target.tagName)){
        const nodes=[...panel.current.querySelectorAll('button:not(:disabled),select:not(:disabled),input:not(:disabled)')]
        const index=nodes.indexOf(document.activeElement)
        const next=event.key==='Home'?0:event.key==='End'?nodes.length-1:event.key==='ArrowDown'?(index+1)%nodes.length:index<0?nodes.length-1:(index-1+nodes.length)%nodes.length
        if(nodes[next]){event.preventDefault();nodes[next].focus()}
      }
    }
    const focus=event=>{if(!panel.current?.contains(event.target)&&!trigger.current?.contains(event.target))close()}
    document.addEventListener('pointerdown',pointer);document.addEventListener('keydown',key);document.addEventListener('focusin',focus);window.addEventListener('resize',place);window.addEventListener('scroll',place,true)
    return()=>{document.removeEventListener('pointerdown',pointer);document.removeEventListener('keydown',key);document.removeEventListener('focusin',focus);window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true)}
  },[open,align])
  useEffect(()=>{if(disabled)setOpen(false)},[disabled])
  return <><button ref={trigger} type="button" disabled={disabled} className={`toolbar-menu-trigger ${className}`.trim()} title={title} aria-label={ariaLabel || (typeof label==='string'?label:undefined)} aria-expanded={open} aria-controls={open?id:undefined} onClick={()=>setOpen(value=>!value)} onKeyDown={event=>{if(event.key==='ArrowDown'){event.preventDefault();setOpen(true);requestAnimationFrame(()=>panel.current?.querySelector('button:not(:disabled),select:not(:disabled)')?.focus())}}}>{label}</button>{open && createPortal(<div ref={panel} id={id} className={`toolbar-popover ${popoverClassName}`.trim()} style={position} role="region" aria-label={typeof label==='string'?`${label}菜单`:'项目菜单'}>{children(()=>close(true))}</div>,document.body)}</>
}
