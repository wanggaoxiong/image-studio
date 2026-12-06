// Maintainer command: run after bootstrap. Building the extracted source does not use JSZip here.
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {sourceFiles,sourceManifest} from './lib/source-bundle.mjs'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const JSZip=createRequire(path.join(root,'web/package.json'))('jszip')
const names=sourceFiles(root),manifest=sourceManifest(root,names),zip=new JSZip()
const name=`Image-New-source-${manifest.version}-${new Date().toISOString().slice(0,10)}`
const output=path.resolve(root,'output','source-bundles',name+'.zip')
for(const file of names) {
  const stat=fs.statSync(path.join(root,file))
  zip.file(`Image-New/${file}`,fs.readFileSync(path.join(root,file)),{date:stat.mtime,unixPermissions:/\.sh$/.test(file)?0o100755:0o100644})
}
zip.file('Image-New/SOURCE_MANIFEST.json',JSON.stringify(manifest,null,2))
fs.mkdirSync(path.dirname(output),{recursive:true})
if(fs.existsSync(output))throw new Error(`Refusing to overwrite ${output}`)
const buffer=await zip.generateAsync({type:'nodebuffer',platform:'UNIX',compression:'DEFLATE',compressionOptions:{level:9}})
fs.writeFileSync(output,buffer,{flag:'wx'})
const sha256=createHash('sha256').update(buffer).digest('hex')
fs.writeFileSync(output+'.sha256',`${sha256}  ${path.basename(output)}\n`,{flag:'wx'})
console.log(JSON.stringify({output,files:names.length,sourceBytes:manifest.files.reduce((n,f)=>n+f.bytes,0),zipBytes:buffer.length,sha256},null,2))
