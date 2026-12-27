import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {sourceFiles,sourceManifest} from '../scripts/lib/source-bundle.mjs'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
test('minimal source retains required build/test files but excludes dependencies, secrets and output',()=>{
  const names=sourceFiles(root)
  for(const required of ['START_HERE.html','.gitattributes','docs/MODEL_CAPABILITIES.md','web/src/components/EndpointGroup.jsx','tests/fixtures/saas-server.mjs'])assert.ok(names.includes(required),required)
  assert.deepEqual(names.filter(file=>file.startsWith('tests/') && file.endsWith('.json')),['tests/e2e/package-lock.json','tests/e2e/package.json'])
  for(const required of ['package-lock.json','web/package-lock.json','tests/e2e/runtime.mjs','tests/e2e/package-lock.json','scripts/build-mac.sh','scripts/build-win.cmd','scripts/generate-build-info.mjs','desktop/main.cjs','build/icon.icns','START_HERE.md','docs/ARCHITECTURE_ROADMAP.md','web/shared/provider-registry.mjs','Dockerfile','docker-compose.yml','.dockerignore','.env.docker.example'])assert.ok(names.includes(required),required)
  for(const name of names)assert.doesNotMatch(name,/(^|\/)(node_modules|dist|release|output|\.local|\.git|technical-assets)(\/|$)|\.log$|\.DS_Store|^docs\/technical-assets|^build-info\.json$/)
  assert.ok(!names.includes('web/.env')&&!names.includes('.env'))
  const manifest=sourceManifest(root,names)
  assert.equal(manifest.application,'Image Studio')
  assert.equal(manifest.files.length,names.length)
  assert.ok(manifest.files.every(f=>/^[a-f0-9]{64}$/.test(f.sha256)))
})
test('non-login frontend templates never use type="password" to prevent password-manager autofill corruption',()=>{
  for(const file of sourceFiles(root).filter(name=>/^web\/(index\.html|src\/.*\.(jsx?|mjs))$/.test(name))){
    const source=fs.readFileSync(path.join(root,file),'utf8')
    assert.doesNotMatch(source,/type\s*=\s*["']password["']/,file)
  }
})
test('Mac one-command wrapper forwards safely, without losing bootstrap exit status', {skip:process.platform==='win32'},t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'image-new-one-command-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  fs.copyFileSync(path.join(root,'scripts/build-mac.sh'),path.join(dir,'build-mac.sh'))
  fs.writeFileSync(path.join(dir,'bootstrap-mac.sh'),'printf "%s\\n" "$@"\nexit 42\n')
  const result=spawnSync('/bin/bash',[path.join(dir,'build-mac.sh'),'--arch','x64','--install-node'],{encoding:'utf8'})
  assert.equal(result.status,42);assert.equal(result.stdout,'--pack\n--arch\nx64\n--install-node\n')
})
test('Mac build dry-run validates target formats before any installation', {skip:process.platform!=='darwin'},()=>{
  const call=args=>spawnSync('/bin/bash',[path.join(root,'scripts/build-mac.sh'),...args],{encoding:'utf8'})
  const plan=call(['--arch','arm64','--dry-run']);assert.equal(plan.status,0,plan.stderr);assert.match(plan.stdout,/package: dir,zip/)
  const invalid=call(['--targets','exe','--install-node','--dry-run']);assert.notEqual(invalid.status,0)
  assert.match(invalid.stderr,/Targets must/)
  assert.notEqual(call(['--skip-project-install','--dry-run']).status,0)
})
test('Windows one-command mode parses and dry-runs without running the installer', {skip:process.platform!=='win32'},()=>{
  const result=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts/bootstrap-win.ps1'),'-Pack','-Arch','arm64','-DryRun'],{encoding:'utf8',timeout:60000})
  assert.equal(result.status,0,result.stdout+result.stderr);assert.match(result.stdout,/package: nsis/)
})
