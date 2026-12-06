import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertNode, npm, run } from './lib/tooling.mjs'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
try {
  assertNode()
  npm(['ci'], path.join(root, 'tests/e2e'))
  // Tests use full Chromium's headless mode; avoid a second headless-shell download.
  run(process.execPath, [path.join(root, 'tests/e2e/node_modules/playwright/cli.js'), 'install', 'chromium', '--no-shell'], { cwd: root })
} catch (error) { console.error(error.message); process.exitCode = error.exitCode || 1 }
