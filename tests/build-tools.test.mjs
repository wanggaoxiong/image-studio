import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { assertNode, normalizeArch, parseOptions, dependencyIssues, stampInstall, brandFiles, missingBrandFiles, electronExecutable, run } from '../scripts/lib/tooling.mjs'
import { targetDirectory, cleanTarget, newBuildRun, builderArgs, verifyArtifacts, performBuild } from '../scripts/lib/packaging.mjs'
import { browserOptions } from './e2e/runtime.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-new-build-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.5.0', devDependencies: { sample: '1.0.0' } }))
  fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/sample': { version: '1.0.0' } } }))
  fs.mkdirSync(path.join(dir, 'node_modules/sample'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'node_modules/sample/package.json'), '{"version":"1.0.0"}')
  return dir
}
const mac = { platform: 'mac', arch: 'x64', targets: ['dir', 'zip', 'dmg'] }

test('Node minimum version is enforced, not merely command presence', () => {
  for (const version of ['18.20.0', '20.19.0', '22.11.9', 'unknown']) assert.throws(() => assertNode(version), /22.12.0/)
  for (const version of ['22.12.0', '24.0.0', 'v22.13.1']) assert.doesNotThrow(() => assertNode(version))
})

test('architectures are explicit; x86 is never silently converted to x64', () => {
  assert.equal(normalizeArch('auto', 'arm64'), 'arm64')
  assert.equal(normalizeArch('x64', 'arm64'), 'x64')
  for (const arch of ['x86', 'ia32', 'x86_64', '../../x']) assert.throws(() => normalizeArch(arch), /Unsupported architecture/)
})

test('CLI rejects missing/unknown options and invalid target formats', () => {
  assert.equal(parseOptions(['--platform', 'mac', '--arch', 'x64'], 'pack').arch, 'x64')
  for (const args of [['--arch'], ['--arch', '--targets'], ['--typo'], ['--arch', 'x86'], ['--platform', 'linux'], ['--platform', 'win', '--targets', 'dmg']]) {
    assert.throws(() => parseOptions(args, 'pack'))
  }
  assert.deepEqual(parseOptions(['--platform', 'mac', '--targets', 'dir,zip,zip'], 'pack').targets, ['dir', 'zip'])
})

test('verified dependency stamp detects lockfile changes and incorrect installed versions', t => {
  const dir = fixture(t)
  assert.match(dependencyIssues(dir).join(), /no verified install/)
  stampInstall(dir)
  assert.deepEqual(dependencyIssues(dir), [])
  fs.appendFileSync(path.join(dir, 'package-lock.json'), '\n')
  assert.match(dependencyIssues(dir).join(), /changed/)
  stampInstall(dir)
  fs.writeFileSync(path.join(dir, 'node_modules/sample/package.json'), '{"version":"0.9.0"}')
  assert.match(dependencyIssues(dir).join(), /differs from lockfile/)
  fs.rmSync(path.join(dir, 'node_modules/sample'), { recursive: true })
  assert.match(dependencyIssues(dir).join(), /sample: missing/)
})

test('brand validation includes all PNG resources and macOS ICNS, including empty files', t => {
  const dir = fixture(t)
  for (const file of brandFiles('win32')) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), 'asset') }
  assert.deepEqual(missingBrandFiles(dir, 'win32'), [])
  assert.deepEqual(missingBrandFiles(dir, 'darwin'), ['build/icon.icns'])
  fs.writeFileSync(path.join(dir, 'build/png/icon-256.png'), '')
  assert.deepEqual(missingBrandFiles(dir, 'win32'), ['build/png/icon-256.png'])
})

test('resolving a missing Electron binary never executes the auto-download module', t => {
  const dir = fixture(t), electron = path.join(dir, 'node_modules/electron')
  fs.mkdirSync(electron)
  fs.writeFileSync(path.join(electron, 'package.json'), '{"name":"electron","main":"index.js"}')
  fs.writeFileSync(path.join(electron, 'index.js'), 'throw new Error("SIDE_EFFECT_DOWNLOAD")')
  fs.writeFileSync(path.join(electron, 'path.txt'), 'electron.exe')
  assert.throws(() => electronExecutable(dir), error => !error.message.includes('SIDE_EFFECT_DOWNLOAD'))
  fs.mkdirSync(path.join(electron, 'dist'))
  fs.writeFileSync(path.join(electron, 'dist/electron.exe'), 'binary')
  assert.equal(fs.realpathSync(electronExecutable(dir)), fs.realpathSync(path.join(electron, 'dist/electron.exe')))
})

test('builder receives target architecture and space-containing output as individual arguments', () => {
  const args = builderArgs(mac, '/tmp/space in project/new output')
  assert.deepEqual(args.slice(0, 5), ['--mac', 'dir', 'zip', 'dmg', '--x64'])
  assert.ok(args.includes('--config.directories.output=/tmp/space in project/new output'))
  assert.ok(args.some(arg => arg.includes('${arch}')))
})

test('build failure propagates and old DMG is not advertised as successful', t => {
  const dir = fixture(t)
  fs.mkdirSync(path.join(dir, 'release'))
  fs.writeFileSync(path.join(dir, 'release/old.dmg'), 'old package')
  let builds = 0, verified = false
  const failure = Object.assign(new Error('DMG failed'), { exitCode: 42 })
  assert.throws(() => performBuild(dir, mac, {
    buildWeb: () => builds++, buildInstaller: () => { throw failure }, verify: () => { verified = true },
  }), error => error === failure && error.exitCode === 42)
  assert.equal(builds, 1); assert.equal(verified, false)
  const target = targetDirectory(dir, 'mac', 'x64')
  const record = JSON.parse(fs.readFileSync(path.join(target, fs.readdirSync(target)[0], 'build-run.json')))
  assert.equal(record.status, 'failed')
  assert.equal(fs.readFileSync(path.join(dir, 'release/old.dmg'), 'utf8'), 'old package')
})

