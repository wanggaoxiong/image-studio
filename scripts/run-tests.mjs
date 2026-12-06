// Explicit discovery avoids shell glob differences between Bash and Windows cmd.exe.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from './lib/tooling.mjs'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
try {
  run(process.execPath, ['--test', ...fs.readdirSync(path.join(root, 'tests')).filter(file => file.endsWith('.test.mjs')).sort().map(file => path.join(root, 'tests', file))], { cwd: root })
} catch (error) { console.error(error.message); process.exitCode = error.exitCode || 1 }
