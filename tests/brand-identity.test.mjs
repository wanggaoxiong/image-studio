import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureBrandAssets, matchesBrandSvg } from '../scripts/ensure-brand-assets.mjs'
import { brandFiles } from '../scripts/lib/tooling.mjs'
import { resolveBrandFaviconSvgString, resolveEffectiveBrandAssets, followsBrandAccent, LOGO_GEOMETRIES } from '../web/shared/brand-logo.mjs'

test('official artwork and web favicon match the runtime master', () => {
  assert.ok(matchesBrandSvg('build/icon.svg', decodeURIComponent(resolveEffectiveBrandAssets(null,'dark').logoUrl.split(',')[1])))
  assert.ok(matchesBrandSvg('web/public/favicon.svg', resolveBrandFaviconSvgString()))
})

test('Windows CRLF checkout reuses both SVGs without regeneration but rejects artwork changes', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-brand-crlf-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const originals = new Map()
  for (const file of brandFiles(process.platform)) {
    const target = path.join(dir, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (!file.endsWith('.svg')) {
      fs.copyFileSync(file, target)
      continue
    }
    const svg = fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n')
    fs.writeFileSync(target, svg)
    originals.set(target, svg)
  }
  ensureBrandAssets(dir)
  for (const [file, svg] of originals) {
    assert.equal(fs.readFileSync(file, 'utf8'), svg)
    assert.equal(matchesBrandSvg(file, svg.replace('</svg>', '<circle/></svg>')), false)
  }
})

test('linked logo changes with accent while legacy, upload and independent logos are preserved', () => {
  assert.equal(followsBrandAccent(null), true)
  for (const { id: geometry } of LOGO_GEOMETRIES) for (const theme of ['light','dark']) {
    const spec = { geometry, paletteId: 'mist-blue', accentColor: '#D46B3E' }
    const old = resolveEffectiveBrandAssets(spec, theme)
    assert.equal(followsBrandAccent(spec), false)
    assert.deepEqual(resolveEffectiveBrandAssets({ ...spec, followAccent: false, accentColor:'#123456' }, theme), old)
    for (const accentColor of ['#D46B3E','#123456']) {
      const logo = { ...spec, accentColor, followAccent: true }
      const assets = resolveEffectiveBrandAssets(logo, theme)
      assert.ok(decodeURIComponent(assets.logoUrl).includes(accentColor))
      assert.ok(decodeURIComponent(assets.faviconUrl).includes(accentColor))
      assert.equal(decodeURIComponent(assets.faviconUrl.split(',')[1]), resolveBrandFaviconSvgString(logo, theme))
      assert.equal(resolveEffectiveBrandAssets({ ...logo, customUploadedUrl:'original' }, theme).logoUrl, 'original')
    }
  }
})
