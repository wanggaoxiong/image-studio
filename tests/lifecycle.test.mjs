import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import path from 'node:path'
const require = createRequire(import.meta.url)

// process.platform and node:path must describe the same simulated platform.
// Importing the host's default path implementation mixed Windows separators
// with the original macOS fixture when this test ran on a Windows computer.
for (const fixture of [
  { platform: 'darwin', paths: path.posix, root: '/fake' },
  { platform: 'win32', paths: path.win32, root: 'C:\\fake' },
]) {
test(`${fixture.platform} close/reopen reuses one server and quit stops it`, async () => {
  const platformPath = fixture.paths
  const app = new EventEmitter()
  const paths = { appData: platformPath.join(fixture.root, 'appData') }
  app.getPath = (key) => paths[key]
  app.setPath = (key, value) => { paths[key] = value }
  app.setName = () => {}
  app.whenReady = () => ({ then() {} })
  app.requestSingleInstanceLock = () => true
  app.isPackaged = true
  const handlers = new Map()
  app.quit = () => {
    let prevented = false
    app.emit('before-quit', { preventDefault() { prevented = true } })
    if (!prevented) app.didQuit = true
  }
  const spawned = [], windows = []
  class Window extends EventEmitter {
    constructor(options) {
      super()
      this.options = options
      this.webContents = new EventEmitter()
      this.webContents.setWindowOpenHandler = () => {}
      this.webContents.mainFrame = {}
      this.webContents.send = (channel) => { this.lastMessage = channel }
      windows.push(this)
    }
    loadURL(url) { this.webContents.mainFrame.url = url; return Promise.resolve() }
    close() {
      let prevented = false
      this.emit('close', { preventDefault() { prevented = true } })
      if (!prevented) this.emit('closed')
    }
    isDestroyed() { return false }
    show() {}
    focus() {}
  }
  const fakeRequire = (name) => {
    if (name === 'node:path') return platformPath
    if (name === 'electron') return { app, BrowserWindow: Window, dialog: { showErrorBox() {} }, ipcMain: { handle(name, fn) { handlers.set(name, fn) } } }
    if (name === './export-store.cjs') return { createExportStore: () => ({ busy: false, abandon: async () => {} }) }
    if (name === './history-store.cjs') return { createHistoryStore: () => ({}) }
    if (name === './project-store.cjs') return { createProjectStore: () => ({ flush: async () => {} }) }
    if (name === 'node:child_process') return { spawn(executable, args, options) {
      const child = new EventEmitter()
      child.invocation = { executable, args, options }
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter()
      child.exitCode = null; child.signalCode = null
      child.kill = () => { child.killed = true; child.emit('exit', null, 'SIGTERM') }
      spawned.push(child)
      return child
    } }
    if (name === 'node:net') return { createServer() {
      const server = new EventEmitter()
      server.listen = (_port, _host, cb) => queueMicrotask(cb)
      server.address = () => ({ port: 42000 })
      server.close = (cb) => cb()
      return server
    } }
    if (name === 'node:http') return { get(_url, _options, cb) {
      queueMicrotask(() => cb({ statusCode: 200, resume() {} }))
      return new EventEmitter()
    } }
    return require(name)
  }
  const context = vm.createContext({
    require: fakeRequire, __dirname: platformPath.join(fixture.root, 'desktop'), URL, setTimeout,
    process: { env: {}, platform: fixture.platform, resourcesPath: platformPath.join(fixture.root, 'Resources'),
      execPath: platformPath.join(fixture.root, fixture.platform === 'win32' ? 'app.exe' : 'app'),
      stdout: { write() {} }, stderr: { write() {} } },
  })
  vm.runInContext(await readFile(new URL('../desktop/main.cjs', import.meta.url), 'utf8'), context)
  await Promise.all([vm.runInContext('createWindow()', context), vm.runInContext('createWindow()', context)])
  assert.equal(spawned.length, 1)
  assert.equal(windows.length, 1)
  assert.equal(windows[0].options.webPreferences.sandbox, true)
  assert.equal(paths.userData, fixture.platform === 'win32'
    ? 'C:\\fake\\appData\\image-studio'
    : '/fake/appData/image-studio')
  assert.equal(spawned[0].invocation.args[0], platformPath.join(fixture.root, 'Resources', 'server.mjs'))
  assert.equal(spawned[0].invocation.options.env.CONFIG_PATH,
    platformPath.join(paths.userData, 'image-studio.config.json'))
  assert.equal(spawned[0].invocation.options.env.BUILD_INFO_PATH,
    platformPath.join(fixture.root, 'Resources', 'build-info.json'))
  assert.equal(spawned[0].invocation.options.env.STATIC_DIR,
    platformPath.join(fixture.root, 'Resources', 'web-dist'))
  windows[0].emit('closed')
  await vm.runInContext('createWindow()', context)
  assert.equal(spawned.length, 1)
  assert.equal(windows.length, 2)
  const sender = { sender: windows[1].webContents, senderFrame: windows[1].webContents.mainFrame }
  for(const channel of ['exports:begin','exports:write','exports:finish','exports:open']) {
    await assert.rejects(handlers.get(channel)({sender:{},senderFrame:{}},'untrusted'),/IPC/)
  }
  await handlers.get('projects:ready')(sender)
  await assert.rejects(handlers.get('projects:list')({ sender: {}, senderFrame: {} }), /IPC/)
  await handlers.get('projects:busy')(sender,true)
  await assert.rejects(handlers.get('projects:mutate')(sender,{action:'trash'}),/任务处理中/)
  await assert.rejects(handlers.get('library:update')({sender:{},senderFrame:{}},{type:'initialize'}),/IPC/)
  await handlers.get('projects:busy')(sender,false)
  app.quit()
  assert.equal(windows[1].lastMessage, 'projects:prepare-close')
  assert.equal(spawned[0].killed, undefined)
  await handlers.get('projects:close-ready')(sender, false)
  assert.equal(app.didQuit, undefined, 'save failure or cancellation keeps the app open')
  // Subframe downloads must not disable the main window's save-before-close handshake.
  windows[1].webContents.emit('did-start-navigation', {}, 'http://127.0.0.1:42000/api/download-file', false, false)
  app.quit()
  await handlers.get('projects:close-ready')(sender, true)
  assert.equal(app.didQuit, true)
  assert.equal(spawned.filter((child) => !child.killed).length, 0)
})
}
