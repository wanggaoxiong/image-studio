import React,{useEffect,useId,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'

function menuItems(panel) {
  return Array.from(panel?.querySelectorAll('button:enabled,select:enabled,input:enabled,summary') || [])
    .filter(node=>node.getClientRects().length)
}

// Render outside clipped studio panels; native buttons retain keyboard/Tab semantics.
// Strictly isolate trigger `className` from `popoverClassName` so pill triggers (`border-radius: 999px`) never warp rectangular popovers!
export default function ToolbarMenu({label,children,disabled=false,className='',popoverClassName='',align='right',title,ariaLabel}) {
  const [open,setOpen]=useState(false),[position,setPosition]=useState({}),trigger=useRef(null),panel=useRef(null),id=useId()
  const close=(restore=false)=>{setOpen(false);if(restore)trigger.current?.focus()}
  const openFromKeyboard=(last=false)=>{
    setOpen(true)
    requestAnimationFrame(()=>menuItems(panel.current).at(last ? -1 : 0)?.focus())
  }
  useLayoutEffect(()=>{
    if(!open)return
    const place=()=>{
      if(!trigger.current || !panel.current)return
      const rect=trigger.current.getBoundingClientRect()
      const width=panel.current.offsetWidth
      const x=align==='center' ? (rect.left+rect.right-width)/2 : align==='left' ? rect.left : rect.right-width
      const left=Math.max(8,Math.min(x,window.innerWidth-width-8))
      // Model and usage triggers live in a scrolling sidebar and at the bottom of the viewport.
      const above=rect.top-15, below=window.innerHeight-rect.bottom-15
      const up=below<panel.current.scrollHeight+2 && above>below
      const space=Math.max(0,up?above:below)
      setPosition({left,maxHeight:`min(${space}px, var(--menu-max-height, 100dvh))`,
        ...(up ? {bottom:Math.max(8,window.innerHeight-rect.top+7)} : {top:Math.max(8,rect.bottom+7)})})
    }
    place()
    const pointer=event=>{if(!panel.current?.contains(event.target)&&!trigger.current?.contains(event.target))close()}
    const key=event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true)}
      if(event.key==='Tab' && trigger.current?.closest('.workflow-modal')){
        const nodes=menuItems(panel.current),index=nodes.indexOf(document.activeElement)
        const next=index < 0 ? (event.shiftKey ? nodes.at(-1) : nodes[0]) : nodes[index+(event.shiftKey ? -1 : 1)]
        event.preventDefault()
        if(next)next.focus();else close(true)
      }
      if(['ArrowDown','ArrowUp','Home','End'].includes(event.key) && !['INPUT','SELECT','TEXTAREA'].includes(event.target.tagName)){
        const nodes=menuItems(panel.current)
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
  return <>
    <button ref={trigger} type="button" disabled={disabled} className={`toolbar-menu-trigger ${className}`.trim()}
      title={title} aria-label={ariaLabel || (typeof label==='string'?label:undefined)}
      aria-expanded={open} aria-controls={open?id:undefined}
      onClick={event=>{
        if(!open && event.detail===0) openFromKeyboard()
        else setOpen(value=>!value)
      }}
      onKeyDown={event=>{
        if(!open && (event.key==='ArrowDown' || event.key==='ArrowUp')){
          event.preventDefault()
          openFromKeyboard(event.key==='ArrowUp')
        }
      }}>{label}</button>
    {open && createPortal(
      <div ref={panel} id={id} className={`toolbar-popover ${popoverClassName}`.trim()} style={position}
        role="region" aria-label={typeof label==='string'?`${label}菜单`:ariaLabel || '项目菜单'}>
        {children(()=>close(true))}
      </div>,document.body)}
  </>
}
