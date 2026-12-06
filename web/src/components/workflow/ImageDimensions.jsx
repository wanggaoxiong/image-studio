import React,{useEffect,useState} from 'react'
export default function ImageDimensions({source,label}) {
  const [info,setInfo]=useState(null)
  useEffect(()=>{let alive=true;setInfo(null);if(!source)return;const image=new Image();image.onload=()=>{if(alive)setInfo(`${image.naturalWidth} × ${image.naturalHeight} px`)};image.onerror=()=>{if(alive)setInfo('无法读取尺寸')};image.src=source;return()=>{alive=false}},[source])
  return <small className="compare-image-meta">{label}{source?` · ${info || '读取尺寸…'}`:' · 暂无图片'}</small>
}
