import React,{useEffect,useRef} from 'react'
import {containRegion} from '../../../shared/subject-regions.mjs'

export default function SubjectThumbnail({image,region,large=false}) {
  const canvas=useRef(null),width=large?720:120,height=large?560:120
  useEffect(()=>{
    const ctx=canvas.current.getContext('2d')
    ctx.clearRect(0,0,width,height)
    if(!image)return
    const r=containRegion(region,image.naturalWidth,image.naturalHeight,width,height)
    ctx.drawImage(image,r.x,r.y,r.width,r.height,r.dx,r.dy,r.dw,r.dh)
  },[image,region.x,region.y,region.w,region.h,width,height])
  return <canvas ref={canvas} width={width} height={height} role="img" aria-label={`主体 ${region.label} ${large?'选区预览':'缩略图'}`} className={large?'subject-crop-preview checker':'subject-thumb-canvas'}/>
}
