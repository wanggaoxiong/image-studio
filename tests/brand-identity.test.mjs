import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { resolveBrandFaviconSvgString, resolveEffectiveBrandAssets, followsBrandAccent, LOGO_GEOMETRIES } from '../web/shared/brand-logo.mjs'

test('official artwork and web favicon match the runtime master', () => {
  assert.equal(fs.readFileSync('build/icon.svg', 'utf8').trim(), decodeURIComponent(resolveEffectiveBrandAssets(null,'dark').logoUrl.split(',')[1]).trim())
  assert.equal(fs.readFileSync('web/public/favicon.svg', 'utf8').trim(), resolveBrandFaviconSvgString().trim())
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
