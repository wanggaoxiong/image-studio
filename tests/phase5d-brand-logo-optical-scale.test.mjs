import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import {
  BRAND_BADGE_STYLES,
  computeAlphaTrimBounds,
  LOGO_GEOMETRIES,
  renderBrandFaviconSvg,
  resolveBrandFaviconSvgString,
  resolveEffectiveBrandAssets,
} from '../web/shared/brand-logo.mjs'

const root = process.cwd()

test('Legacy & New Parametric Brand Logos default to high-contrast solid-dark WYSIWYG badge (zero pale #FDF3EC wash-out on white tabs/topbars)', () => {
  assert.equal(BRAND_BADGE_STYLES[0].id, 'solid-dark')

  // Simulate user's previously saved "画布叠影 (layers) + 温润琥珀 (copper-dark)" containing stale washed-out #FDF3EC lightSvgDataUrl
  const legacySavedLogo = {
    brandName: 'Image Studio',
    paletteId: 'copper-dark',
    geometry: 'layers',
    accentColor: '#D46B3E',
    lightSvgDataUrl: 'data:image/svg+xml;utf8,%3Csvg%3E%3Crect%20fill%3D%22%23FDF3EC%22%2F%3E%3C%2Fsvg%3E',
  }

  const lightResolved = resolveEffectiveBrandAssets(legacySavedLogo, 'light')
  const darkResolved = resolveEffectiveBrandAssets(legacySavedLogo, 'dark')

  const decodedLightSvg = decodeURIComponent(lightResolved.logoUrl.slice('data:image/svg+xml;utf8,'.length))
  const decodedLightFav = decodeURIComponent(lightResolved.faviconUrl.slice('data:image/svg+xml;utf8,'.length))
  assert.match(decodedLightSvg, /fill="#221D1A"/, 'Light-mode topbar keeps rich #221D1A WYSIWYG badge instead of invisible #FDF3EC')
  assert.ok(!decodedLightSvg.includes('#FDF3EC'), 'Never washes out outer badge into pale cream on white chrome')
  assert.match(decodedLightSvg, /x="0" y="0" width="512" height="512"/, 'Zero outer transparent margin in emblem mode')
  assert.match(decodedLightFav, /x="0" y="0" width="64" height="64"/, '16x16 browser tab favicon fills 100% of 64x64 viewBox')
  assert.match(decodedLightFav, /fill="#221D1A"/, '16x16 browser tab favicon keeps crisp high-contrast badge on white tab')
  assert.ok(darkResolved.logoUrl.startsWith('data:image/svg+xml;utf8,'))

  // Saturated brand-accent badge & borderless pure-symbol modes
  const accentResolved = resolveEffectiveBrandAssets({ ...legacySavedLogo, badgeStyle: 'solid-accent' }, 'light')
  const decodedAccentSvg = decodeURIComponent(accentResolved.logoUrl.slice('data:image/svg+xml;utf8,'.length))
  assert.match(decodedAccentSvg, /fill="#D46B3E"/)

  const pureResolved = resolveEffectiveBrandAssets({ ...legacySavedLogo, badgeStyle: 'pure-symbol' }, 'light')
  const decodedPureSvg = decodeURIComponent(pureResolved.logoUrl.slice('data:image/svg+xml;utf8,'.length))
  assert.ok(!decodedPureSvg.includes('width="512" height="512" rx='), 'Pure-symbol mode removes outer card box completely')
  assert.match(decodedPureSvg, /scale\(1\.52\)/, 'Pure-symbol mode expands motif to 92%+ full-bleed scale')

  // Dark-mode pure-symbol cutout uses #141416 (zero #FFFFFF light-mode bleed on dark topbar)
  const pureDarkAperture = resolveEffectiveBrandAssets({ ...legacySavedLogo, geometry: 'aperture', badgeStyle: 'pure-symbol' }, 'dark')
  const decodedPureDarkSvg = decodeURIComponent(pureDarkAperture.logoUrl.slice('data:image/svg+xml;utf8,'.length))
  assert.match(decodedPureDarkSvg, /fill="#141416"/)
  assert.ok(!decodedPureDarkSvg.includes('fill="#FFFFFF"'))
})

