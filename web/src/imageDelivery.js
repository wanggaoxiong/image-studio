import {fitDelivery,resolveDelivery} from './workflow.mjs'
import {drawLayersOnCanvas2d} from '../shared/layered-canvas.mjs'
export async function readImage(source) {
  let blob
  if(source instanceof Blob) blob=source
  else if(typeof source==='string' && source.startsWith('data:')) {
    const comma=source.indexOf(','),header=source.slice(5,comma),payload=source.slice(comma+1)
    const raw=header.includes(';base64')?atob(payload):decodeURIComponent(payload)
    blob=new Blob([Uint8Array.from(raw,character=>character.charCodeAt(0))],{type:header.split(';')[0] || 'image/png'})
  } else {
    const response=await fetch(source);if(!response.ok)throw new Error('无法读取图片')
    blob=await response.blob()
  }
  const objectUrl=URL.createObjectURL(blob)
  try {
    const image=new Image();image.src=objectUrl;await image.decode()
    const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight
    const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(image,0,0)
    return {canvas,context,blob,width:canvas.width,height:canvas.height,format:blob.type || '未知格式',bytes:blob.size}
  } finally {URL.revokeObjectURL(objectUrl)}
}
export function alphaBounds(context,width,height) {
  const {data}=context.getImageData(0,0,width,height)
  let left=width,top=height,right=-1,bottom=-1,transparent=false
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) {const alpha=data[(y*width+x)*4+3];if(alpha<255)transparent=true;if(alpha>0){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)}}
  return {transparent,empty:right<0,x:right<0?0:left,y:right<0?0:top,width:right<0?width:right-left+1,height:right<0?height:bottom-top+1}
}
// PNG colour type / tRNS distinguish an alpha channel from actual transparent pixels.
export async function imageMetadata(source) {
  const image=await readImage(source), bounds=alphaBounds(image.context,image.width,image.height)
  const bytes=new Uint8Array(await image.blob.arrayBuffer())
  let alphaChannel=null
  if(bytes[0]===137 && bytes[1]===80 && bytes[2]===78 && bytes[3]===71){
    alphaChannel=bytes[25]===4 || bytes[25]===6
    const view=new DataView(bytes.buffer)
    for(let offset=8;offset+12<=bytes.length;){const length=view.getUint32(offset);const type=String.fromCharCode(...bytes.slice(offset+4,offset+8));if(type==='tRNS')alphaChannel=true;if(type==='IEND')break;offset+=length+12}
  } else if(image.format==='image/jpeg') alphaChannel=false
  return {width:image.width,height:image.height,format:image.format,bytes:image.bytes,transparent:bounds.transparent,alphaChannel}
}
export async function renderDelivery(source,options = {},extra = {}) {
  const image=await readImage(source)
  const activeLayers=Array.isArray(extra.overlayLayers)?extra.overlayLayers.filter(l=>l && l.visible!==false && String(l.text || '').trim()):[]
  const requestedFormat=['original','png','webp','jpeg'].includes(extra.format)?extra.format:'original'
  const qualityRatio=Math.max(0.5,Math.min(1,(Number(extra.quality) || 92)/100))

  if(!options?.enabled && !activeLayers.length && requestedFormat==='original') {
    return {canvas:image.canvas,blob:image.blob,width:image.width,height:image.height}
  }

  if(activeLayers.length) {
    drawLayersOnCanvas2d(image.context,activeLayers,image.width,image.height)
  }

  let outCanvas=image.canvas
  let resolvedOpts=options
  let scale=1

  if(options?.enabled) {
    resolvedOpts=resolveDelivery(options,image.width,image.height)
    const bounds=resolvedOpts.trim?alphaBounds(image.context,image.width,image.height):{x:0,y:0,width:image.width,height:image.height}
    const target=fitDelivery(bounds.width,bounds.height,resolvedOpts)
    outCanvas=document.createElement('canvas');outCanvas.width=resolvedOpts.width;outCanvas.height=resolvedOpts.height
    const context=outCanvas.getContext('2d');context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high'
    if(resolvedOpts.background!=='transparent') {
      context.fillStyle=resolvedOpts.background==='white'?'#ffffff':resolvedOpts.color
      context.fillRect(0,0,outCanvas.width,outCanvas.height)
    }
    context.drawImage(image.canvas,bounds.x,bounds.y,bounds.width,bounds.height,target.x,target.y,target.width,target.height)
    scale=target.width/bounds.width
  }

  const targetMime=requestedFormat==='webp'?'image/webp':requestedFormat==='jpeg'?'image/jpeg':'image/png'
  let encodeCanvas=outCanvas
  if(targetMime==='image/jpeg') {
    // Prevent transparent pixels from turning solid black when encoding to JPEG!
    encodeCanvas=document.createElement('canvas');encodeCanvas.width=outCanvas.width;encodeCanvas.height=outCanvas.height
    const jctx=encodeCanvas.getContext('2d')
    jctx.fillStyle='#FFFFFF'
    jctx.fillRect(0,0,encodeCanvas.width,encodeCanvas.height)
    jctx.drawImage(outCanvas,0,0)
  }

  const blob=await new Promise((resolve,reject)=>encodeCanvas.toBlob(
    value=>value?resolve(value):reject(new Error(`无法编码 ${targetMime}`)),
    targetMime,
    targetMime==='image/png'?undefined:qualityRatio,
  ))
  if (blob.type !== targetMime) throw new Error(`浏览器未能按指定格式 ${targetMime} 编码，请改用 PNG。`)
  return {canvas:encodeCanvas,blob,width:encodeCanvas.width,height:encodeCanvas.height,scale,options:resolvedOpts}
}
export async function deliveryDataUrl(source,options,extra) {return (await renderDelivery(source,options,extra)).canvas.toDataURL('image/png')}
export function saveBlob(blob,name) {const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000)}

