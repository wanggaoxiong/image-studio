// Optional source-package integrity check; needs Node only, no npm dependencies.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
try {
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'SOURCE_MANIFEST.json'),'utf8'))
  if(manifest.schemaVersion!==1||!Array.isArray(manifest.files))throw new Error('Invalid source manifest.')
  for(const file of manifest.files) {
    if(typeof file.path!=='string'||file.path.includes('\\')||file.path.split('/').some(p=>p==='..'||p==='')||path.isAbsolute(file.path))throw new Error('Unsafe manifest path.')
    const target=path.join(root,file.path),data=fs.readFileSync(target)
    if(data.length!==file.bytes||createHash('sha256').update(data).digest('hex')!==file.sha256)throw new Error(`Source changed or incomplete: ${file.path}`)
  }
  console.log(`[ok] ${manifest.files.length} source files match the package manifest. This is an integrity check, not a digital signature.`)
}catch(error){console.error(error.message);process.exitCode=1}
