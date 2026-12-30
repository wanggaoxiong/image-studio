const { contextBridge, ipcRenderer } = require('electron')
ipcRenderer.on('studio:recovered', () => window.dispatchEvent(new Event('studio:recovered')))
contextBridge.exposeInMainWorld('desktopBridge', {
  exports: { begin:name=>ipcRenderer.invoke('exports:begin',name), write:(id,name,bytes)=>ipcRenderer.invoke('exports:write',id,name,bytes), finish:(id,failed)=>ipcRenderer.invoke('exports:finish',id,failed), open:id=>ipcRenderer.invoke('exports:open',id) },
  accent: color => ipcRenderer.invoke('studio:accent', color),
  native: (action, id) => ipcRenderer.invoke('studio:native', action, id),
  local: action => ipcRenderer.invoke('studio:local', action),
  openExternal: (url) => ipcRenderer.invoke('external:open', url),
  assetsGc: {
    scan: (options) => ipcRenderer.invoke('assets:gc-scan', options),
    sweep: (options) => ipcRenderer.invoke('assets:gc-sweep', options),
  },
  history: {
    load: () => ipcRenderer.invoke('history:load'),
    save: (entries) => ipcRenderer.invoke('history:save', entries),
    clear: () => ipcRenderer.invoke('history:clear'),
  },
  library: { read:()=>ipcRenderer.invoke('library:read'), update:command=>ipcRenderer.invoke('library:update',command) },
  projects: {
    catalog:()=>ipcRenderer.invoke('projects:catalog'),
    mutate:input=>ipcRenderer.invoke('projects:mutate',input),
    setBusy:value=>ipcRenderer.invoke('projects:busy',value),
    list: options => ipcRenderer.invoke('projects:list',options),
    load: (id) => ipcRenderer.invoke('projects:load', id),
    search: (id,query) => ipcRenderer.invoke('projects:search',id,query),
    file: (id,kind,hash,bytes) => ipcRenderer.invoke('projects:file',id,kind,hash,bytes),
    save: (record) => ipcRenderer.invoke('projects:save', record),
    onBeforeClose: (callback) => {
      const listener = async () => {
        let ok = false
        try { ok = await callback() } catch { /* Keep the window open when save fails. */ }
        await ipcRenderer.invoke('projects:close-ready', Boolean(ok))
      }
      ipcRenderer.on('projects:prepare-close', listener)
      ipcRenderer.invoke('projects:ready').catch(() => {})
      return () => ipcRenderer.removeListener('projects:prepare-close', listener)
    },
  },
})
