const { app, BrowserWindow, dialog, ipcMain, shell, safeStorage } = require('electron')
const { spawn } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createHistoryStore } = require('./history-store.cjs')
const { createProjectStore } = require('./project-store.cjs')
const { createExportStore } = require('./export-store.cjs')
const fileExports = createExportStore()

function resolveDesktopMasterKey(userDataDir) {
  if (process.env.IMAGE_STUDIO_MASTER_KEY) return process.env.IMAGE_STUDIO_MASTER_KEY
  if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function' || !safeStorage.isEncryptionAvailable()) {
    return ''
  }
  const keyFile = path.join(userDataDir, 'image-studio.safestorage.key')
  try {
    const encrypted = fs.readFileSync(keyFile)
    const unsealed = safeStorage.decryptString(encrypted)
    if (unsealed && unsealed.length >= 32) return unsealed
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('系统钥匙串密钥解密失败，已停止覆盖现有凭据。')
  }
  fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 })
  const fresh = crypto.randomBytes(32).toString('base64url')
  const sealed = safeStorage.encryptString(fresh)
  const tmp = `${keyFile}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, sealed, { mode: 0o600 })
  fs.renameSync(tmp, keyFile)
  return fresh
}

// Independent identities for the shipped app and its development instance.
const metadata = path.join(process.resourcesPath, 'build-info.json')
const packagedInfo = app.isPackaged && fs.existsSync(metadata) ? JSON.parse(fs.readFileSync(metadata, 'utf8')) : {}
const preview = packagedInfo.licensePreview === true
app.setName(preview ? 'Image Studio Preview' : 'Image Studio')
app.setPath('userData', process.env.IMAGE_STUDIO_USER_DATA_DIR || process.env.IMAGE_NEW_USER_DATA_DIR || path.join(app.getPath('appData'),
  preview ? 'image-studio-license-preview' : process.env.ELECTRON_START_URL ? 'image-studio-dev' : 'image-studio'))
// Packaged builds trust only the verification key embedded at build time.
const licensePublicKey = (app.isPackaged ? packagedInfo.licensePublicKey : process.env.STUDIO_LICENSE_PUBLIC_KEY) || ''
const activationOrigin = (app.isPackaged ? packagedInfo.activationOrigin : process.env.STUDIO_ACTIVATION_ORIGIN) || ''
let onlineLease = null
const offlineFile = path.join(app.getPath('userData'), 'offline.enabled')
const offline = process.env.STUDIO_OFFLINE === '1' || fs.existsSync(offlineFile)
const history = createHistoryStore(app.getPath('userData'))
const projects = createProjectStore(app.getPath('userData'))
let mainWindow = null
let serverProcess = null
let serverPromise = null
let windowPromise = null
let trustedOrigin = null
let preparingClose = false
let closeApproved = false
let quitRequested = false
let awaitingServerExit = false
let restartRequested = false
let rendererReady = false
let workspaceBusy = false

function prepareClose() {
  if (preparingClose || !mainWindow) return
  if (fileExports.busy) { dialog.showErrorBox('正在导出', '请等待文件导出结束后再关闭应用。'); quitRequested = false; return }
  preparingClose = true
  mainWindow.webContents.send('projects:prepare-close')
}

function getAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}
function waitForServer(origin, child, timeoutMs = 15000) {
  const startedAt = Date.now()
  return new Promise((resolve, reject) => {
    const retry = () => {
      if (child.exitCode !== null || child.signalCode) return reject(new Error('本地服务已退出'))
      if (Date.now() - startedAt > timeoutMs) return reject(new Error('本地服务启动超时'))
      setTimeout(tryOnce, 150)
    }
    const tryOnce = () => {
      const request = http.get(`${origin}/api/health`, { timeout: 1000 }, (response) => {
        response.resume()
        if (response.statusCode === 200) resolve()
        else retry()
      })
      request.on('timeout', () => request.destroy())
      request.on('error', retry)
    }
    tryOnce()
  })
}
let lastRestart = 0
function startPackagedServer(reusePort = 0) {
  if (serverPromise) return serverPromise
  serverPromise = (async () => {
    const port = reusePort || await getAvailablePort()
    let ready = false
    const resources = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..')
    const serverScript = app.isPackaged ? path.join(resources, 'server.mjs') : path.join(__dirname, 'server.mjs')
    const masterKey = resolveDesktopMasterKey(app.getPath('userData'))
    const child = spawn(process.execPath, [serverScript], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HOST: '127.0.0.1', STUDIO_MODE: 'desktop', STUDIO_OFFLINE: offline ? '1' : '0', PORT: String(port),
        STUDIO_ACTIVATION_ORIGIN: activationOrigin,
        STUDIO_LICENSE_PUBLIC_KEY: licensePublicKey,
        STUDIO_LICENSE_PREVIEW: preview ? '1' : '0',
        STATIC_DIR: app.isPackaged ? path.join(resources, 'web-dist') : path.join(resources, 'web/dist'),
        CONFIG_PATH: path.join(app.getPath('userData'), 'image-studio.config.json'),
        USER_DATA_DIR: app.getPath('userData'), DATA_DIR: app.getPath('userData'),
        BUILD_INFO_PATH: path.join(resources, 'build-info.json'),
        ...(masterKey ? { IMAGE_STUDIO_MASTER_KEY: masterKey } : {}),
        ALLOWED_ORIGINS: '',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    serverProcess = child
    onlineLease = null
    child.on('message', message => {
      if (serverProcess === child && message?.type === 'studio:lease') onlineLease = message.lease
    })
    child.stdout.on('data', (chunk) => process.stdout.write(`[server] ${chunk}`))
    child.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`))
    child.on('error', (error) => {
      if (!app.isQuitting) dialog.showErrorBox('本地服务启动失败', error.message)
    })
    child.on('exit', (code, signal) => {
      if (serverProcess !== child) return
      onlineLease = null
      serverProcess = null
      serverPromise = null
      if (app.isQuitting || !ready) return
      if (Date.now() - lastRestart < 60_000) {
        dialog.showErrorBox('本地服务反复退出', `已暂停自动恢复。请保存项目并重启应用。退出状态：${code ?? signal}`)
        return
      }
      lastRestart = Date.now()
      startPackagedServer(port).then(() => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('studio:recovered')
      }).catch(() => dialog.showErrorBox('服务恢复失败', '请保存项目并重启应用。已提交的任务不会自动重做。'))
    })
    const origin = `http://127.0.0.1:${port}`
    if (reusePort) {
      // Require the replacement child itself to confirm its listener before reconnecting.
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('恢复超时')), 15000)
        child.once('message', message => {
          clearTimeout(timer)
          if (message?.readyPort === port) resolve()
          else reject(new Error('恢复端口错误'))
        })
        child.once('exit', () => { clearTimeout(timer); reject(new Error('恢复失败')) })
      })
    } else await waitForServer(origin, child)
    ready = true
    return origin
  })().catch((error) => { stopServer(); throw error })
  return serverPromise
}
function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.show(); mainWindow.focus(); return Promise.resolve() }
  if (windowPromise) return windowPromise
  windowPromise = (async () => {
    const startUrl = process.env.ELECTRON_START_URL || await startPackagedServer()
    trustedOrigin = new URL(startUrl).origin
    const window = new BrowserWindow({
      width: 1600, height: 980, minWidth: 1240, minHeight: 820,
      backgroundColor: '#f4eee4', title: 'Image Studio', autoHideMenuBar: true,
      icon: path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, '..'), 'build/png/icon-512.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    })
    if (offline) window.webContents.session.webRequest.onBeforeRequest((details, done) => {
      const url = new URL(details.url)
      done({ cancel: url.origin !== trustedOrigin && !['data:', 'blob:'].includes(url.protocol) })
    })
    mainWindow = window
    closeApproved = false
    preparingClose = false
    rendererReady = false
    window.webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => {
      if (isMainFrame && !_inPlace) { rendererReady = false; fileExports.abandon().catch(() => {}) }
    })
    window.webContents.on('render-process-gone', () => { rendererReady = false; preparingClose = false; fileExports.abandon().catch(() => {}) })
    window.on('close', (event) => {
      if (!closeApproved && rendererReady) { event.preventDefault(); prepareClose() }
    })
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event, url) => {
      if (new URL(url).origin !== trustedOrigin) event.preventDefault()
    })
    window.on('closed', () => { if (mainWindow === window) mainWindow = null })
    await window.loadURL(startUrl)
  })().finally(() => { windowPromise = null })
  return windowPromise
}
function stopServer() {
  const child = serverProcess
  serverProcess = null
  serverPromise = null
  if (child) child.kill('SIGTERM')
}
function assertSender(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents ||
      event.senderFrame !== mainWindow.webContents.mainFrame ||
      new URL(event.senderFrame.url).origin !== trustedOrigin) throw new Error('不允许的 IPC 来源')
}
ipcMain.handle('exports:begin', async (event, name) => {
  assertSender(event)
  if (fileExports.busy) throw new Error('已有文件导出进行中。')
  const choice = await dialog.showOpenDialog(mainWindow, { title: '选择交付文件保存位置', buttonLabel: '保存到此文件夹', properties: ['openDirectory', 'createDirectory'] })
  assertSender(event)
  if (choice.canceled || !choice.filePaths[0]) return { canceled: true }
  return fileExports.begin(choice.filePaths[0], name)
})
ipcMain.handle('exports:write', async (event, id, name, bytes) => { assertSender(event); return fileExports.write(id, name, bytes) })
ipcMain.handle('exports:finish', async (event, id, failed) => { assertSender(event); return fileExports.finish(id, Boolean(failed)) })
ipcMain.handle('exports:open', async (event, id) => {
  assertSender(event)
  const error = await shell.openPath(await fileExports.directory(id))
  if (error) throw new Error(error)
})
ipcMain.handle('history:load', async (event) => { assertSender(event); return history.load() })
ipcMain.handle('history:save', async (event, entries) => { assertSender(event); await history.save(entries); return { ok: true } })
ipcMain.handle('history:clear', async (event) => { assertSender(event); await history.clear(); return { ok: true } })
ipcMain.handle('projects:list', async (event, options) => { assertSender(event); return projects.list(options) })
ipcMain.handle('projects:catalog', async event => {assertSender(event);return projects.catalog()})
ipcMain.handle('projects:mutate', async (event,input) => {assertSender(event);if(workspaceBusy)throw new Error('任务处理中，暂不能修改或删除项目。');return projects.mutate(input)})
ipcMain.handle('projects:busy', async (event,value) => {assertSender(event);workspaceBusy=Boolean(value)})
ipcMain.handle('library:read', async event => {assertSender(event);return projects.library()})
ipcMain.handle('library:update', async (event,command) => {assertSender(event);return projects.updateLibrary(command)})
ipcMain.handle('projects:load', async (event, id) => { assertSender(event); return projects.load(id) })
ipcMain.handle('projects:search', async (event, id, query) => { assertSender(event); return projects.search(id,query) })
ipcMain.handle('projects:file', async (event, id, kind, hash, bytes) => {
  assertSender(event)
  return projects.file(id,kind,hash,bytes)
})
ipcMain.handle('projects:save', async (event, record) => { assertSender(event); return projects.save(record) })
ipcMain.handle('projects:ready', async (event) => { assertSender(event); rendererReady = true })
ipcMain.handle('projects:close-ready', async (event, ok) => {
  assertSender(event)
  if (!preparingClose) return
  preparingClose = false
  if (!ok) { quitRequested = false; restartRequested = false; return }
  await projects.flush()
  closeApproved = true
  if (quitRequested) app.quit()
  else mainWindow.close()
})
ipcMain.handle('studio:accent', (event, color) => {
  assertSender(event)
  const file = path.join(app.getPath('userData'), 'personal-accent.txt')
  if (color === undefined) return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  if (typeof color !== 'string' || (color && !/^#[a-f0-9]{6}$/i.test(color))) throw new Error('无效颜色')
  fs.writeFileSync(file, color, { mode: 0o600 })
})
ipcMain.handle('studio:native', async (event, action, id) => {
  assertSender(event)
  const { desktopLicense } = await import('./lib/entitlements.mjs')
  const { productPolicy, requireFeature } = await import('./lib/product-policy.mjs')
  const { effectiveLicense } = await import('./lib/online-license.mjs')
  const license = effectiveLicense(desktopLicense(app.getPath('userData'), licensePublicKey), onlineLease)
  // Permit cleanup of previously installed weights even after expiry.
  if (action !== 'remove') requireFeature(productPolicy({ mode: 'desktop', license }).native, '原生引擎需要有效的专业授权。')
  const engine = await import(pathToFileURL(path.join(__dirname, 'lib/native-engine.mjs')).href)
  if (action === 'hardware') return engine.hardware()
  if (workspaceBusy || fileExports.busy) throw new Error('请等待任务和导出结束。')
  const root = app.getPath('userData')
  if (action === 'remove') {
    const profile = path.join(root, 'local-model.json')
    if (fs.existsSync(profile) && JSON.parse(fs.readFileSync(profile, 'utf8')).model === id) throw new Error('请先停用当前模型')
    const confirm = await dialog.showMessageBox(mainWindow, { type: 'warning', buttons: ['取消', '移除'], defaultId: 0, cancelId: 0,
      message: '仅移除 Studio 托管的模型副本？原始文件不变。', detail: String(id) })
    if (confirm.response !== 1) return ''
    await engine.removeModel(root, id)
    return '已移除托管模型副本。'
  }
  if (!['engine', 'install'].includes(action)) throw new Error('未知引擎操作')
  const pick = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'],
    title: action === 'engine' ? '选择可信的 sd-cli 可执行文件' : '导入自有 SD / SDXL 模型',
    ...(action === 'install' ? { filters: [{ name: '模型权重', extensions: ['safetensors'] }] } : {}) })
  if (pick.canceled) return ''
  const file = pick.filePaths[0]
  if (action === 'engine') {
    const accepted = await engine.registerEngine(root, file, async sha => {
      const choice = await dialog.showMessageBox(mainWindow, { type: 'warning', buttons: ['取消', '信任此引擎'], defaultId: 0, cancelId: 0,
        message: '此程序将以你的身份执行。请先核对程序来源和发布方摘要。', detail: `${file}\nSHA-256: ${sha}` })
      return choice.response === 1
    })
    return accepted ? '已记录引擎与 SHA-256 摘要。' : ''
  }
  const installed = await engine.installModel(root, file)
  return `已校验并导入：${installed.slice(0, -65)}。请重新检测模型。`
})
ipcMain.handle('studio:local', async (event, action) => {
  assertSender(event)
  const root = app.getPath('userData')
  if (action === 'directory') return shell.openPath(root)
  if (action === 'restart' && !workspaceBusy && !fileExports.busy) {
    quitRequested = true
    restartRequested = true
    prepareClose()
    return '正在保存项目…'
  }
  if (workspaceBusy || fileExports.busy) throw new Error('请等待任务和导出结束。')
  if (action === 'license') {
    if (!licensePublicKey || process.env.ELECTRON_START_URL) throw new Error('当前构建未配置离线授权验证。')
    const selection = await dialog.showOpenDialog(mainWindow, { title: '导入并替换本机授权', properties: ['openFile'],
      filters: [{ name: 'Image Studio 授权', extensions: ['json'] }] })
    if (selection.canceled) return ''
    const { prepareLicense, inspectLicense, installLicense, desktopLicense } = await import('./lib/entitlements.mjs')
    const envelope = prepareLicense(selection.filePaths[0], licensePublicKey)
    const next = inspectLicense(envelope, licensePublicKey)
    const current = desktopLicense(root, licensePublicKey)
    const describe = license => `${license.edition === 'enterprise' ? 'Enterprise' : 'Local Pro'} · ${license.expiresAt ? '有效至 ' + new Date(license.expiresAt).toLocaleString() : '永久有效'}`
    const confirmation = await dialog.showMessageBox(mainWindow, {
      type: 'question', buttons: ['取消', '确认导入'], defaultId: 0, cancelId: 0,
      message: `${preview ? '验收版 · ' : ''}确认导入 ${describe(next)}？`,
      detail: current.status === 'active' ? `当前：${describe(current)}。新授权将替换旧授权，有效期不会相加。` : '授权仅适用于本机工作台，不包含云端订阅或算力。',
    })
    if (confirmation.response !== 1) return ''
    installLicense(root, envelope, licensePublicKey)
    return '授权已验证并保存。'
  }
  if (action === 'backup') {
    const selection = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] })
    if (selection.canceled) return ''
    await projects.flush()
    const { portableProjects } = await import(pathToFileURL(path.join(__dirname, 'lib/portable-projects.mjs')).href)
    const target = path.join(selection.filePaths[0], `studio-projects-${Date.now()}`)
    const result = await portableProjects('backup', root, target)
    return `已校验 ${result.count} 个文件：${target}`
  }
  if (action === 'offline' || action === 'online') {
    if (process.env.STUDIO_OFFLINE === '1' || process.env.ELECTRON_START_URL) throw new Error('当前由启动环境管理网络策略。')
    if (action === 'offline') fs.writeFileSync(offlineFile, '1', { mode: 0o600 })
    else fs.rmSync(offlineFile, { force: true })
    return `完全退出并重新启动后生效：${action === 'offline' ? '纯本地' : '允许联网'}。`
  }
  throw new Error('未知操作')
})
ipcMain.handle('external:open', async (event, url) => {
  assertSender(event)
  if (offline) throw new Error('纯本地模式已禁用外部链接')
  if (!['https:', 'http:'].includes(new URL(url).protocol)) throw new Error('不允许的链接协议')
  await shell.openExternal(url)
})
ipcMain.handle('assets:gc-scan', async (event, options) => {
  assertSender(event)
  const gcPath = fs.existsSync(path.join(__dirname, 'lib/asset-gc.mjs'))
    ? path.join(__dirname, 'lib/asset-gc.mjs')
    : path.join(process.resourcesPath, 'lib/asset-gc.mjs')
  const { scanOrphanAssets } = await import(pathToFileURL(gcPath).href)
  return scanOrphanAssets(app.getPath('userData'), options)
})
ipcMain.handle('assets:gc-sweep', async (event, options) => {
  assertSender(event)
  if (workspaceBusy) throw new Error('任务处理中，暂不能清理孤儿资产。')
  const gcPath = fs.existsSync(path.join(__dirname, 'lib/asset-gc.mjs'))
    ? path.join(__dirname, 'lib/asset-gc.mjs')
    : path.join(process.resourcesPath, 'lib/asset-gc.mjs')
  const { sweepOrphanAssets } = await import(pathToFileURL(gcPath).href)
  return sweepOrphanAssets(app.getPath('userData'), options)
})
app.on('before-quit', (event) => {
  if (mainWindow && rendererReady && !closeApproved) {
    event.preventDefault()
    quitRequested = true
    prepareClose()
    return
  }
  if (awaitingServerExit) { event.preventDefault(); return }
  app.isQuitting = true
  const child = serverProcess
  if (child?.connected && child.send) {
    // Windows SIGTERM is not a graceful notification. Keep the single-instance
    // lock until the child has stopped writing and released the device.
    event.preventDefault()
    awaitingServerExit = true
    const timer = setTimeout(() => child.kill('SIGKILL'), 35_000)
    child.once('exit', () => {
      clearTimeout(timer)
      awaitingServerExit = false
      app.quit()
    })
    child.send('studio:shutdown', error => { if (error) child.kill('SIGTERM') })
    return
  }
  if (restartRequested) app.relaunch()
  stopServer()
})
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  const openWindow = () => createWindow().catch((error) => {
    dialog.showErrorBox('桌面应用启动失败', error.message)
    app.quit()
  })
  app.on('second-instance', openWindow)
  app.whenReady().then(() => { openWindow(); app.on('activate', openWindow) })
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
