import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const commandName = process.platform === 'win32' ? 'sd-cli.exe' : 'sd-cli'
const catalog = root => path.join(root, 'native-models')
const settings = root => path.join(root, 'native-engine.json')
async function digest(file, signal) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file, { signal })) hash.update(bytes)
  return hash.digest('hex')
}
async function ordinary(file) {
  const info = await fs.lstat(file)
  if (!info.isFile() || !info.size) throw new Error('请选择有效普通文件，不能使用链接')
  return info.size
}

export async function hardware() {
  const result = { platform: process.platform, arch: process.arch, memory: os.totalmem(), devices: [] }
  try {
    const options = { timeout: 6000, windowsHide: true }
    if (process.platform === 'darwin') {
      const { stdout } = await execute('/usr/sbin/system_profiler', ['SPDisplaysDataType', '-json'], options)
      result.devices = JSON.parse(stdout).SPDisplaysDataType.map(d => d.sppci_model || d._name).filter(Boolean)
    } else {
      const tool = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'nvidia-smi.exe') : '/usr/bin/nvidia-smi'
      const { stdout } = await execute(tool, ['--query-gpu=name,memory.total', '--format=csv,noheader'], options)
      result.devices = stdout.trim().split(/\r?\n/).filter(Boolean)
    }
  } catch { /* GPU is optional. Never assume a GPU based on the OS alone. */ }
  return result
}

// Registration is performed only by a trusted file picker or an offline administrator.
export async function registerEngine(root, file, approve) {
  if (!path.isAbsolute(file) || path.basename(file) !== commandName) throw new Error(`请选择 ${commandName}`)
  await ordinary(file)
  await fs.access(file, constants.X_OK)
  const sha256 = await digest(file)
  if (!await approve(sha256)) return false
  const temp = `${settings(root)}.${randomUUID()}.tmp`
  await fs.writeFile(temp, JSON.stringify({ file, sha256 }), { flag: 'wx', mode: 0o600 })
  await fs.rename(temp, settings(root))
  return true
}
async function engineFile(root, signal) {
  let config
  try { config = JSON.parse(await fs.readFile(settings(root), 'utf8')) } catch { throw new Error('请先选择受信任的 sd-cli 引擎') }
  const { file, sha256 } = config
  if (!path.isAbsolute(file) || path.basename(file) !== commandName || !await ordinary(file) || await digest(file, signal) !== sha256) {
    throw new Error('引擎文件已变更，请重新确认来源')
  }
  return file
}
async function validateModel(file) {
  const size = await ordinary(file)
  if (path.extname(file).toLowerCase() !== '.safetensors') throw new Error('请选择单文件 safetensors 权重')
  const fd = await fs.open(file, 'r')
  try {
    const prefix = Buffer.alloc(8)
    await fd.read(prefix, 0, 8, 0)
    const bytes = Number(prefix.readBigUInt64LE())
    if (!bytes || bytes > 32 * 1024 ** 2 || bytes + 8 >= size) throw new Error('权重头部长度无效')
    const header = Buffer.alloc(bytes)
    await fd.read(header, 0, bytes, 8)
    const tensors = Object.entries(JSON.parse(header.toString())).filter(([key]) => key !== '__metadata__')
    if (!tensors.length) throw new Error('权重为空')
    for (const [, tensor] of tensors) {
      const [start, end] = tensor.data_offsets || []
      if (![start, end].every(Number.isSafeInteger) || start < 0 || end < start || end > size - 8 - bytes) throw new Error('权重数据不完整')
    }
    return size
  } finally { await fd.close() }
}
export async function installModel(root, source) {
  const size = await validateModel(source)
  const { bavail, bsize } = await fs.statfs(root)
  if (bavail * bsize < size + 256 * 1024 ** 2) throw new Error('空间不足，请预留模型大小及至少 256 MB 工作空间')
  const dir = catalog(root)
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  if (!(await fs.lstat(dir)).isDirectory()) throw new Error('模型目录无效')
  const sha = await digest(source)
  const name = path.basename(source).replace(/[^\p{L}\p{N}_.-]/gu, '_').slice(0, 80)
  const id = `${name}-${sha}`
  const dest = path.join(dir, id + '.safetensors')
  const temp = path.join(dir, `${randomUUID()}.tmp`)
  try {
    await fs.copyFile(source, temp, constants.COPYFILE_EXCL)
    if (await digest(temp) !== sha) throw new Error('模型复制校验失败')
    await fs.link(temp, dest) // atomic publish; never replace an existing model
  } finally { await fs.rm(temp, { force: true }) }
  return id
}
function modelPath(root, id) {
  if (!/^[\p{L}\p{N}_.-]{1,80}-[a-f0-9]{64}$/u.test(id)) throw new Error('模型编号无效')
  return path.join(catalog(root), id + '.safetensors')
}
export async function installedModels(root) {
  await engineFile(root)
  try {
    const files = await fs.readdir(catalog(root), { withFileTypes: true })
    return files.filter(e => e.isFile() && /-[a-f0-9]{64}\.safetensors$/.test(e.name)).map(e => e.name.slice(0, -'.safetensors'.length))
  } catch (e) { if (e.code === 'ENOENT') return []; throw e }
}
export async function removeModel(root, id) {
  const file = modelPath(root, id)
  if (!(await fs.lstat(catalog(root))).isDirectory()) throw new Error('模型目录无效')
  await ordinary(file)
  await fs.unlink(file)
}

