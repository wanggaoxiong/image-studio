import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { checkTimeout, npmCli, prepareDependencyScope, run } from '../scripts/lib/tooling.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const temporary = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-new-bootstrap-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('diagnostic timeout has safe defaults and rejects ambiguous values', () => {
  assert.equal(checkTimeout(undefined), process.env.IMAGE_NEW_CHECK_TIMEOUT_MS ? Number(process.env.IMAGE_NEW_CHECK_TIMEOUT_MS) : 180000)
  assert.equal(checkTimeout('300000'), 300000)
  for (const value of ['', '0', '-1', '999', '600001', 'Infinity', '30s', '1.5', ' 1000']) assert.throws(() => checkTimeout(value), /IMAGE_NEW_CHECK_TIMEOUT_MS/)
})

test('npm uses the selected Node installation before inherited npm_execpath', t => {
  const dir = temporary(t), executable = path.join(dir, 'node.exe')
  fs.writeFileSync(executable, '')
  const bundled = path.join(dir, 'node_modules/npm/bin/npm-cli.js')
  fs.mkdirSync(path.dirname(bundled), { recursive: true })
  fs.writeFileSync(bundled, '')
  const inherited = path.join(dir, 'other-npm.js')
  fs.writeFileSync(inherited, '')
  assert.equal(npmCli(executable, inherited, ''), fs.realpathSync(bundled))
  fs.unlinkSync(bundled)
  assert.equal(npmCli(executable, inherited, ''), inherited)
  assert.equal(npmCli(executable, null, ''), undefined)
})

test('timed out subprocess preserves its cause and actionable message', () => {
  assert.throws(() => run(process.execPath, ['-e', 'setTimeout(()=>{}, 30000)'], { stdio: 'pipe', timeout: 50 }), error => {
    assert.equal(error.code, 'ETIMEDOUT')
    assert.equal(error.exitCode, 1)
    assert.match(error.message, /IMAGE_NEW_CHECK_TIMEOUT_MS/)
    return true
  })
})

test('timeout never triggers dependency reinstall; missing dependencies do', () => {
  let installs = 0
  const install = () => { installs++ }
  const timeout = Object.assign(new Error('slow disk'), { code: 'ETIMEDOUT' })
  assert.throws(() => prepareDependencyScope('test', () => { throw timeout }, install), /slow disk/)
  assert.equal(installs, 0)
  prepareDependencyScope('test', () => {}, install)
  assert.equal(installs, 0)
  prepareDependencyScope('test', () => { throw new Error('missing dependency') }, install)
  assert.equal(installs, 1)
  assert.throws(() => prepareDependencyScope('test', () => { throw new Error('missing') }, () => { throw new Error('install failed') }), /install failed/)
})

function macFixture(t, { node = true, npm = true, valid = true } = {}) {
  const dir = temporary(t)
  const script = (name, content) => fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${content}\n`, { mode: 0o755 })
  if (node) script('node', `case "$1" in
-p) case "$2" in process.arch) echo x64 ;; *) echo ${valid ? '24.14.1' : '20.0.0'} ;; esac; exit 0 ;;
-e) exit ${valid ? 0 : 1} ;;
*) printf '%s\\n' "$@"; exit 42 ;;
esac`)
  if (npm) script('npm', 'echo 11.0.0')
  script('brew', `echo BREW_MUST_NOT_RUN >&2; exit 99`)
  script('curl', `echo CURL_MUST_NOT_RUN >&2; exit 99`)
  return args => spawnSync('/bin/bash', [path.join(root, 'scripts/bootstrap-mac.sh'), ...args], {
    encoding: 'utf8', env: { ...process.env, PATH: `${dir}:/usr/bin:/bin` },
  })
}
const macOnly = { skip: process.platform !== 'darwin' }

test('mac bootstrap reuses a compatible runtime and preserves target/exit status', macOnly, t => {
  const result = macFixture(t)(['--arch', 'arm64'])
  assert.equal(result.status, 42, result.stderr)
  assert.match(result.stdout, /project-tools.mjs\nbootstrap\n--platform\nmac\n--arch\narm64/)
  assert.doesNotMatch(result.stderr, /MUST_NOT_RUN/)
})

test('mac dry-run never invokes project tooling or installers', macOnly, t => {
  const result = macFixture(t)(['--dry-run', '--upgrade-node', '--arch', 'x64'])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Install\/upgrade Homebrew node@24 for host/)
  assert.doesNotMatch(result.stdout + result.stderr, /MUST_NOT_RUN|project-tools.mjs/)
})

test('mac rejects old Node and broken npm without explicit upgrade consent', macOnly, t => {
  for (const config of [{ valid: false }, { npm: false }]) {
    const result = macFixture(t, config)([])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /--upgrade-node/)
    assert.doesNotMatch(result.stderr, /MUST_NOT_RUN/)
  }
})

test('mac missing Node requires consent; authorized dry-run does not install', macOnly, t => {
  const launch = macFixture(t, { node: false, npm: false })
  const denied = launch([])
  assert.equal(denied.status, 1)
  assert.match(denied.stderr, /--install-node/)
  const plan = launch(['--install-node', '--dry-run', '--arch', 'x64'])
  assert.equal(plan.status, 0, plan.stderr)
  assert.doesNotMatch(plan.stdout + plan.stderr, /MUST_NOT_RUN|project-tools.mjs/)
})

const winOnly = { skip: process.platform !== 'win32' }
function windowsBootstrap(args, env = process.env) {
  return spawnSync(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/bootstrap-win.ps1'), ...args,
  ], { encoding: 'utf8', env, timeout: 60000 })
}

test('Windows bootstrap parses and reuses CI Node in dry-run without mutation', winOnly, () => {
  const result = windowsBootstrap(['-DryRun', '-Arch', 'arm64'])
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /Reuse Node\/npm/)
})

test('Windows missing runtime dry-run chooses host installer, not target', winOnly, () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'))
  env.Path = path.join(process.env.SystemRoot, 'System32')
  env.PROCESSOR_ARCHITECTURE = 'ARM64'
  env.PROCESSOR_ARCHITEW6432 = 'ARM64'
  const result = windowsBootstrap(['-DryRun', '-InstallNode', '-Arch', 'x64'], env)
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /OpenJS.NodeJS.LTS for arm64/)
  assert.match(result.stdout, /No downloads, installs or project changes/)
})