test('Dedicated 64x64 Optical Favicon Renderer produces crisp thickened strokes for all 6 geometries', () => {
  for (const geo of LOGO_GEOMETRIES) {
    const svg = renderBrandFaviconSvg({
      brandName: 'Image Studio',
      geometry: geo.id,
      paletteId: 'copper-dark',
      badgeStyle: 'solid-dark',
      theme: 'light',
    })
    assert.match(svg, /viewBox="0 0 64 64"/)
    assert.match(svg, /<rect x="0" y="0" width="64" height="64" rx="14\.5" fill="#221D1A"\/>/)
  }

  const serverFavSvg = resolveBrandFaviconSvgString({ geometry: 'layers', paletteId: 'copper-dark' }, 'dark')
  assert.match(serverFavSvg, /viewBox="0 0 64 64"/)
  assert.match(serverFavSvg, /stroke-width="5\.2"/)
})

test('computeAlphaTrimBounds crops excess transparent margins on uploaded PNGs while preserving solid square icons', () => {
  const w = 100
  const h = 100
  const paddedRgba = new Uint8Array(w * h * 4)
  // Draw an opaque 40x30 logo centered around (50, 50) surrounded by transparent margin
  for (let y = 35; y < 65; y += 1) {
    for (let x = 30; x < 70; x += 1) {
      const idx = (y * w + x) * 4
      paddedRgba[idx] = 220
      paddedRgba[idx + 1] = 100
      paddedRgba[idx + 2] = 50
      paddedRgba[idx + 3] = 255
    }
  }
  const res = computeAlphaTrimBounds(paddedRgba, w, h, { alphaThreshold: 12, paddingRatio: 0.05 })
  assert.equal(res.trimmed, true)
  assert.equal(res.width, 44) // maxDim 40 + 2*2px pad
  assert.equal(res.height, 44)

  // Solid opaque square icon should NOT be cropped
  const opaqueRgba = new Uint8Array(w * h * 4).fill(255)
  const opaqueRes = computeAlphaTrimBounds(opaqueRgba, w, h)
  assert.equal(opaqueRes.trimmed, false)
})

test('UI Gates: 26x26 + 16px Golden Lockup Topbar, 1:1 Modal Appbar Preview, 16x16 Browser Tab Simulator, and 4-Tier Restrained Console Typography', async () => {
  const [chromeCss, workflowCss, modalSrc, wsModalSrc, publicFavicon] = await Promise.all([
    readFile(path.join(root, 'web/src/studio-chrome.css'), 'utf8'),
    readFile(path.join(root, 'web/src/workflow.css'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/BrandLogoModal.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/WorkspaceSettingsModal.jsx'), 'utf8'),
    readFile(path.join(root, 'web/public/favicon.svg'), 'utf8'),
  ])

  // 1. Golden 26px emblem + 16px wordmark lockup (and no 13px shrink on <=1300px MacBook viewports)
  assert.match(chromeCss, /\.compact-brand\{[^}]*font-size:16px;font-weight:650/)
  assert.match(chromeCss, /\.compact-brand-img\{width:26px;height:26px;border-radius:5\.9px/)
  assert.match(chromeCss, /\.compact-brand-img\.is-pure-symbol\{border-radius:0\}/)
  assert.ok(!chromeCss.includes('.compact-brand{font-size:13px'), 'Removed <=1300px 13px shrink that caused text/logo mismatch')
  assert.match(workflowCss, /\.logo-appbar-mock\{[^}]*font-size:16px;font-weight:650/)
  assert.match(workflowCss, /\.logo-appbar-mock img\{width:26px;height:26px;border-radius:5\.9px/)
  assert.match(workflowCss, /\.logo-browser-tab img\{width:16px;height:16px/)
  assert.match(workflowCss, /\.logo-inline-bar > \.td-field-inline \{ width: 100%; \}/)

  // 2. 4-Tier restrained typographic hierarchy in WorkspaceSettingsModal / .td-* consoles
  assert.match(workflowCss, /\.td-card>strong,\.td-card-head>div>strong,\.td-cmd-head>strong\{font-size:13px;font-weight:550/)
  assert.match(workflowCss, /\.td-nav-item strong\{font-size:12\.5px;font-weight:500/)
  assert.match(workflowCss, /\.td-kpi-box\.is-zero strong\{font-weight:500;color:var\(--muted\)/)
  assert.match(workflowCss, /\.td-list-row strong\{font-weight:500;color:var\(--text\)\}/)
  assert.match(workflowCss, /\.td-amount-in\{/)
  assert.match(wsModalSrc, /td-amount-in/)
  assert.match(wsModalSrc, /td-amount-out/)

  assert.match(modalSrc, /浏览器标签页（16×16 真实尺寸）/)
  assert.match(modalSrc, /底板形态/)
  assert.match(publicFavicon, /<rect x="0" y="0" width="64" height="64"/)
})
