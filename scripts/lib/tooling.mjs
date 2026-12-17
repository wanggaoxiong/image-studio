// Build-time utilities only. Never accesses application data or credentials.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import os from 'node:os'

export const readJSON = file => JSON.parse(fs.readFileSync(file, 'utf8'))

export function checkTimeout(value = process.env.IMAGE_STUDIO_CHECK_TIMEOUT_MS ?? process.env.IMAGE_NEW_CHECK_TIMEOUT_MS) {
  if (value === undefined) return 180000
  if (!/^\d+$/.test(String(value)) || Number(value) < 1000 || Number(value) > 600000) {
    throw new Error('IMAGE_STUDIO_CHECK_TIMEOUT_MS / IMAGE_NEW_CHECK_TIMEOUT_MS must be an integer from 1000 to 600000 (milliseconds).')
  }
  return Number(value)
}

export function timed(label, fn) {
  const started = Date.now()
  console.log(`[check] ${label}...`)
  try {
    const result = fn()
    console.log(`[ok] ${label} (${((Date.now() - started) / 1000).toFixed(1)}s)`)
    return result
  } catch (error) {
    console.error(`[failed] ${label} (${((Date.now() - started) / 1000).toFixed(1)}s)`)
    throw error
  }
}

export function prepareDependencyScope(scope, verify, install) {
  try { verify() } catch (error) {
    // A slow machine/filesystem is not evidence of a corrupt installation.
    if (error.code === 'ETIMEDOUT') throw error
    console.log(`[setup] ${scope}: ${error.message}`)
    timed(`Install ${scope} dependencies`, install)
  }
}

export function hostArchitecture() {
  let machine = os.machine().toLowerCase()
  if (process.platform === 'win32') machine = (process.env.PROCESSOR_ARCHITEW6432 || process.env.PROCESSOR_ARCHITECTURE || machine).toLowerCase()
  if (process.platform === 'darwin' && spawnSync('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64'], { encoding: 'utf8', timeout: 5000 }).stdout?.trim() === '1') machine = 'arm64'
  return ({ aarch64: 'arm64', amd64: 'x64', x86_64: 'x64' })[machine] || machine
}

export function assertNode(version = process.versions.node) {
  const [major, minor] = version.replace(/^v/, '').split('.').map(Number)
  if (!(major > 22 || major === 22 && minor >= 12)) {
    throw new Error(`Node.js >=22.12.0 is required; found ${version}. Upgrade Node and reopen your terminal.`)
  }
}

export function normalizeArch(value = 'auto', host = process.arch) {
  const arch = value === 'auto' ? host : value
  if (!['arm64', 'x64'].includes(arch)) throw new Error(`Unsupported architecture "${value}". Use auto, arm64 or x64; x86/32-bit is not supported.`)
  return arch
}

export function parseOptions(argv, command) {
  const options = { platform: process.platform === 'darwin' ? 'mac' : 'win', arch: 'auto' }
  const flags = command === 'pack' ? ['skip-install', 'clean-release'] : command === 'bootstrap' ? ['skip-project-install'] : []
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '')
    if (argv[i] === `--${key}` && ['platform', 'arch', ...(command === 'pack' ? ['targets'] : [])].includes(key)) {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`Missing value for --${key}`)
      options[key] = argv[++i]
    } else if (argv[i] === `--${key}` && flags.includes(key)) options[key] = true
    else throw new Error(`Unknown argument: ${argv[i]}`)
  }
  if (!['mac', 'win'].includes(options.platform)) throw new Error('Platform must be mac or win.')
  options.arch = normalizeArch(options.arch)
  if (command === 'pack') {
    options.targets = (options.targets || (options.platform === 'mac' ? 'dir,zip,dmg' : 'nsis')).split(',')
    const allowed = options.platform === 'mac' ? ['dir', 'zip', 'dmg'] : ['dir', 'nsis']
    if (options.targets.some(target => !allowed.includes(target))) throw new Error(`Targets must be selected from ${allowed.join(', ')}.`)
    options.targets = [...new Set(options.targets)]
  }
  return options
}

