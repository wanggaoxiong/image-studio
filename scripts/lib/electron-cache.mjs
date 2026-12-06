// Reuse only an official archive matching checksums shipped with the locked npm
// Electron package. Never select an archive merely because its filename matches.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {readJSON} from './tooling.mjs'

export function electronCacheRoots(platform = process.platform, home = os.homedir(), env = process.env) {
  const standard = platform === 'darwin' ? path.join(home,'Library','Caches','electron')
    : platform === 'win32' ? path.join(env.LOCALAPPDATA || path.join(home,'AppData','Local'),'electron','Cache')
    : path.join(env.XDG_CACHE_HOME || path.join(home,'.cache'),'electron')
  return [...new Set([env.electron_config_cache,standard].filter(Boolean).map(p=>path.resolve(p)))]
}

function digest(file) {
  const hash=createHash('sha256'),fd=fs.openSync(file,'r'),buffer=Buffer.alloc(1024*1024)
  try {let count;while((count=fs.readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,count))}
  finally{fs.closeSync(fd)}
  return hash.digest('hex')
}

export function verifiedElectronArchive(root,options,{cacheRoots=electronCacheRoots(),log=console.log}={}) {
  const electron=path.join(root,'node_modules','electron')
  const version=readJSON(path.join(electron,'package.json')).version
  const lock=readJSON(path.join(root,'package-lock.json'))
  if(version!==lock.packages?.['node_modules/electron']?.version)throw new Error('Installed Electron differs from lockfile; run bootstrap.')
  if(!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version))throw new Error('Invalid Electron package version.')
  if(!['mac','win'].includes(options.platform)||!['arm64','x64'].includes(options.arch))throw new Error('Invalid Electron archive target.')
  const filename=`electron-v${version}-${options.platform==='mac'?'darwin':'win32'}-${options.arch}.zip`
  let expected
  try{expected=readJSON(path.join(electron,'checksums.json'))[filename]}catch{}
  if(!/^[a-f0-9]{64}$/i.test(expected || '')) {
    log('[electron] No bundled checksum for this target; keep builder download verification enabled.')
    return null
  }
  for(const directory of cacheRoots) {
    let entries
    try{entries=fs.readdirSync(directory,{withFileTypes:true})}catch{continue}
    // @electron/get uses one URL-hash directory beneath the cache root. Also
    // accept a flat archive, but do not follow links or recursively scan home.
    const candidates=[path.join(directory,filename),...entries.filter(e=>e.isDirectory()&&!e.isSymbolicLink()).map(e=>path.join(directory,e.name,filename))]
    for(const candidate of candidates) {
      try{
        const info=fs.lstatSync(candidate)
        if(!info.isFile()||info.isSymbolicLink()||info.size===0)continue
        if(digest(candidate)!==expected.toLowerCase()) {
          log(`[electron] Ignoring checksum-mismatched cache: ${candidate}`)
          continue
        }
        log(`[electron] Reusing verified ${version}/${options.platform}/${options.arch} archive: ${candidate}`)
        return {file:candidate,version,sha256:expected.toLowerCase()}
      }catch(error){if(error.code!=='ENOENT')log(`[electron] Cache unreadable (${error.code || 'read error'}); trying another entry.`)}
    }
  }
  log(`[electron] No verified cache for ${filename}; builder will download it (network required).`)
  return null
}
