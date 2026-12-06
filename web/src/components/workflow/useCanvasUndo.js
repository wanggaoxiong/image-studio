import {useRef,useState} from 'react'
// Local-only transactions. Generation outputs and network requests never enter this stack.
export default function useCanvasUndo(value,apply,disabled) {
  const current=useRef(value),setter=useRef(apply),past=useRef([]),future=useRef([]),transaction=useRef(false)
  const [,render]=useState(0);current.current=value;setter.current=apply
  const record=()=>{if(disabled || transaction.current)return;past.current.push(current.current);if(past.current.length>30)past.current.shift();future.current=[];render(x=>x+1)}
  const move=(from,to)=>{if(disabled || !from.current.length)return;to.current.push(current.current);const next=from.current.pop();current.current=next;setter.current(next);render(x=>x+1)}
  return {record,begin:()=>{record();transaction.current=true},end:()=>{transaction.current=false},undo:()=>move(past,future),redo:()=>move(future,past),canUndo:past.current.length>0,canRedo:future.current.length>0}
}
