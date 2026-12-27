import fs from 'node:fs'
import { resolveEffectiveBrandAssets, resolveBrandFaviconSvgString } from '../web/shared/brand-logo.mjs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { missingBrandFiles, pythonWithPillow, run } from './lib/tooling.mjs'

// A Windows checkout can use CRLF while JS template literals always produce LF.
export function matchesBrandSvg(file, expected) {
  const normalize = text => text.replaceAll('\r\n', '\n').trim()
  return fs.existsSync(file) && normalize(fs.readFileSync(file, 'utf8')) === normalize(expected)
}

export function ensureBrandAssets(root) {
  const svg = decodeURIComponent(resolveEffectiveBrandAssets(null, 'dark').logoUrl.split(',')[1])
  const icon = path.join(root, 'build/icon.svg')
  const favicon = path.join(root, 'web/public/favicon.svg')
  const fav = resolveBrandFaviconSvgString()
  if (matchesBrandSvg(icon, svg) && matchesBrandSvg(favicon, fav) && !missingBrandFiles(root).length && !process.argv.includes('--force')) { console.log('[brand] All required platform assets are present.'); return }
  const python = pythonWithPillow()
  if (!python) throw new Error('Missing brand assets. Restore build/ and web/public/ from source control, or install Python 3 + Pillow. See docs/BUILDING.md; no global pip installation is performed automatically.')
  fs.mkdirSync(path.dirname(icon), { recursive: true })
  fs.mkdirSync(path.dirname(favicon), { recursive: true })
  run(python[0], [...python[1], path.join(root, 'scripts/generate_brand_assets.py'), svg], { cwd: root })
  fs.writeFileSync(favicon, fav + '\n')
  fs.writeFileSync(icon, svg + '\n')
  const missing = missingBrandFiles(root)
  if (missing.length) throw new Error(`Brand generation incomplete: ${missing.join(', ')}`)
  console.log('[brand] Assets generated and verified.')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { ensureBrandAssets(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')) }
  catch (error) { console.error(`[brand] ${error.message}`); process.exitCode = error.exitCode || 1 }
}
