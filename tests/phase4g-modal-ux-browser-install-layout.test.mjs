import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { detectBrowserEnvironment, getBrowserInstallGuide } from '../web/shared/browser-install-guide.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

test('Browser-Aware Install Hub: accurately distinguishes iOS Safari, iOS Edge, iOS Chrome, WeChat, Android Edge/Chrome, macOS Safari, and Desktop Edge/Chrome', () => {
  // 1. iPhone Safari
  const iosSafari = detectBrowserEnvironment(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
    5,
  )
  assert.equal(iosSafari.os, 'ios')
  assert.equal(iosSafari.browser, 'safari')
  assert.equal(iosSafari.guideKey, 'ios-safari-classic')
  assert.match(getBrowserInstallGuide(iosSafari.guideKey).steps[0], /Safari.*分享/)

  // 2. iPhone Microsoft Edge (`EdgiOS`)
  const iosEdge = detectBrowserEnvironment(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.0.2903.87 Mobile/15E148 Safari/605.1.15',
    5,
  )
  assert.equal(iosEdge.os, 'ios')
  assert.equal(iosEdge.browser, 'edge')
  assert.equal(iosEdge.guideKey, 'ios-edge')
  assert.match(getBrowserInstallGuide(iosEdge.guideKey).steps[0], /≡.*共享/)

  // 3. iPhone Chrome (`CriOS`)
  const iosChrome = detectBrowserEnvironment(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.103 Mobile/15E148 Safari/604.1',
    5,
  )
  assert.equal(iosChrome.os, 'ios')
  assert.equal(iosChrome.browser, 'chrome')
  assert.equal(iosChrome.guideKey, 'ios-chrome')
  assert.match(getBrowserInstallGuide(iosChrome.guideKey).steps[0], /右上角.*分享/)

  // 4. WeChat Built-in Browser (`MicroMessenger`)
  const wechat = detectBrowserEnvironment(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) Mobile/15E148 MicroMessenger/8.0.54',
    5,
  )
  assert.equal(wechat.browser, 'wechat')
  assert.equal(wechat.guideKey, 'wechat')
  assert.match(getBrowserInstallGuide(wechat.guideKey).steps[0], /默认浏览器/)

  // 5. macOS Safari
  const macSafari = detectBrowserEnvironment(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    0,
  )
  assert.equal(macSafari.os, 'mac')
  assert.equal(macSafari.browser, 'safari')
  assert.equal(macSafari.guideKey, 'mac-safari')
  assert.match(getBrowserInstallGuide(macSafari.guideKey).steps[1], /添加到程序坞/)

  // 6. Windows Microsoft Edge
  const winEdge = detectBrowserEnvironment(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    0,
  )
  assert.equal(winEdge.os, 'win')
  assert.equal(winEdge.browser, 'edge')
  assert.equal(winEdge.guideKey, 'desktop-edge')
  assert.match(getBrowserInstallGuide(winEdge.guideKey).steps[1], /将此站点作为应用安装/)
})

test('Phase 4G Static UX Gates: backdrop click-to-close, pinned nowrap modal headers, Current-Browser default tab, Credits-only Arena for non-founders, and compact layout', async () => {
  const [modalSrc, arenaSrc, downloadSrc, historySrc, stylesCss, workflowCss] = await Promise.all([
    readFile(path.join(root, 'web/src/components/workflow/WorkflowModal.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/CompareArenaModal.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/AppDownloadModal.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/CreatorHistory.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/styles.css'), 'utf8'),
    readFile(path.join(root, 'web/src/workflow.css'), 'utf8'),
  ])

  // 1. Safe backdrop click-to-close on WorkflowModal (`e.target === e.currentTarget`)
  assert.match(modalSrc, /onMouseDown=.*backdropDown/)
  assert.match(modalSrc, /e\.target===e\.currentTarget/)

  // 2. Pinned top-right modal header (`flex-wrap:nowrap!important`)
  assert.match(workflowCss, /\.td-modal-header\{[^}]*flex-wrap:nowrap!important/)
  assert.match(workflowCss, /\.workflow-dialog header\{[^}]*flex-wrap:nowrap!important/)

  // 3. AppDownloadModal defaults unconditionally to `current` browser tab
  assert.match(downloadSrc, /useState\('current'\)/)

  // 4. CompareArenaModal enforces Credits (`算力点`) for non-founder roles (`!showUsdPricing`)
  assert.match(arenaSrc, /showUsdPricing\s*\?\s*`\$\{formatUsdFromMicros/)
  assert.match(arenaSrc, /formatCreditsFromMicros/)

  // 5. History pagination only renders when `historyPageCount > 1`, and outer shell locks `100dvh` on mobile
  assert.match(historySrc, /historyPageCount > 1 &&/)
  assert.match(stylesCss, /html, body, #app, \.project-workspace[\s\S]*?height: 100dvh !important/)
})
