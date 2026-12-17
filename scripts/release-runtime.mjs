import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { sourceFiles, sourceManifest } from './lib/source-bundle.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const JSZip = createRequire(path.join(root, 'web/package.json'))('jszip')
const out = path.resolve(process.argv[2] || 'output/runtime')
const read = name => fs.readFileSync(path.join(root, name))
const json = name => JSON.parse(read(name))
const version = json('package.json').version
for (const prefix of ['', 'web/']) {
  const lock = json(`${prefix}package-lock.json`)
  if ([lock.version, lock.packages[''].version, json(`${prefix}package.json`).version].some(v => v !== version)) throw new Error('版本与锁文件不一致')
}
const info = json('build-info.json')
if (info.version !== version || (info.gitTag && info.gitTag !== `v${version}` && !info.gitTag.startsWith(`v${version}-`))) throw new Error('请重新生成与版本一致的构建信息')
const names = sourceFiles(root).filter(file => /^(desktop\/(lib|providers)\/|desktop\/server\.mjs|web\/shared\/|deploy\/|scripts\/(verify-source|lib\/source-bundle)\.mjs|package\.json|docker-compose\.yml|\.env\.docker\.example)/.test(file))
names.push('build-info.json')
const dist = path.join(root, 'web/dist')
for (const relative of fs.readdirSync(dist, { recursive: true })) {
  const stat = fs.lstatSync(path.join(dist, relative))
  if (stat.isDirectory()) continue
  if (!stat.isFile() || !/^[a-zA-Z0-9_./-]+\.(js|css|html|webmanifest|svg|png|ico|woff2?)$/.test(relative.replaceAll('\\', '/'))) throw new Error(`未知前端产物 ${relative}`)
  names.push('web/dist/' + relative.replaceAll('\\', '/'))
}
if (!names.includes('web/dist/index.html')) throw new Error('请先构建 Web')
const zip = new JSZip()
for (const file of names) zip.file(`Image-Studio/${file}`, read(file))
zip.file('Image-Studio/SOURCE_MANIFEST.json', JSON.stringify(sourceManifest(root, names), null, 2))
const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
const filename = `Image-Studio-server-${info.gitTag || version}.zip`
fs.mkdirSync(out, { recursive: true })
fs.writeFileSync(path.join(out, filename), bytes, { flag: 'wx' })
fs.writeFileSync(path.join(out, filename + '.sha256'), `${createHash('sha256').update(bytes).digest('hex')}  ${filename}\n`, { flag: 'wx' })
console.log(`${filename}: ${names.length} files`)
