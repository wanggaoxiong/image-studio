import { sanitizeWorkspace } from '../shared/project-schema.mjs'
import {readLibrary,updateLibrary,migrateProjectTemplates} from '../shared/template-library.mjs'

// All project mutations and application templates share one atomic IndexedDB transaction.
async function browserDatabase() {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('image-new-projects',2)
    request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('projects'))db.createObjectStore('projects',{keyPath:'id'});if(!db.objectStoreNames.contains('library'))db.createObjectStore('library')}
    request.onerror=()=>reject(request.error);request.onsuccess=()=>resolve(request.result)
  })
}
async function databaseOperation(mode,operation) {
  const db=await browserDatabase()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['projects','library'],mode),store=tx.objectStore('projects'),libraryStore=tx.objectStore('library')
    let result,cause
    const fail=error=>{cause=error;tx.abort()}
    const recordsRequest=store.getAll(),libraryRequest=libraryStore.get('catalog')
    let records,library
    const ready=()=>{if(records===undefined || library===undefined)return;try{result=operation({store,libraryStore,records,library:readLibrary(library),writeLibrary:next=>{const value={...next,revision:next.revision+1};libraryStore.put(value,'catalog');return value}})}catch(error){fail(error)}}
    recordsRequest.onsuccess=()=>{records=recordsRequest.result;ready()}
    libraryRequest.onsuccess=()=>{library=libraryRequest.result || null;ready()}
    tx.oncomplete=()=>{db.close();resolve(result)}
    tx.onabort=tx.onerror=()=>{db.close();reject(cause || tx.error || new Error('本机项目操作失败，可能存储空间不足。'))}
  })
}
const metadata=record=>({id:record.id,name:record.name,revision:record.revision,updatedAt:record.updatedAt,deletedAt:record.deletedAt || null,assetCount:record.workspace?.batchFiles?.length || 0,resultCount:record.workspace?.history?.length || 0})
const listRecords=records=>records.map(metadata).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))
export const libraryStore={
  async read(){if(window.desktopBridge?.library)return window.desktopBridge.library.read();return databaseOperation('readonly',({library})=>library)},
  async update(command){if(window.desktopBridge?.library)return window.desktopBridge.library.update(command);return databaseOperation('readwrite',({library,writeLibrary})=>writeLibrary(updateLibrary(library,command)))},
}
export const projectStore={
  async catalog(){
    if(window.desktopBridge?.projects)return window.desktopBridge.projects.catalog()
    return databaseOperation('readwrite',({records,library,writeLibrary})=>{const migrated=migrateProjectTemplates(library,records);return {projects:listRecords(records),library:JSON.stringify(migrated)!==JSON.stringify(library)?writeLibrary(migrated):library}})
  },
  async list(options){
    if(window.desktopBridge?.projects)return window.desktopBridge.projects.list(options)
    return databaseOperation('readonly',({records})=>listRecords(records).map(item=>options?.includeBytes?{...item,bytes:new Blob([JSON.stringify(records.find(record=>record.id===item.id))]).size,estimatedBytes:true}:item))
  },
  async load(id){if(window.desktopBridge?.projects)return window.desktopBridge.projects.load(id);return databaseOperation('readonly',({records})=>{const record=records.find(item=>item.id===id);if(!record)throw new Error('项目不存在。');return record})},
  async save(input){
    const safe={...input,workspace:sanitizeWorkspace(input.workspace)}
    if(window.desktopBridge?.projects)return window.desktopBridge.projects.save(safe)
    return databaseOperation('readwrite',({store,records,library,writeLibrary})=>{
      const previous=records.find(item=>item.id===safe.id)
      if(previous?.deletedAt || library.deletedProjectIds.includes(safe.id))throw new Error('项目已删除，请先恢复；自动保存不会重新创建此项目。')
      if((previous?.revision || 0)!==safe.revision)throw new Error('项目已被更新，请重新打开。')
      const record={...safe,version:1,revision:safe.revision+1,updatedAt:new Date().toISOString()}
      delete record.deletedAt
      const migrated=migrateProjectTemplates(library,[record]);if(JSON.stringify(migrated)!==JSON.stringify(library))writeLibrary(migrated)
      store.put(record);return metadata(record)
    })
  },
  async mutate(input){
    if(window.desktopBridge?.projects)return window.desktopBridge.projects.mutate(input)
    return databaseOperation('readwrite',({store,records,library,writeLibrary})=>{
      const record=records.find(item=>item.id===input.id);if(!record)throw new Error('项目不存在。')
      if(record.revision!==input.revision)throw new Error('项目已被更新，请刷新后重试。')
      const migrated=migrateProjectTemplates(library,[record])
      if(input.action==='purge'){
        if(!record.deletedAt)throw new Error('请先将项目移入最近删除。')
        if(input.confirmName!==record.name)throw new Error('项目名称确认不匹配，未彻底删除。')
        writeLibrary({...migrated,deletedProjectIds:[...new Set([...migrated.deletedProjectIds,record.id])]});store.delete(record.id);return {id:record.id,purged:true}
      }
      if(migrated.deletedProjectIds.includes(record.id))throw new Error('项目已彻底删除。')
      if(input.action==='trash'){if(record.deletedAt)throw new Error('项目已在最近删除中。');record.deletedAt=new Date().toISOString()}
      else if(input.action==='restore'){if(!record.deletedAt)throw new Error('请先将项目移入最近删除。');delete record.deletedAt}
      else if(input.action==='rename'){if(record.deletedAt)throw new Error('请先恢复项目。');if(typeof input.name!=='string' || !input.name.trim())throw new Error('请输入项目名称。');record.name=input.name.trim().slice(0,80)}
      else throw new Error('不支持的项目操作。')
      if(JSON.stringify(migrated)!==JSON.stringify(library))writeLibrary(migrated)
      record.revision++;record.updatedAt=new Date().toISOString();store.put(record);return metadata(record)
    })
  },
}

const imageFields = new Set(['unformattedUrl','requestMaskUrl','preview', 'afterUrl', 'beforeUrl', 'rootOriginalUrl', 'referenceOriginalUrl', 'url', 'maskDataUrl', 'overlayDataUrl', 'previewOverlayDataUrl'])
// A project must not depend on an expiring result URL or an object URL from this window.
export async function embedProjectImages(workspace, cache) {
  async function visit(value, field) {
    if (typeof value === 'string' && imageFields.has(field) && /^(https?:|blob:)/.test(value)) {
      if (!cache.has(value)) {
        cache.set(value, fetch(value).then(async (response) => {
          if (!response.ok) throw new Error('图片下载失败')
          const blob = await response.blob()
          if (!blob.type.startsWith('image/')) throw new Error('项目素材不是图片')
          return new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result)
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(blob)
          })
        }).catch((error) => { cache.delete(value); throw new Error(`无法保存完整项目素材：${error.message}`) }))
      }
      return cache.get(value)
    }
    if (Array.isArray(value)) return Promise.all(value.map((item) => visit(item, field)))
    if (value && typeof value === 'object') {
      if (value instanceof Date) return value.toISOString()
      return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await visit(item, key)])))
    }
    return value
  }
  return visit(workspace)
}