export function assertHost(platform) {
  if (process.platform !== (platform === 'mac' ? 'darwin' : 'win32')) throw new Error(`Run the ${platform} scripts on ${platform === 'mac' ? 'macOS' : 'Windows'}. Cross-OS packaging is not supported by these scripts.`)
}

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.error || result.status !== 0) {
    const details = [result.stderr, result.stdout].filter(Boolean).map(value => String(value).trim()).join('\n').slice(-3000)
    const error = new Error(`${path.basename(command)} ${args.join(' ')} failed: ${result.error?.message || result.signal || `exit ${result.status}`}${details ? `\n${details}` : ''}`)
    error.exitCode = result.status || 1
    error.code = result.error?.code
    if (error.code === 'ETIMEDOUT') error.message += '\nCheck timed out; this does not prove dependencies are broken. Retry doctor, or increase IMAGE_NEW_CHECK_TIMEOUT_MS (maximum 600000). No automatic reinstall for a timeout.'
    throw error
  }
  return result
}

export function npmCli(execPath = process.execPath, npmExecPath = process.env.npm_execpath, searchPath = process.env.PATH || '') {
  // Use npm bundled with the selected Node first, avoiding npm.ps1 execution
  // policy and cmd.exe startup. Keep a fallback for custom version managers.
  const executable = fs.realpathSync(execPath)
  const bin = path.dirname(executable)
  return [
    path.join(bin, 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js'),
    npmExecPath,
    ...searchPath.split(path.delimiter).filter(Boolean).map(dir => {
      try {
        const candidate = fs.realpathSync(path.join(dir, process.platform === 'win32' ? 'npm.cmd' : 'npm'))
        return process.platform === 'win32'
          ? path.join(path.dirname(candidate), 'node_modules/npm/bin/npm-cli.js')
          : path.basename(candidate) === 'npm-cli.js' ? candidate : undefined
      } catch { return undefined }
    }),
  ].find(file => file && fs.existsSync(file))
}

export function npm(args, cwd, options = {}) {
  const cli = npmCli()
  if (cli) return run(process.execPath, [cli, ...args], { cwd, ...options })
  if (process.platform === 'win32') {
    // Only internal, fixed npm arguments reach cmd.exe; paths travel through cwd.
    if (args.some(arg => !/^[\w:./=-]+$/.test(arg))) throw new Error('Unsafe npm argument.')
    return run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm ${args.join(' ')}`], { cwd, ...options })
  }
  return run('npm', args, { cwd, ...options })
}

export function installFingerprint(root) {
  return createHash('sha256').update(fs.readFileSync(path.join(root, 'package.json')))
    .update(fs.readFileSync(path.join(root, 'package-lock.json')))
    .update(`${process.platform}/${process.arch}/${process.versions.node.split('.')[0]}`).digest('hex')
}

export function stampInstall(root) {
  fs.writeFileSync(path.join(root, 'node_modules', '.image-new-install.json'), JSON.stringify({ fingerprint: installFingerprint(root) }))
}

export function dependencyIssues(root, { checkStamp = true } = {}) {
  const issues = []
  try {
    if (checkStamp && readJSON(path.join(root, 'node_modules', '.image-new-install.json')).fingerprint !== installFingerprint(root)) issues.push('package/lockfile, host architecture or Node major changed')
  } catch { if (checkStamp) issues.push('no verified install record; run bootstrap once') }
  try {
    const manifest = readJSON(path.join(root, 'package.json')), lock = readJSON(path.join(root, 'package-lock.json'))
    for (const name of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })) {
      try {
        const installed = readJSON(path.join(root, 'node_modules', name, 'package.json'))
        if (installed.version !== lock.packages[`node_modules/${name}`]?.version) issues.push(`${name}: installed version differs from lockfile`)
      } catch { issues.push(`${name}: missing`) }
    }
  } catch (error) { issues.push(error.message) }
  return issues
}

export function validateDependencies(root, { checkStamp = true } = {}) {
  const issues = dependencyIssues(root, { checkStamp })
  if (issues.length) throw new Error(`${root}: ${issues.join('; ')}`)
  timed(`npm dependency tree: ${root} (limit ${checkTimeout() / 1000}s)`, () =>
    npm(['ls', '--depth=0'], root, { stdio: 'pipe', timeout: checkTimeout() }))
}

export function electronExecutable(root) {
  // Electron 44's module entry can auto-download a missing binary. Resolve only
  // metadata here so doctor remains read-only, even for an incomplete install.
  const packageFile = createRequire(path.join(root, 'package.json')).resolve('electron/package.json')
  const dist = path.join(path.dirname(packageFile), 'dist')
  const relative = fs.readFileSync(path.join(path.dirname(packageFile), 'path.txt'), 'utf8').trim()
  const executable = path.resolve(dist, relative)
  if (!relative || path.relative(dist, executable).startsWith('..') || path.isAbsolute(relative)) throw new Error('Invalid Electron path.txt; reinstall desktop dependencies.')
  if (!fs.statSync(executable).isFile()) throw new Error('Electron executable is missing. Run npm run install:desktop.')
  return executable
}

export function verifyElectron(root) {
  const result = run(electronExecutable(root), ['-e', 'console.log(JSON.stringify({version:process.versions.electron,arch:process.arch}))'], {
    cwd: root, stdio: 'pipe', encoding: 'utf8', timeout: checkTimeout(), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  const info = JSON.parse(result.stdout.trim()), expected = readJSON(path.join(root, 'node_modules/electron/package.json')).version
  if (info.version !== expected || info.arch !== process.arch) throw new Error(`Electron binary ${info.version}/${info.arch} does not match ${expected}/${process.arch}. Reinstall desktop dependencies.`)
  return info
}

export const brandFiles = platform => [
  'build/icon.ico', 'build/icon.svg', 'web/public/favicon.svg',
  'web/public/apple-touch-icon.png', 'web/public/studio-192.png', 'web/public/studio-512.png',
  ...[16, 32, 64, 128, 256, 512, 1024].map(size => `build/png/icon-${size}.png`),
  ...(platform === 'darwin' ? ['build/icon.icns'] : []),
]

export function missingBrandFiles(root, platform = process.platform) {
  return brandFiles(platform).filter(file => {
    try { const info = fs.statSync(path.join(root, file)); return !info.isFile() || info.size === 0 } catch { return true }
  })
}

export function pythonWithPillow() {
  const candidates = process.platform === 'win32' ? [['py', ['-3']], ['python', []], ['python3', []]] : [['python3', []], ['python', []]]
  return candidates.find(([command, args]) => spawnSync(command, [...args, '-c', 'from PIL import Image, ImageDraw, ImageFilter'], { stdio: 'ignore', timeout: 15000 }).status === 0)
}

export function verifyWeb(root) {
  run(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--version'], { cwd: root, stdio: 'pipe', timeout: checkTimeout() })
}

export function checkEnvironment(root, platform, arch) {
  assertNode(); assertHost(platform)
  console.log(`[project] ${root}`)
  console.log(`[host] physical ${hostArchitecture()}; Node ${process.platform}/${process.arch}; target ${platform}/${arch}`)
  console.log(`[runtime] Node ${process.versions.node}: ${process.execPath}`)
  console.log(`[runtime] npm CLI: ${npmCli() || 'PATH lookup (no bundled npm CLI found)'}`)
  console.log(`[limits] Per executable/dependency check: ${checkTimeout() / 1000}s; installations/builds are not limited by this setting.`)
  if (hostArchitecture() !== process.arch) console.log('[note] Node runs under a different architecture than the host. auto follows Node, not physical hardware.')
  if (arch !== process.arch) console.log('[note] Target differs from Node architecture. Packaging is not proof of running on target hardware.')
  const errors = []
  const check = (label, fn) => {
    try { timed(label, fn) } catch (error) { errors.push(`${label}: ${error.message}`); console.error(`[issue] ${errors.at(-1)}`) }
  }
  check('npm', () => {
    const result = npm(['--version'], root, { stdio: 'pipe', encoding: 'utf8', timeout: checkTimeout() })
    console.log(`[runtime] npm version: ${result.stdout.trim()}`)
  })
  check('Desktop dependencies', () => validateDependencies(root))
  check('Web dependencies', () => validateDependencies(path.join(root, 'web')))
  check('Electron binary', () => verifyElectron(root))
  check('Vite executable', () => verifyWeb(root))
  check('Brand assets', () => {
    const missing = missingBrandFiles(root)
    if (missing.length) throw new Error(`${missing.join(', ')}. ${pythonWithPillow() ? 'Run npm run generate:brand.' : 'Restore committed assets, or install Python 3 + Pillow.'}`)
  })
  if (platform === 'mac') check('hdiutil', () => run('/usr/bin/hdiutil', ['help'], { stdio: 'pipe', timeout: checkTimeout() }))
  if (platform === 'win') console.log('[note] Windows Developer Mode may be required for electron-builder symlink extraction. Signing is not configured.')
  if (errors.length) throw new Error('Environment is not ready. Resolve the items above; run bootstrap for project dependencies.')
  console.log('[ready] Build prerequisites passed. No installer has been built or target-device tested.')
}
