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
app.setName('Image Studio')
app.setPath('userData', process.env.IMAGE_STUDIO_USER_DATA_DIR || process.env.IMAGE_NEW_USER_DATA_DIR || path.join(app.getPath('appData'),
  process.env.ELECTRON_START_URL ? 'image-studio-dev' : 'image-studio'))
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
function startPackagedServer() {
  if (serverPromise) return serverPromise
  serverPromise = (async () => {
    const port = await getAvailablePort()
    const resources = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..')
    const serverScript = app.isPackaged ? path.join(resources, 'server.mjs') : path.join(__dirname, 'server.mjs')
    const masterKey = resolveDesktopMasterKey(app.getPath('userData'))
    const child = spawn(process.execPath, [serverScript], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HOST: '127.0.0.1', PORT: String(port),
        STATIC_DIR: app.isPackaged ? path.join(resources, 'web-dist') : path.join(resources, 'web/dist'),
        CONFIG_PATH: path.join(app.getPath('userData'), 'image-studio.config.json'),
        USER_DATA_DIR: app.getPath('userData'),
        BUILD_INFO_PATH: path.join(resources, 'build-info.json'),
        ...(masterKey ? { IMAGE_STUDIO_MASTER_KEY: masterKey } : {}),
        ALLOWED_ORIGINS: '',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    serverProcess = child
    child.stdout.on('data', (chunk) => process.stdout.write(`[server] ${chunk}`))
    child.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`))
    child.on('error', (error) => {
      if (!app.isQuitting) dialog.showErrorBox('本地服务启动失败', error.message)
    })
    child.on('exit', (code, signal) => {
      if (serverProcess !== child) return
      serverProcess = null
      serverPromise = null
      if (!app.isQuitting) dialog.showErrorBox('本地服务已退出', `请重新打开窗口。退出状态：${code ?? signal}`)
    })
    const origin = `http://127.0.0.1:${port}`
    await waitForServer(origin, child)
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
ipcMain.handle('projects:save', async (event, record) => { assertSender(event); return projects.save(record) })
ipcMain.handle('projects:ready', async (event) => { assertSender(event); rendererReady = true })
ipcMain.handle('projects:close-ready', async (event, ok) => {
  assertSender(event)
  if (!preparingClose) return
  preparingClose = false
  if (!ok) { quitRequested = false; return }
  await projects.flush()
  closeApproved = true
  if (quitRequested) app.quit()
  else mainWindow.close()
})
ipcMain.handle('external:open', async (event, url) => {
  assertSender(event)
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
  app.isQuitting = true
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
