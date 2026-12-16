// Pure workflow rules shared by UI and regression tests. Never carry connection secrets.
export const defaultDelivery = { enabled: false, trim: true, width: 1024, height: 1024, margin: 48, occupancy: 90, sizeMode: 'fixed', background: 'transparent', color: '#ffffff' }
export function baseSource(item) { return item?.unformattedUrl || item?.afterUrl || '' }
export function resultSource(item) { return item?.finalSnapshot ? item.finalSnapshot.afterUrl || '' : baseSource(item) }
export function resolveDelivery(options, width, height) {
  const resolved = {...defaultDelivery, ...options}
  if (resolved.sizeMode === 'source') Object.assign(resolved, {width, height})
  validateDelivery({...resolved,sizeMode:'fixed'})
  return resolved
}
export function validateDelivery(options) {
  const { width, height, margin, occupancy } = options
  if (options.sizeMode !== undefined && !['fixed', 'source'].includes(options.sizeMode)) throw new Error('交付尺寸模式无效。')
  if (options.background !== undefined && !['transparent', 'white', 'custom'].includes(options.background)) throw new Error('交付画布背景无效。')
  if (options.color !== undefined && !/^#[0-9a-f]{6}$/i.test(options.color)) throw new Error('交付底色须为六位十六进制颜色。')
  if (options.sizeMode === 'source') {
    if (!Number.isInteger(margin) || margin < 0 || margin > 4095 || !Number.isFinite(occupancy) || occupancy < 1 || occupancy > 100) throw new Error('交付边距或占比无效；实际边距还需小于每张原图短边的一半。')
    return options
  }
  if (![width, height, margin, occupancy].every(Number.isFinite)) throw new Error('交付尺寸、边距和占比必须是数字。')
  if (![width, height, margin].every(Number.isInteger) || width < 16 || height < 16 || width > 8192 || height > 8192 || width * height > 33554432) throw new Error('画布边长须为 16–8192 的整数，总像素不超过 33554432。')
  if (margin < 0 || margin * 2 >= Math.min(width, height) || occupancy < 1 || occupancy > 100) throw new Error('边距必须小于短边的一半，主体占比须在 1–100%。')
  return options
}
export function fitDelivery(sourceWidth, sourceHeight, options) {
  validateDelivery(options)
  if (sourceWidth <= 0 || sourceHeight <= 0) throw new Error('图片尺寸无效。')
  const factor = Math.min((options.width - options.margin * 2) / sourceWidth, (options.height - options.margin * 2) / sourceHeight) * options.occupancy / 100
  const width = sourceWidth * factor, height = sourceHeight * factor
  return { x: (options.width - width) / 2, y: (options.height - height) / 2, width, height }
}
export function latestSubjectResults(entries) {
  const seen = new Set()
  return [...entries].sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)).filter(item => {
    const key = item.subjectId ? `${item.taskGroupId || item.batchId}:${item.subjectId}` : item.id
    if (seen.has(key)) return false
    seen.add(key); return true
  })
}
export function exportName(template, item, project, index, used = new Set(), extension = 'png') {
  if(!['png','jpg','jpeg','webp','gif','avif'].includes(extension))throw new Error('不支持的导出图片格式。')
  const values = { 项目名: project || '未命名项目', 主体: item.subjectNumber ? `主体${String(item.subjectNumber).padStart(2,'0')}` : (item.subjectLabel || `图片${String(index+1).padStart(2,'0')}`).replace(/\s/g,''), 名称: item.subjectName || item.filename?.replace(/\.[^.]+$/, '') || '结果', 背景: item.background === 'transparent' ? '透明' : '背景', 序号: String(index+1).padStart(2,'0') }
  let base = (template || '{项目名}_{主体}_{背景}').replace(/\{([^}]+)\}/g, (_, key) => values[key] || key).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+|[. ]+$/g,'').slice(0,120) || '结果'
  while(new TextEncoder().encode(base).length>180)base=base.slice(0,-1)
  if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base))base=`_${base}`
  base=base.replace(/[. ]+$/g,'') || '结果'
  let name = `${base}.${extension}`, suffix = 2
  while (used.has(name.toLowerCase())) name = `${base}_${suffix++}.${extension}`
  used.add(name.toLowerCase()); return name
}
const recipeKeys = ['workflow','prompt','promptMode','size','customSizeDraft','quality','background','resultCount','delivery']
export function recipeSettings(input) {
  const result={}
  for(const key of recipeKeys){
    const value=input?.[key];if(value===undefined)continue
    if(key==='delivery')result[key]=Object.fromEntries(Object.keys(defaultDelivery).map(k=>[k,typeof defaultDelivery[k]==='boolean'?Boolean(value[k] ?? defaultDelivery[k]):typeof defaultDelivery[k]==='string'?String(value[k] ?? defaultDelivery[k]):Number(value[k] ?? defaultDelivery[k])]))
    else if(key==='customSizeDraft')result[key]={width:String(value.width ?? ''),height:String(value.height ?? '')}
    else if(key==='resultCount')result[key]=Number(value)
    else if(typeof value==='string')result[key]=value
  }
  return result
}
export function importRecipes(input) {
  if(!input || input.schemaVersion!==1 || !Array.isArray(input.recipes) || input.recipes.length>100)throw new Error('请选择 Image Studio 工作配方文件，最多 100 条。')
  return input.recipes.map(item=>{
    if(typeof item.name!=='string' || !item.name.trim() || !item.settings)throw new Error('配方名称或参数不完整。')
    const settings=recipeSettings(item.settings)
    if(!['cutout','redesign','retouch','generate'].includes(settings.workflow) || typeof settings.prompt!=='string' || typeof settings.size!=='string' || !['auto','low','medium','high','xhigh','max'].includes(settings.quality) || !['auto','opaque','transparent'].includes(settings.background))throw new Error('配方包含不支持的任务或参数。')
    if(!['standard','refine'].includes(settings.promptMode || 'standard'))settings.promptMode='standard'
    if(!Number.isInteger(settings.resultCount) || settings.resultCount<1 || settings.resultCount>4)settings.resultCount=1
    if(settings.delivery?.enabled)validateDelivery(settings.delivery)
    return {id:globalThis.crypto.randomUUID(),name:item.name.trim().slice(0,80),settings}
  })
}
export const builtInRecipes = [
  { id:'stickers',name:'人物贴纸 · 透明留白', settings:{workflow:'cutout',promptMode:'standard',prompt:'保留人物身份、表情、发丝和完整肢体，精确去除背景，不添加描边、文字或额外物体。边缘自然，保留半透明细节；全身完整呈现。',size:'1024x1024',quality:'high',background:'transparent',resultCount:1,delivery:{...defaultDelivery,enabled:true}} },
  { id:'product',name:'商品素材 · 保真居中', settings:{workflow:'redesign',promptMode:'standard',prompt:'制作电商商品素材。严格保持商品外形、比例、材质、品牌标识、包装标签和所有文字，不杜撰标识。主体完整居中，柔和均匀照明，透明背景，无附加道具。',size:'1024x1024',quality:'high',background:'transparent',resultCount:1,delivery:{...defaultDelivery,enabled:true,margin:64,occupancy:90}} },
  { id:'promo',name:'宣传配图 · 右侧留标题', settings:{workflow:'generate',promptMode:'standard',prompt:'制作专业横版宣传配图。主体和视觉重点位于左侧约三分之一，右侧保留干净、低对比度的标题区域；不要直接生成标题、品牌标识或水印。明确视觉层次，控制色彩数量。请补充具体行业、主体和品牌色。',size:'1536x1024',quality:'high',background:'opaque',resultCount:1,delivery:{...defaultDelivery,enabled:false,width:1536,height:1024}} },
]
export function createQueueControl(onChange = () => {}) {
  let paused = false, stopped = false, waiters = []
  const wake = () => { waiters.splice(0).forEach(resolve => resolve()); onChange({paused,stopped}) }
  return {
    get paused(){return paused}, get stopped(){return stopped},
    pause(){if(!stopped){paused=true;wake()}}, resume(){paused=false;wake()}, stop(){stopped=true;paused=false;wake()},
    async wait(){while(paused && !stopped) await new Promise(resolve => waiters.push(resolve)); return !stopped},
  }
}
