import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertNode, npm, run, stampInstall, validateDependencies, verifyElectron, verifyWeb } from './lib/tooling.mjs'

export function installDependencies(root, scope) {
  assertNode()
  if (!['desktop', 'web'].includes(scope)) throw new Error('Install scope must be desktop or web.')
  const cwd = scope === 'web' ? path.join(root, 'web') : root
  const env = { ...process.env, ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/' }
  npm(['ci'], cwd, { env })
  if (scope === 'desktop') {
    run(process.execPath, [path.join(root, 'node_modules/electron/install.js')], { cwd, env })
    verifyElectron(root)
  } else verifyWeb(root)
  validateDependencies(cwd, { checkStamp: false })
  stampInstall(cwd)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { installDependencies(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), process.argv[2]) }
  catch (error) { console.error(`[install] ${error.message}`); process.exitCode = error.exitCode || 1 }
}
