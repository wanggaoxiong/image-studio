import React,{useEffect,useRef} from 'react'
import {createPortal} from 'react-dom'
// Portal avoids the studio's backdrop-filter creating a smaller fixed-position containing block.
export default function WorkflowModal({label,onClose,busy=false,children}) {
  const container=useRef(null),close=useRef(onClose),locked=useRef(busy),backdropDown=useRef(false)
  close.current=onClose;locked.current=busy
  useEffect(()=>{
    const previous=document.activeElement,root=document.getElementById('app'),wasInert=root?.inert
    if(root)root.inert=true
    const controls=()=>Array.from(container.current?.querySelectorAll('button:not(:disabled),input:not(:disabled):not([hidden]),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]') || []).filter(node=>node.getClientRects().length)
    controls()[0]?.focus()
    const keydown=event=>{
      if(document.querySelector('dialog.studio-dialog[open]'))return
      // A nested toolbar opens a portal. Let it dismiss first and manage its own focus.
      if(container.current?.querySelector('.toolbar-menu-trigger[aria-expanded="true"]'))return
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(!locked.current)close.current?.()}
      if(event.key==='Tab'){
        const items=controls(),first=items[0],last=items.at(-1)
        if(!items.length){event.preventDefault();return}
        if(event.shiftKey && (document.activeElement===first || !container.current.contains(document.activeElement))){event.preventDefault();last.focus()}
        else if(!event.shiftKey && (document.activeElement===last || !container.current.contains(document.activeElement))){event.preventDefault();first.focus()}
      }
    }
    document.addEventListener('keydown',keydown,true)
    return()=>{document.removeEventListener('keydown',keydown,true);if(root)root.inert=wasInert;previous?.focus?.()}
  },[])
  return createPortal(
    <div
      ref={container}
      className="workflow-modal"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onMouseDown={e=>{backdropDown.current=(e.target===e.currentTarget)}}
      onClick={e=>{if(backdropDown.current && e.target===e.currentTarget && !locked.current)close.current?.();backdropDown.current=false}}
    >
      {children}
    </div>,
    document.body,
  )
}
