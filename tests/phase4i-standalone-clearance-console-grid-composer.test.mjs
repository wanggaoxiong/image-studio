import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile } from 'node:fs/promises'

const root = process.cwd()

test('Phase 4I UI & Standalone PWA Gates: iOS 26 top-blur clearance, console nav non-stretching grid-template-rows, lifted standalone bottom dock, and taller prompt inputs', async () => {
  const [serverSrc, workspaceSrc, wsModalSrc, mobileSrc, composerSrc, stylesCss, workflowCss] = await Promise.all([
    readFile(path.join(root, 'desktop/server.mjs'), 'utf8'),
    readFile(path.join(root, 'web/src/components/ProjectWorkspace.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/WorkspaceSettingsModal.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/MobileLiteStudio.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/PromptComposer.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/styles.css'), 'utf8'),
    readFile(path.join(root, 'web/src/workflow.css'), 'utf8'),
  ])

  // 1. HTML & Manifest served with `no-cache` revalidation + zero hardcoded `#fffdf9` / `background:white` light leaks in workflow.css
  assert.match(serverSrc, /\?\s*'no-cache'/)
  assert.ok(!workflowCss.includes('#fffdf9'), 'workflow.css must not leak warm cream #fffdf9 on close buttons or dark mode')
  assert.ok(!workflowCss.includes('background:white'), 'workflow.css must use var(--panel-2) instead of background:white')

  // 2. Standalone top-bar clearance (`data-standalone="true"` + `.is-standalone-pwa` + `@media (display-mode: standalone)`) pushes `.studio-appbar` below iOS 26's ~20px status-bar progressive blur
  assert.match(workspaceSrc, /document\.documentElement\.dataset\.standalone/)
  assert.match(workspaceSrc, /is-standalone-pwa/)
  assert.match(stylesCss, /\[data-standalone="true"\] \.studio-appbar/)
  assert.match(stylesCss, /@media \(display-mode: standalone\)/)

  // 3. `.td-console-shell` explicitly sets `grid-template-rows: auto minmax(0, 1fr)` on mobile so `.td-console-nav` never stretches into 260px-tall giant boxes!
  assert.match(workflowCss, /\.td-console-shell\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);\s*grid-template-rows:\s*auto\s+minmax\(0,\s*1fr\)/)
  assert.match(workflowCss, /\.td-console-nav \.td-nav-item small\s*\{\s*display:\s*none\s*!important;\s*\}/)
  assert.match(wsModalSrc, /成员配额/)

  // 4. Standalone bottom prompt dock lifted into natural thumb zone (`30px` bottom padding) + taller 3-row (`68px` min-height) prompt textarea
  assert.match(workflowCss, /\[data-standalone="true"\] \.mobile-thumb-dock.*calc\(30px/)
  assert.match(workflowCss, /\.mobile-unified-composer textarea\{[^}]*min-height:68px;max-height:136px/)
  assert.match(mobileSrc, /rows=\{3\}/)
  assert.match(stylesCss, /\.task-panel \.prompt-field textarea \{ min-height: 112px; \}/)

  // 5. PromptComposer sheets also use uniform `.td-modal-header` + `.td-close-btn` (`×`)
  assert.match(composerSrc, /className="td-close-btn"/)
})
