const { readdir, readFile, stat, lstat, rm } = require('node:fs/promises')
const { existsSync } = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createHistoryStore } = require('./history-store.cjs')
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

function createProjectStore(userData) {
  const root = path.join(userData, 'projects')
  const shared = existsSync(path.join(__dirname,'../web/shared/project-schema.mjs')) ? path.join(__dirname,'../web/shared') : path.join(process.resourcesPath,'shared')
  const schema = import(pathToFileURL(path.join(shared,'project-schema.mjs')).href)
  const templates = import(pathToFileURL(path.join(shared,'template-library.mjs')).href)
  const files = import(pathToFileURL(path.join(__dirname,'lib/project-files.mjs')).href)
  const assets = import(pathToFileURL(path.join(shared,'asset-library.mjs')).href)
  const libraryStore=createHistoryStore(userData,{filename:'image-new.library.json',assetDirectory:'library-assets'})
  const stores = new Map()
  let queue = Promise.resolve()
  const enqueue = (fn) => { const pending = queue.catch(() => {}).then(fn); queue = pending.catch(() => {}); return pending }
  const directory = id => {if(!idPattern.test(id || ''))throw new Error('项目 ID 无效。');return path.join(root,id)}
  async function safeDirectory(id) {
    const dir=directory(id)
    for(const candidate of [root,dir]){const info=await lstat(candidate).catch(error=>{if(error.code==='ENOENT')return null;throw error});if(info && (!info.isDirectory() || info.isSymbolicLink()))throw new Error('项目目录异常，拒绝跟随链接或修改外部文件。')}
    return dir
  }
  const storeFor = async id => {
    const dir=await safeDirectory(id)
    if(!stores.has(id))stores.set(id,createHistoryStore(dir,{filename:'project.json',assetDirectory:'assets'}))
    return stores.get(id)
  }
  const metadata = async record => ({
    id:record.id,name:record.name,revision:record.revision,updatedAt:record.updatedAt,deletedAt:record.deletedAt || null,
    ...(await assets).projectCounts(record.workspace),
  })
  async function bytesIn(dir){let bytes=0;for(const entry of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isSymbolicLink())continue;if(entry.isDirectory())bytes+=await bytesIn(file);else if(entry.isFile())bytes+=(await stat(file)).size}return bytes}
  async function list(includeBytes=false) {
    let folders
    try{folders=await readdir(root)}catch(error){if(error.code==='ENOENT')folders=[];else throw error}
    const state=await library(),pending=new Map(state.pendingPurges.map(item=>[item.id,item]))
    const items=[]
    for(const id of folders.filter(name=>idPattern.test(name))){
      if(pending.has(id)){items.push(pending.get(id));pending.delete(id);continue}
      const filename=path.join(root,id,'project.json');let record
      try{
        await safeDirectory(id)
        for(const candidate of [filename,`${filename}.bak`]){try{const parsed=JSON.parse(await readFile(candidate,'utf8'));if(parsed.entries?.[0]?.id===id){record=parsed.entries[0];break}}catch{/* Loading reports errors; do not conceal corrupt projects. */}}
        if(record){const item=await metadata(record);if(includeBytes){try{item.bytes=await bytesIn(directory(id))}catch{item.bytes=null}}items.push(item)}
        else{const info=await stat(filename).catch(()=>null);items.push({id,name:'项目读取异常（可尝试备份恢复）',updatedAt:info?.mtime.toISOString() || '',broken:true})}
      }catch(error){items.push({id,name:'项目目录异常',updatedAt:'',broken:true,error:error.message})}
    }
    items.push(...pending.values())
    return items.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))
  }
  async function raw(id){const record=(await (await storeFor(id)).loadRaw())[0];if(!record || record.id!==id || record.version!==1)throw new Error('项目不存在或格式不受支持。');return record}
  async function load(id){const record=(await (await storeFor(id)).load())[0];if(!record || record.id!==id || record.version!==1)throw new Error('项目不存在或格式不受支持。');return {...record,workspace:(await schema).sanitizeWorkspace(record.workspace)}}
  async function library(){return (await templates).readLibrary((await libraryStore.load())[0])}
  async function writeLibrary(next){next={...next,revision:next.revision+1};await libraryStore.save([next]);return next}
  async function migrate(records){const current=await library(),next=(await templates).migrateProjectTemplates(current,records);if(JSON.stringify(current)!==JSON.stringify(next))return writeLibrary(next);return current}
  function checkRevision(record,input){if(record.revision!==input.revision)throw new Error('项目已被更新，请刷新项目列表后重试。')}
  return {
    list:options=>enqueue(()=>list(Boolean(options?.includeBytes))),
    load:id=>enqueue(()=>load(id)),
    search:(id,query)=>enqueue(async()=>{
      const project=await raw(id)
      if(project.deletedAt || typeof query!=='string' || !query.trim() || query.length>160)return []
      return (await assets).projectHits(project.workspace,query)
    }),
    file:(id,kind,hash,bytes)=>enqueue(async()=>{
      const project=await raw(id)
      if((await library()).deletedProjectIds.includes(id))throw Error('项目已删除。')
      return (await files).desktopFile(await safeDirectory(id),project,kind,hash,bytes)
    }),
    catalog:()=>enqueue(async()=>{
      const projects=await list(),records=[]
      for(const item of projects)if(!item.broken && !item.purgePending)records.push(await raw(item.id))
      const state=await migrate(records)
      return {projects,library:state}
    }),
    library:()=>enqueue(library),
    updateLibrary:command=>enqueue(async()=>writeLibrary((await templates).updateLibrary(await library(),command))),
    save:input=>enqueue(async()=>{
      const store=await storeFor(input?.id),previous=(await store.loadRaw())[0],state=await library()
      if(state.deletedProjectIds.includes(input.id) || previous?.deletedAt)throw new Error('项目已删除，请先恢复；自动保存不会重新创建此项目。')
      if(previous && previous.revision!==input.revision)throw new Error('项目已被更新，请重新打开，避免覆盖较新的内容。')
      if(!previous && input.revision!==0)throw new Error('项目文件已丢失，拒绝覆盖。')
      const workspace=(await schema).sanitizeWorkspace(input.workspace)
      const record={version:1,id:input.id,name:String(input.name || '未命名项目').trim().slice(0,80) || '未命名项目',revision:(previous?.revision || 0)+1,updatedAt:new Date().toISOString(),workspace}
      await migrate([record]) // Preserve legacy project recipes before any future deletion.
      await store.save([record]);return metadata(record)
    }),
    mutate:input=>enqueue(async()=>{
      let state=await library()
      const pending=state.pendingPurges.find(item=>item.id===input?.id)
      const record=pending || await raw(input?.id);checkRevision(record,input)
      if(!pending)state=await migrate([record])
      if(input.action==='purge'){
        if(!record.deletedAt)throw new Error('请先将项目移入最近删除。')
        if(input.confirmName!==record.name)throw new Error('项目名称确认不匹配，未彻底删除。')
        // Tombstone is durable BEFORE removing files. Stale queued saves cannot resurrect it.
        if(!pending)state=await writeLibrary({...state,deletedProjectIds:[...new Set([...state.deletedProjectIds,record.id])],pendingPurges:[...state.pendingPurges,{...await metadata(record),purgePending:true}]})
        // If interrupted halfway through rm, metadata in the library keeps cleanup retryable.
        await rm(await safeDirectory(record.id),{recursive:true,force:true});stores.delete(record.id)
        await writeLibrary({...state,pendingPurges:state.pendingPurges.filter(item=>item.id!==record.id)})
        return {id:record.id,purged:true}
      }
      if(state.deletedProjectIds.includes(record.id))throw new Error('此项目已确认彻底删除，不能恢复；可重试清理。')
      if(input.action==='trash'){if(record.deletedAt)throw new Error('项目已在最近删除中。');record.deletedAt=new Date().toISOString()}
      else if(input.action==='restore'){if(!record.deletedAt)throw new Error('项目不在最近删除中。');delete record.deletedAt}
      else if(input.action==='rename'){if(record.deletedAt)throw new Error('请先恢复项目。');if(typeof input.name!=='string' || !input.name.trim())throw new Error('请输入项目名称。');record.name=input.name.trim().slice(0,80)}
      else throw new Error('不支持的项目操作。')
      record.revision++;record.updatedAt=new Date().toISOString();await (await storeFor(record.id)).save([record]);return metadata(record)
    }),
    flush:()=>queue,
  }
}
module.exports={createProjectStore}
