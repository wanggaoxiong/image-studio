// Maintainer command: run after bootstrap. Building the extracted source does not use JSZip here.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sourceFiles, sourceManifest } from './lib/source-bundle.mjs'

function parseArgs(argv) {
  const options = { outDir: '', tag: '', overwrite: false }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out-dir') {
      if (!argv[i + 1]) throw new Error('Missing value for --out-dir')
      options.outDir = argv[++i]
    } else if (argv[i] === '--tag') {
      if (!argv[i + 1]) throw new Error('Missing value for --tag')
      options.tag = argv[++i]
    } else if (argv[i] === '--overwrite') {
      options.overwrite = true
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`)
    }
  }
  return options
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cli = parseArgs(process.argv.slice(2))
const JSZip = createRequire(path.join(root, 'web/package.json'))('jszip')
const names = sourceFiles(root)
const manifest = sourceManifest(root, names)
const zip = new JSZip()
const versionLabel = cli.tag ? cli.tag.replace(/^v/, '') : `${manifest.version}-${new Date().toISOString().slice(0, 10)}`
const safeLabel = versionLabel.replace(/[^\w.-]+/g, '-')
const name = `Image-Studio-source-${safeLabel}`
const targetDir = cli.outDir ? path.resolve(root, cli.outDir) : path.resolve(root, 'output', 'source-bundles')
const output = path.resolve(targetDir, `${name}.zip`)

for (const file of names) {
  const stat = fs.statSync(path.join(root, file))
  zip.file(`Image-Studio/${file}`, fs.readFileSync(path.join(root, file)), {
    date: stat.mtime,
    unixPermissions: /\.sh$/.test(file) ? 0o100755 : 0o100644,
  })
}
zip.file('Image-Studio/SOURCE_MANIFEST.json', JSON.stringify(manifest, null, 2))
fs.mkdirSync(path.dirname(output), { recursive: true })
if (!cli.overwrite && fs.existsSync(output)) throw new Error(`Refusing to overwrite ${output}`)
const buffer = await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'DEFLATE', compressionOptions: { level: 9 } })
fs.writeFileSync(output, buffer, { flag: cli.overwrite ? 'w' : 'wx' })
const sha256 = createHash('sha256').update(buffer).digest('hex')
fs.writeFileSync(`${output}.sha256`, `${sha256}  ${path.basename(output)}\n`, { flag: cli.overwrite ? 'w' : 'wx' })
console.log(JSON.stringify({ output, files: names.length, sourceBytes: manifest.files.reduce((n, f) => n + f.bytes, 0), zipBytes: buffer.length, sha256 }, null, 2))