export async function copyImageBlobSafely(pngBlob) {
  if (!pngBlob) return { ok: false, error: '未找到可复制的图片内容' }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof window !== 'undefined' && typeof window.ClipboardItem === 'function') {
    try {
      // Also accept a Blob promise so the clipboard request stays inside the original click.
      await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': pngBlob })])
      return { ok: true }
    } catch {
      // Fall through to rich-selection execCommand fallback (e.g. non-HTTPS LAN IP)
    }
  }
  pngBlob = await pngBlob
  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(pngBlob)
      })
      const host = document.createElement('div')
      host.contentEditable = 'true'
      host.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none;'
      const img = document.createElement('img')
      img.src = dataUrl
      host.appendChild(img)
      document.body.appendChild(host)
      const range = document.createRange()
      range.selectNode(img)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
      const copied = document.execCommand('copy')
      sel?.removeAllRanges()
      document.body.removeChild(host)
      if (copied === true) return { ok: true }
    } catch {}
  }
  return {
    ok: false,
    error: '当前非 HTTPS 局域网环境限制直接写图片剪贴板，请右键图片选择「复制图片」或直接下载 PNG。',
  }
}
// Detect the encoding from bytes, not a filename or potentially stale MIME label.
export async function imageExtension(blob) {
  const b=new Uint8Array(await blob.slice(0,32).arrayBuffer())
  if(b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71)return 'png'
  if(b[0]===255&&b[1]===216&&b[2]===255)return 'jpg'
  const text=String.fromCharCode(...b)
  if(text.startsWith('RIFF')&&text.slice(8,12)==='WEBP')return 'webp'
  if(text.startsWith('GIF87a')||text.startsWith('GIF89a'))return 'gif'
  if(text.slice(4,8)==='ftyp'&&/avif|avis/.test(text.slice(8)))return 'avif'
  throw new Error('无法确认原始图片编码。可启用交付排版转换为 PNG，或下载原始结果。')
}
