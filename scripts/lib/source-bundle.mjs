import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
const files = ['package.json','package-lock.json','.gitignore','.gitattributes','.dockerignore','.env.docker.example','Dockerfile','docker-compose.yml','deploy/listingworker.env.example','README.md','START_HERE.md','START_HERE.html',
  'tests/e2e/package.json','tests/e2e/package-lock.json',
  'web/package.json','web/package-lock.json','web/index.html','web/ops/index.html','web/vite.config.js','web/server.js','web/.env.example',
  'build/icon.ico','build/icon.icns','build/icon.svg',
  'docs/ARCHITECTURE_ROADMAP.md','docs/BUILDING.md','docs/MODEL_CAPABILITIES.md','docs/WORKFLOW_GUIDE.md','docs/WORKSPACE_3.md','docs/CATALOG_LIFECYCLE.md','docs/PROJECT_TEMPLATE_GUIDE.md']
const trees = {'desktop':/\.(cjs|mjs)$/,'deploy':/\.(mjs|sh|yml|yaml|md)$/,'web/src':/\.(jsx?|mjs|css|svg|png)$/,'web/shared':/\.mjs$/,'web/public':/\.(svg|png|ico|webmanifest|js)$/,
  'build/png':/\.png$/,'scripts':/\.(mjs|sh|ps1|cmd|py)$/,'tests':/\.mjs$/}
const forbidden = new Set(['node_modules','.git','.local','release','output','dist','__pycache__','.playwright-cli','technical-assets','build-info.json'])
export function sourceFiles(root) {
  const found=new Set()
  const add=relative=>{const stat=fs.lstatSync(path.join(root,relative));if(stat.isSymbolicLink()||!stat.isFile())throw new Error(`Unsafe source entry: ${relative}`);found.add(relative)}
  for(const file of files)add(file)
  function walk(relative,pattern) {
    for(const entry of fs.readdirSync(path.join(root,relative),{withFileTypes:true})) {
      if(forbidden.has(entry.name)||entry.name.startsWith('.')||entry.name==='bootstrap-surface.log')continue
      const target=`${relative}/${entry.name}`
      if(entry.isSymbolicLink())throw new Error(`Source symlink is not allowed: ${target}`)
      if(entry.isDirectory())walk(target,pattern)
      else if(entry.isFile()&&pattern.test(entry.name))add(target)
    }
  }
  for(const [tree,pattern] of Object.entries(trees))walk(tree,pattern)
  return [...found].sort()
}
export function sourceManifest(root, names) {
  return {schemaVersion:1,application:'Image Studio',version:JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version,
    files:names.map(file=>{const data=fs.readFileSync(path.join(root,file));return{path:file,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}})}
}
