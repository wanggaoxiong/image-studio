import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertHost, assertNode, checkEnvironment, checkTimeout, prepareDependencyScope, npm, parseOptions, run, validateDependencies, verifyElectron, verifyWeb } from './lib/tooling.mjs'
import { distributionOptions, verifyDistribution } from './lib/distribution.mjs'
import { performBuild, verifyArtifacts } from './lib/packaging.mjs'
import { installDependencies } from './install-deps.mjs'
import { ensureBrandAssets } from './ensure-brand-assets.mjs'
import { writeBuildInfo } from './generate-build-info.mjs'
import { verifiedElectronArchive } from './lib/electron-cache.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
function prepareDependencies() {
  for (const scope of ['desktop', 'web']) {
    prepareDependencyScope(scope, () => {
      validateDependencies(scope === 'desktop' ? root : path.join(root, 'web'))
      if (scope === 'desktop') verifyElectron(root); else verifyWeb(root)
    }, () => installDependencies(root, scope))
  }
}

export function main(args = process.argv.slice(2)) {
  const [command, ...argv] = args
  if (!['doctor', 'bootstrap', 'pack'].includes(command)) throw new Error('Usage: node scripts/project-tools.mjs doctor|bootstrap|pack --platform mac|win --arch auto|arm64|x64')
  assertNode()
  checkTimeout()
  const options = parseOptions(argv, command)
  assertHost(options.platform)
  console.log(`[tools] ${command}; project root: ${root}`)
  if (command === 'doctor') return checkEnvironment(root, options.platform, options.arch)
  // Builds share web/dist and node_modules, so protect all mutating build operations.
  const lockDir = path.join(root, '.local')
  fs.mkdirSync(lockDir, { recursive: true })
  const lock = path.join(lockDir, 'project-build.lock')
  let fd
  try { fd = fs.openSync(lock, 'wx') } catch (error) {
    if (error.code !== 'EEXIST') throw error
    throw new Error('Another bootstrap/build may be running (.local/project-build.lock). If a previous process crashed, confirm it has stopped before removing this lock.')
  }
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }))
    if (!(options['skip-install'] || options['skip-project-install'])) prepareDependencies()
    ensureBrandAssets(root)
    if (command === 'bootstrap' && options['skip-project-install']) {
      console.log('[done] Project dependency installation skipped explicitly. Run doctor before packaging.')
      return
    }
    checkEnvironment(root, options.platform, options.arch)
    if (command === 'bootstrap') return
    // Fail before packaging if regression tests or runtime syntax checks fail.
    run(process.execPath, ['--check', 'desktop/main.cjs'], { cwd: root })
    run(process.execPath, ['--check', 'desktop/server.mjs'], { cwd: root })
    npm(['test'], root)
    const distribution = distributionOptions(options.platform)
    const archive = verifiedElectronArchive(root, options)
    return performBuild(root, options, {
      buildWeb: () => {
        writeBuildInfo(root)
        npm(['run', 'build'], path.join(root, 'web'))
      },
      verify(output, build) {
        const result = verifyArtifacts(output, { ...build, productName: distribution.productName })
        if (distribution.stable) verifyDistribution(output, result, build.platform)
        return { ...result, distribution: distribution.stable ? 'verified-signature' : 'candidate' }
      },
      buildInstaller: args => {
        try {
          run(process.execPath, [path.join(root, 'node_modules/electron-builder/cli.js'), ...args, ...distribution.args, '--publish', 'never',
            ...(archive ? [`--config.electronDist=${archive.file}`] : [])], { cwd: root })
        } catch(error) {
          console.error('[hint] If builder reports ENETUNREACH / ETIMEDOUT, inspect the download step and your approved network/proxy. A ready doctor does not prove remote resources are reachable. Do not disable TLS or checksum verification.')
          throw error
        }
      },
    })
  } finally { fs.closeSync(fd); fs.unlinkSync(lock) }
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (error) { console.error(`[tools] ${error.message}`); process.exitCode = error.exitCode || 1 }
}
