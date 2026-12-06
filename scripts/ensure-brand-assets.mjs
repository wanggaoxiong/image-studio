import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { missingBrandFiles, pythonWithPillow, run } from './lib/tooling.mjs'

export function ensureBrandAssets(root) {
  if (!missingBrandFiles(root).length) { console.log('[brand] All required platform assets are present.'); return }
  const python = pythonWithPillow()
  if (!python) throw new Error('Missing brand assets. Restore build/ and web/public/ from source control, or install Python 3 + Pillow. See docs/BUILDING.md; no global pip installation is performed automatically.')
  run(python[0], [...python[1], path.join(root, 'scripts/generate_brand_assets.py')], { cwd: root })
  const missing = missingBrandFiles(root)
  if (missing.length) throw new Error(`Brand generation incomplete: ${missing.join(', ')}`)
  console.log('[brand] Assets generated and verified.')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { ensureBrandAssets(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')) }
  catch (error) { console.error(`[brand] ${error.message}`); process.exitCode = error.exitCode || 1 }
}
