import fs from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { readJSON, run } from './tooling.mjs'

const owner = 'image-studio-build-v1'

// Do not follow user-created symlinks/junctions when cleaning or writing releases.
export function targetDirectory(root, platform, arch) {
  if (!['mac', 'win'].includes(platform) || !['arm64', 'x64'].includes(arch)) throw new Error('Invalid build target.')
  let directory = root
  for (const part of ['release', 'builds', `${platform}-${arch}`]) {
    directory = path.join(directory, part)
    if (fs.existsSync(directory) || (() => { try { return fs.lstatSync(directory).isSymbolicLink() } catch { return false } })()) {
      const info = fs.lstatSync(directory)
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Unsafe output directory: ${directory}`)
    } else fs.mkdirSync(directory)
  }
  return directory
}

export function cleanTarget(directory) {
  // Only this tool's completed/failed runs for this target are eligible.
  // Never clear release/, legacy packages, other targets, or unknown folders.
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue
    const folder = path.join(directory, entry.name), marker = path.join(folder, 'build-run.json')
    let record
    try {
      if (fs.lstatSync(marker).isSymbolicLink()) continue
      record = readJSON(marker)
    } catch { continue }
    if (record.owner === owner && record.target === path.basename(directory)) fs.rmSync(folder, { recursive: true })
  }
}

export function newBuildRun(root, options) {
  const directory = targetDirectory(root, options.platform, options.arch)
  if (options['clean-release']) cleanTarget(directory)
  const version = readJSON(path.join(root, 'package.json')).version
  if (!/^[\w.+-]+$/.test(version)) throw new Error('Invalid package version for output path.')
  const output = path.join(directory, `${version}-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`)
  fs.mkdirSync(output)
  const record = { owner, target: path.basename(directory), version, targets: options.targets, startedAt: new Date().toISOString(), status: 'building' }
  fs.writeFileSync(path.join(output, 'build-run.json'), JSON.stringify(record, null, 2))
  return { output, record }
}

export function builderArgs(options, output) {
  return [options.platform === 'mac' ? '--mac' : '--win', ...options.targets, `--${options.arch}`,
    `--config.directories.output=${output}`, '--config.artifactName=${productName}-${version}-${os}-${arch}.${ext}']
}

function sha256(file) {
  const hash = createHash('sha256'), fd = fs.openSync(file, 'r'), buffer = Buffer.alloc(1024 * 1024)
  try { let count; while ((count = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, count)) }
  finally { fs.closeSync(fd) }
  return hash.digest('hex')
}

export function verifyArtifacts(output, options, execute = run) {
  const entries = fs.readdirSync(output, { withFileTypes: true })
  const files = entries.filter(entry => entry.isFile() && /\.(dmg|zip|exe|blockmap|yml)$/.test(entry.name)).map(entry => entry.name)
  for (const target of options.targets.filter(target => target !== 'dir')) {
    const suffix = target === 'nsis' ? '.exe' : `.${target}`
    const matching = files.filter(file => file.endsWith(suffix) && fs.statSync(path.join(output, file)).size > 0)
    if (!matching.length) throw new Error(`No nonempty ${suffix} artifact from this build.`)
    if (target === 'dmg') for (const file of matching) execute('/usr/bin/hdiutil', ['verify', path.join(output, file)], { stdio: 'pipe' })
  }
  // Verify the unpacked application too: an installer alone is not proof of target architecture.
  const product = options.productName || 'Image Studio'
  let application
  for (const entry of entries.filter(entry => entry.isDirectory())) {
    const candidate = options.platform === 'mac' ? path.join(output, entry.name, `${product}.app`) : path.join(output, entry.name, `${product}.exe`)
    if (fs.existsSync(candidate)) { application = candidate; break }
  }
  if (!application) throw new Error('This build did not produce an unpacked application.')
  if (options.platform === 'mac') {
    const executable = path.join(application, 'Contents/MacOS', product)
    const result = execute('/usr/bin/lipo', ['-archs', executable], { stdio: 'pipe', encoding: 'utf8' })
    const expected = options.arch === 'x64' ? 'x86_64' : 'arm64'
    if (!result.stdout.trim().split(/\s+/).includes(expected)) throw new Error(`Packaged app is not ${options.arch}.`)
  } else {
    const fd = fs.openSync(application, 'r')
    try {
      const dos = Buffer.alloc(64), pe = Buffer.alloc(6)
      fs.readSync(fd, dos, 0, 64, 0)
      if (dos.toString('ascii', 0, 2) !== 'MZ') throw new Error('Invalid Windows executable.')
      fs.readSync(fd, pe, 0, 6, dos.readUInt32LE(60))
      if (pe.readUInt32LE(0) !== 0x4550 || pe.readUInt16LE(4) !== (options.arch === 'arm64' ? 0xaa64 : 0x8664)) throw new Error(`Packaged Windows executable is not ${options.arch}.`)
    } finally { fs.closeSync(fd) }
  }
  return { application: path.relative(output, application), files: files.map(file => ({ path: file, bytes: fs.statSync(path.join(output, file)).size, sha256: sha256(path.join(output, file)) })) }
}

export function performBuild(root, options, { buildWeb, buildInstaller, verify = verifyArtifacts }) {
  const { output, record } = newBuildRun(root, options)
  console.log(`[build] New output directory: ${output}`)
  try {
    buildWeb() // exactly once for all requested formats
    buildInstaller(builderArgs(options, output))
    const artifacts = verify(output, options)
    Object.assign(record, { status: 'complete', finishedAt: new Date().toISOString(), ...artifacts })
    console.log(`[done] Verified artifacts: ${output}`)
    return output
  } catch (error) {
    Object.assign(record, { status: 'failed', finishedAt: new Date().toISOString(), error: error.message })
    console.error(`[failed] Partial output retained for diagnosis only: ${output}`)
    throw error // Never substitute an old DMG or turn failure into success.
  } finally {
    fs.writeFileSync(path.join(output, 'build-run.json'), JSON.stringify(record, null, 2))
  }
}
