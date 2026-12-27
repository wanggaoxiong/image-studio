import {importRecipes,recipeSettings,builtInRecipes,defaultDelivery} from './workflow.mjs'
import {industrySceneOptions,promptReferenceOptions} from './industry-scenes.mjs'
export const templateCategories = industrySceneOptions.map(({value,label})=>({value,label:label.replace('场景','')}))
const categoryIds=new Set(templateCategories.map(item=>item.value))
export function cleanTemplate(input) {
  if(!input || typeof input.id!=='string' || !input.id || input.id.length>150)throw new Error('工作模板 ID 无效。')
  const validated=importRecipes({schemaVersion:1,recipes:[input]})[0]
  return {id:input.id,name:validated.name,category:categoryIds.has(input.category)?input.category:'general',settings:validated.settings}
}
export function emptyLibrary(){return {version:1,revision:0,initialized:false,templates:[],migrated:[],deletedProjectIds:[],pendingPurges:[]}}
export function readLibrary(value) {
  if(!value)return emptyLibrary()
  if(value.version!==1 || !Number.isInteger(value.revision) || !Array.isArray(value.templates) || !Array.isArray(value.migrated) || !Array.isArray(value.deletedProjectIds))throw new Error('应用模板库格式无效，已停止写入。')
  return {...emptyLibrary(),revision:value.revision,initialized:Boolean(value.initialized),templates:value.templates.map(cleanTemplate),migrated:value.migrated.filter(x=>typeof x==='string'),deletedProjectIds:value.deletedProjectIds.filter(x=>typeof x==='string'),pendingPurges:(value.pendingPurges || []).map(item=>({id:item.id,name:item.name,revision:item.revision,updatedAt:item.updatedAt,deletedAt:item.deletedAt,assetCount:item.assetCount || 0,resultCount:item.resultCount || 0,purgePending:true}))}
}
export function templateMigrationKey(projectId,template) {
  // Persist the complete signature, not just a legacy ID: a changed legacy preset is a new migration.
  const safe=cleanTemplate(template)
  // Preserve migration signatures written before delivery gained these fields.
  // Otherwise old projects could re-import a template the user already deleted.
  if(safe.settings.delivery)for(const key of ['sizeMode','background','color']) {
    if(safe.settings.delivery[key]===defaultDelivery[key])delete safe.settings.delivery[key]
  }
  return JSON.stringify([projectId,safe.id,safe.name,safe.category,safe.settings])
}
export function migrateProjectTemplates(library,records) {
  const next=readLibrary(library),migrated=new Set(next.migrated)
  for(const record of records)for(const item of record.workspace?.recipes || []){
    const key=templateMigrationKey(record.id,item)
    if(migrated.has(key))continue
    const template=cleanTemplate(item),signature=JSON.stringify([template.name,template.category,template.settings])
    if(!next.templates.some(existing=>JSON.stringify([existing.name,existing.category,existing.settings])===signature))next.templates.push({...template,id:globalThis.crypto.randomUUID()})
    migrated.add(key)
  }
  next.migrated=[...migrated];return next
}
export function updateLibrary(library,command) {
  const next=readLibrary(library)
  if(command.type==='add') {
    if(!Array.isArray(command.templates) || command.templates.length>100)throw new Error('每次最多导入 100 个工作模板。')
    const items=command.templates.map(cleanTemplate)
    if(items.some(item=>next.templates.some(existing=>existing.id===item.id)) || new Set(items.map(x=>x.id)).size!==items.length)throw new Error('模板 ID 重复，请重新导入。')
    next.templates.push(...items)
  } else if(command.type==='remove')next.templates=next.templates.filter(item=>item.id!==command.id)
  else if(command.type==='initialize')next.initialized=true
  else throw new Error('不支持的模板操作。')
  return next
}
const labels={cutout:'纯净透明抠图',redesign:'场景重绘升级',retouch:'无痕局部精修',generate:'商业视觉成片'}
const bases={
  cutout:'精准分离并去除背景杂物，输出干净透明背景图：',
  redesign:'严格保持原图主体外观、结构与文字标识不变，升级商业场景与布光：',
  retouch:'仅针对标注选区执行无痕修补，周边区域保持像素级稳定：',
  generate:'请将【画面主体】替换为您要生成的具体对象。画面规范：',
}
const sceneSubjectExamples={
  general:'【画面主体：现代极简陶瓷器皿与自然植物陈设】',
  ecommerce:'【商品主体：高定护肤精华瓶或数码旗舰单品】',
  food:'【招牌菜品：现做精致主菜或手作特调饮品】',
  'real-estate':'【空间主体：现代极简客厅或精品商业展厅】',
  branding:'【品牌概念主体：先锋雕塑感产品组合与艺术装置】',
  education:'【课程主题主体：现代书桌、打开的精装书本与柔和台灯】',
  healthcare:'【健康科普主体：洁净现代医学实验室或温和医患沟通场景】',
  travel:'【旅行目的地：晨雾山谷木屋或海岸日落漫步景观】',
  portrait:'【人物主体：神态自信自然的职场专业人士半身肖像】',
  industrial:'【工业装备主体：精密数控机械臂或模块化智能硬件】',
}
const industryPresets=industrySceneOptions.flatMap(scene=>Object.keys(labels).map(workflow=>({
  id:`industry-${scene.value}-${workflow}`,name:`${scene.label.replace('场景','')} · ${labels[workflow]}`,category:scene.value,
  settings:{
    workflow,
    promptMode:'standard',
    prompt: workflow==='generate'
      ? `${sceneSubjectExamples[scene.value] || sceneSubjectExamples.general}。${scene.guidance[workflow]}（画面禁止擅自生成未指定的乱码文字或水印）`
      : `${bases[workflow]}${scene.guidance[workflow]}`,
    size:workflow==='generate'?'1536x1024':'1024x1024',
    quality:'high',
    background:workflow==='cutout'?'transparent':'opaque',
    resultCount:1,
    delivery:{...defaultDelivery,enabled:workflow==='cutout'},
  },
})))
const stylePresets=promptReferenceOptions.map(reference=>({
  id:`style-${reference.value}`,name:`${reference.label} · ${labels[reference.workflows[0]]}`,category:reference.scene || 'general',
  settings:{...industryPresets.find(item=>item.category===(reference.scene || 'general') && item.settings.workflow===reference.workflows[0]).settings,prompt:`${bases[reference.workflows[0]]} ${industrySceneOptions.find(scene=>scene.value===(reference.scene || 'general')).guidance[reference.workflows[0]]} ${reference.instruction}`},
}))
export const workTemplates=[...builtInRecipes.map(item=>({...item,category:({stickers:'portrait',product:'ecommerce',promo:'branding'})[item.id]})),...industryPresets,...stylePresets]
export function templateExport(templates){return {schemaVersion:1,recipes:templates.map(item=>({name:item.name,category:item.category,settings:recipeSettings(item.settings)}))}}
export function templateImport(input){const imported=importRecipes(input);return imported.map((item,index)=>({...item,category:categoryIds.has(input.recipes[index].category)?input.recipes[index].category:'general'}))}