// Only manage the child created for this job. Wait for exit before releasing its device slot.
function runProcess(executable, args, cwd, signal) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LANG', 'CUDA_VISIBLE_DEVICES']
      .filter(key => process.env[key]).map(key => [key, process.env[key]]))
    const child = spawn(executable, args, { cwd, shell: false, stdio: 'ignore', windowsHide: true, env })
    let timer
    const stop = () => {
      child.kill('SIGTERM')
      timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    }
    signal.addEventListener('abort', stop, { once: true })
    const killOnExit = () => child.kill('SIGKILL')
    process.once('exit', killOnExit)
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      process.removeListener('exit', killOnExit)
      signal.removeEventListener('abort', stop)
      if (signal.aborted) reject(signal.reason)
      else if (code !== 0) reject(new Error(`本机推理退出 (${code})，请检查引擎版本、模型兼容性和内存`))
      else resolve()
    })
  })
}

let deviceTail = Promise.resolve()
export async function runNative(root, profile, payload, signal, stage = () => {}, start = runProcess) {
  stage('原生推理 · 等待本机设备')
  const predecessor = deviceTail
  let release
  deviceTail = new Promise(resolve => { release = resolve })
  await predecessor
  let dir
  try {
    signal.throwIfAborted()
    const limit = AbortSignal.any([signal, AbortSignal.timeout(1_500_000)])
    stage('原生推理 · 校验引擎与模型')
    const executable = await engineFile(root, limit)
    const model = modelPath(root, profile.model)
    await ordinary(model)
    if (await digest(model, limit) !== profile.model.slice(-64)) throw new Error('模型文件已变更，请重新安装')
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-sd-'))
    await fs.writeFile(path.join(dir, 'prompt.txt'), String(payload.prompt), { mode: 0o600 })
    const [width, height] = payload.size.split('x')
    const steps = { low: '12', medium: '20', high: '30' }[payload.quality] || '20'
    const images = []
    for (let index = 0; index < payload.n; index++) {
      limit.throwIfAborted()
      stage(`本机推理 · 第 ${index + 1} / ${payload.n} 张`)
      const output = `image-${index}.png`
      try {
        await start(executable, ['-m', model, '--prompt-file', 'prompt.txt', '-W', width, '-H', height,
          '--steps', steps, '--seed', '-1', '-o', output, ...(profile.cpu ? ['--backend', 'cpu'] : [])], dir, limit)
        const file = path.join(dir, output)
        if (await ordinary(file) > 32 * 1024 ** 2) throw new Error('本机引擎返回文件过大')
        images.push({ dataUrl: `data:image/png;base64,${await fs.readFile(file, 'base64')}` })
      } catch (e) {
        signal.throwIfAborted()
        if (!images.length) throw e
        break // preserve previously completed images if the device runs out of resources
      }
    }
    return { images }
  } finally {
    try { if (dir) await fs.rm(dir, { recursive: true, force: true }) } finally { release() }
  }
}
