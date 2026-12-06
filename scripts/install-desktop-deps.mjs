// Backwards-compatible entry point.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installDependencies } from './install-deps.mjs'
try { installDependencies(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'desktop') }
catch (error) { console.error(`[install:desktop] ${error.message}`); process.exitCode = error.exitCode || 1 }
