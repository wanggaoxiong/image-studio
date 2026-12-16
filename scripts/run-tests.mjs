// Explicit discovery avoids shell glob differences between Bash and Windows cmd.exe.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from './lib/tooling.mjs'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// These existing integration suites require a real TCP listener. The in-memory route test always runs.
const tcpCases = [
  'BYOM: isolated offline desktop HTTP', 'Multi-model Provider Adapters:', 'Phase 3 Web RBAC,', 'Guardian Sidecar:', 'Phase 4A SaaS Mode:',
  'BlobStore: externalizes', 'Multi-Domain Cloudflare Topology', 'Phase 4E End-to-End:', 'Phase 4F: SuperAdmin',
  'End-to-End SaaS Simulation', 'End-to-End OTA Pulse', 'End-to-End Web Project Blob',
  'isolated API integration', 'Ubuntu/Container topology',
]
const offline = process.argv.includes('--offline')
if (offline) console.log('Offline: excluding real TCP integration tests; use npm test for the full suite.')
const options = offline ? [`--test-skip-pattern=^(${tcpCases.join('|')})`] : []
try {
  run(process.execPath, ['--test', ...options, ...fs.readdirSync(path.join(root, 'tests')).filter(file => file.endsWith('.test.mjs')).sort().map(file => path.join(root, 'tests', file))], { cwd: root })
} catch (error) { console.error(error.message); process.exitCode = error.exitCode || 1 }
