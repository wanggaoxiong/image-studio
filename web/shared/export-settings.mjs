import {defaultDelivery,recipeSettings} from './workflow.mjs'
export function exportSettings(input={},native=true) {
  const source=input && typeof input==='object'?input:{}
  const format=['original','png','webp','jpeg'].includes(source.format)?source.format:'original'
  const quality=Number.isFinite(Number(source.quality))?Math.max(50,Math.min(100,Math.round(Number(source.quality)))):92
  return {
    destination: source.destination==='zip' || !native?'zip':'files',
    format,
    quality,
    includeTextLayers: source.includeTextLayers !== false,
    template: typeof source.template==='string'?source.template.slice(0,240):'{项目名}_{主体}_{背景}',
    manifest: source.manifest !== false,
    delivery: recipeSettings({delivery:source.delivery || {...defaultDelivery,enabled:false}}).delivery,
  }
}
export function cleanExportRecord(value) {
  if(value===null || typeof value!=='object')return value
  if(value instanceof Date)return value.toISOString()
  if(Array.isArray(value))return value.map(cleanExportRecord)
  return Object.fromEntries(Object.entries(value).filter(([key])=>!['apikey','api_key','authorization','token','password','secret','__proto__','constructor','prototype'].includes(key.toLowerCase())).map(([key,v])=>[key,cleanExportRecord(v)]))
}
