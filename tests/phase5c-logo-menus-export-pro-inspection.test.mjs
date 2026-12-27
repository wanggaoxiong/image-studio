import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import {
  renderBrandLogoSvg,
  renderDefaultStudioMarkSvg,
} from '../web/shared/brand-logo.mjs'
import { exportSettings } from '../web/shared/export-settings.mjs'

const root = process.cwd()

test('Brand Logo Optical Scale & Zero-Bleed Compact Favicon Variant boost 16x16 tab icon legibility', () => {
  const stdMark = renderDefaultStudioMarkSvg('#4B7BF5', 'dark')
  const favMark = renderDefaultStudioMarkSvg('#4B7BF5', 'dark', { compactFavicon: true })
  assert.match(stdMark, /scale\(1\.14\)/)
  assert.match(favMark, /x="0" y="0" width="64" height="64"/)
  assert.match(favMark, /scale\(1\.22\)/)

  const stdLogo = renderBrandLogoSvg({ brandName: 'Image Studio', geometry: 'grid', showMonogram: false })
  const favLogo = renderBrandLogoSvg({ brandName: 'Image Studio', geometry: 'grid', showMonogram: true, compactFavicon: true })
  assert.match(stdLogo, /scale\(1\.24\)/)
  assert.match(favLogo, /x="0" y="0" width="512" height="512"/)
  assert.match(favLogo, /scale\(1\.34\)/)
  assert.ok(!favLogo.includes('<text'), 'Compact 16x16 favicon omits tiny unreadable monogram text')
})

test('Export Settings preserve backward-compatible defaults while supporting WebP / JPEG / Text-Layer compositing', () => {
  const defaults = exportSettings()
  assert.equal(defaults.destination, 'files')
  assert.equal(defaults.format, 'original')
  assert.equal(defaults.quality, 92)
  assert.equal(defaults.includeTextLayers, true)
  assert.equal(defaults.delivery.enabled, false)

  const webpCustom = exportSettings({ format: 'webp', quality: 82, includeTextLayers: false }, false)
  assert.equal(webpCustom.destination, 'zip')
  assert.equal(webpCustom.format, 'webp')
  assert.equal(webpCustom.quality, 82)
  assert.equal(webpCustom.includeTextLayers, false)

  // Invalid format falls back safely to 'original'
  assert.equal(exportSettings({ format: 'bmp' }).format, 'original')
})

test('Static UI & UX Gates: 28px Appbar Logo, System Identity Card, Deduplicated Layer-Aware Export Menu, and Studio-Grade InspectionViewer', async () => {
  const [chromeCss, workspaceSrc, appSrc, exportDlgSrc, inspectSrc, deliverySrc, workflowCss] = await Promise.all([
    readFile(path.join(root, 'web/src/studio-chrome.css'), 'utf8'),
    readFile(path.join(root, 'web/src/components/ProjectWorkspace.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/App.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/ExportDialog.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/InspectionViewer.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/imageDelivery.js'), 'utf8'),
    readFile(path.join(root, 'web/src/workflow.css'), 'utf8'),
  ])

  // 1. Golden-lockup 26x26 top-bar logo + 16px brand wordmark & structured System Menu Identity Card (zero orphaned slogan heading)
  assert.match(chromeCss, /\.compact-brand-img\{width:(?:26|28|32)px;height:(?:26|28|32)px/)
  assert.match(chromeCss, /\.popover-identity-card\{/)
  assert.match(workspaceSrc, /className="popover-identity-card"/)
  assert.ok(!workspaceSrc.includes('多端应用、账户与算力'), 'Removed unaligned generic slogan row from system menu')

  // 2. Deduplicated Export Menu: Copy to Clipboard, Layer-Composited PNG, WebP, JPG, conditional source+result ZIP, zero duplicate WeChat item
  assert.match(appSrc, /复制成片到剪贴板/)
  assert.match(appSrc, /导出轻量网页图 \(WebP\)/)
  assert.match(appSrc, /导出电商通用图 \(JPG\)/)
  assert.ok(!appSrc.includes('微信分享 / 对比海报'), 'Removed duplicate Share item from Export menu')
  assert.match(deliverySrc, /export async function copyImageBlobSafely/)
  assert.match(deliverySrc, /drawLayersOnCanvas2d/)
  assert.match(exportDlgSrc, /输出图片格式/)

  // 3. Studio-Grade InspectionViewer: Single Loupe default when `before` is empty, Studio Dark `#181A20` default, on-canvas split knob, blink compare, safe-zone guides, 3x loupe + HEX picker, and sign-off footer
  assert.match(inspectSrc, /useState\(\(\) => \(before \? 'slider' : 'single'\)\)/)
  assert.match(inspectSrc, /useState\('studio-dark'\)/)
  assert.ok(!inspectSrc.includes('没有原图'), 'Eliminated half-empty "没有原图" checkerboard pane on text-to-image inspection')
  assert.match(inspectSrc, /inspection-split-knob/)
  assert.match(inspectSrc, /按住闪烁原图/)
  assert.match(inspectSrc, /构图裁切参考框/)
  assert.match(inspectSrc, /inspection-loupe-lens/)
  assert.match(inspectSrc, /下载高清成片/)
  assert.match(workflowCss, /\.studio-checker\{/)
})