test('multi-format build compiles web once, packages once, then verifies new output', t => {
  const dir = fixture(t), calls = []
  const output = performBuild(dir, mac, {
    buildWeb: () => calls.push('web'), buildInstaller: args => { calls.push('builder'); assert.ok(args.includes('--x64')) },
    verify: (folder, options) => { calls.push('verify'); assert.equal(options.arch, 'x64'); assert.ok(fs.existsSync(folder)); return { files: [] } },
  })
  assert.deepEqual(calls, ['web', 'builder', 'verify'])
  assert.equal(JSON.parse(fs.readFileSync(path.join(output, 'build-run.json'))).status, 'complete')
})

test('cleanup only removes marked runs of the selected target', t => {
  const dir = fixture(t)
  const old = newBuildRun(dir, mac), other = newBuildRun(dir, { platform: 'win', arch: 'arm64', targets: ['nsis'] })
  const target = path.dirname(old.output)
  fs.mkdirSync(path.join(target, 'user-folder')); fs.writeFileSync(path.join(target, 'user-folder/keep.txt'), 'keep')
  fs.writeFileSync(path.join(dir, 'release/legacy.zip'), 'keep')
  cleanTarget(target)
  assert.equal(fs.existsSync(old.output), false)
  assert.equal(fs.existsSync(other.output), true)
  assert.equal(fs.existsSync(path.join(target, 'user-folder/keep.txt')), true)
  assert.equal(fs.existsSync(path.join(dir, 'release/legacy.zip')), true)
})

test('release directory symlinks/junctions are rejected before output cleanup', t => {
  const dir = fixture(t), outside = fixture(t)
  fs.symlinkSync(outside, path.join(dir, 'release'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => targetDirectory(dir, 'mac', 'arm64'), /Unsafe output/)
})

test('missing or empty current-run installers fail validation even with an unpacked app', t => {
  const dir = fixture(t)
  fs.mkdirSync(path.join(dir, 'mac/Image New Studio.app'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'empty.dmg'), '')
  assert.throws(() => verifyArtifacts(dir, { ...mac, targets: ['dmg'] }), /No nonempty/)
})

test('macOS artifact verification checks DMG and executable architecture', t => {
  const dir = fixture(t)
  fs.mkdirSync(path.join(dir, 'mac/Image New Studio.app'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'new.dmg'), 'disk image')
  const commands = []
  const artifacts = verifyArtifacts(dir, { ...mac, targets: ['dmg'] }, (command, args) => { commands.push([command, ...args]); return { stdout: 'x86_64\n' } })
  assert.equal(commands[0][1], 'verify')
  assert.equal(commands[1][1], '-archs')
  assert.equal(artifacts.files[0].sha256.length, 64)
  assert.throws(() => verifyArtifacts(dir, { ...mac, targets: ['dir'] }, () => ({ stdout: 'arm64' })), /not x64/)
})

test('Windows app PE machine must match requested architecture', t => {
  const dir = fixture(t), folder = path.join(dir, 'win-arm64-unpacked')
  fs.mkdirSync(folder)
  const exe = Buffer.alloc(128); exe.write('MZ'); exe.writeUInt32LE(80, 60); exe.writeUInt32LE(0x4550, 80); exe.writeUInt16LE(0xaa64, 84)
  fs.writeFileSync(path.join(folder, 'Image New Studio.exe'), exe)
  assert.ok(verifyArtifacts(dir, { platform: 'win', arch: 'arm64', targets: ['dir'] }).application.endsWith('.exe'))
  assert.throws(() => verifyArtifacts(dir, { platform: 'win', arch: 'x64', targets: ['dir'] }), /not x64/)
})

test('command failure and CLI argument errors have nonzero exit status', () => {
  assert.throws(() => run(process.execPath, ['-e', 'process.exit(42)'], { stdio: 'pipe' }), error => error.exitCode === 42)
  const result = spawnSync(process.execPath, ['scripts/project-tools.mjs', 'pack', '--arch', 'x86'], { cwd: root, encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /x86\/32-bit is not supported/)
})

test('macOS wrappers forward architecture and preserve child failure status', { skip: process.platform !== 'darwin' }, t => {
  const dir = fixture(t), bin = path.join(dir, 'bin')
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'node'), '#!/bin/sh\nprintf "%s\\n" "$@"\nexit 42\n', { mode: 0o755 })
  for (const command of ['doctor', 'pack']) {
    const result = spawnSync('/bin/bash', [path.join(root, `scripts/${command}-mac.sh`), '--arch', 'x64'], {
      encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    })
    assert.equal(result.status, 42)
    assert.match(result.stdout, new RegExp(`project-tools.mjs\\n${command}\\n--platform\\nmac\\n--arch\\nx64`))
  }
})

test('E2E runtime has no personal install paths and is not part of shipped app files', () => {
  for (const file of fs.readdirSync(path.join(root, 'tests/e2e')).filter(file => file.endsWith('.mjs'))) {
    const source = fs.readFileSync(path.join(root, 'tests/e2e', file), 'utf8')
    assert.doesNotMatch(source, /\/opt\/homebrew|\/Applications\/Microsoft Edge|dist\/Electron\.app/)
  }
  assert.equal(browserOptions().headless, true)
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json')))
  assert.equal(manifest.build.files.some(file => /tests|scripts/.test(file)), false)
})
