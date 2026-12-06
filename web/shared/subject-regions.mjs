// Coordinates are normalized to the full source image, never the zoomed viewport.
export function regionPixels(region, width, height) {
  const x = Math.max(0, Math.min(width - 1, Math.floor(region.x * width)))
  const y = Math.max(0, Math.min(height - 1, Math.floor(region.y * height)))
  return {x, y, width:Math.max(1,Math.min(width-x,Math.ceil(region.w*width))),height:Math.max(1,Math.min(height-y,Math.ceil(region.h*height)))}
}
export function containRegion(region, width, height, boxWidth, boxHeight) {
  const crop = regionPixels(region,width,height)
  const scale = Math.min(boxWidth/crop.width,boxHeight/crop.height)
  return {...crop,dx:(boxWidth-crop.width*scale)/2,dy:(boxHeight-crop.height*scale)/2,dw:crop.width*scale,dh:crop.height*scale}
}
export function drawnRegion(start,end) {
  const clamp = n => Math.max(0,Math.min(1,n))
  const x=Math.min(clamp(start.x),clamp(end.x)), y=Math.min(clamp(start.y),clamp(end.y))
  return {x,y,w:Math.abs(clamp(end.x)-clamp(start.x)),h:Math.abs(clamp(end.y)-clamp(start.y))}
}
export function subjectPrompt(prompt,region) {
  const instruction=region?.instruction?.trim()
  return instruction ? `${prompt.trim()}\n\n当前主体的补充处理要求（仅针对本次框选区域）：\n${instruction}` : prompt
}
