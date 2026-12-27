import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { samplePngBase64 } from './sample-png.mjs'

export async function startSaasServer(t, { prefix, masterKey, usage }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  let child, upstream
  t.after(async () => {
    // Windows keeps SQLite files locked until the server has actually exited.
    try {
      if (child?.exitCode === null && child.signalCode === null) {
        const closed = once(child, 'close')
        const timeout = setTimeout(() => child.kill('SIGKILL'), 5000)
        try {
          if (child.connected) child.send('studio:shutdown')
          else child.kill('SIGTERM')
          await closed
        } finally {
          clearTimeout(timeout)
        }
      }
    } finally {
      if (upstream) await new Promise(resolve => upstream.close(resolve))
      await rm(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  if (usage) {
    upstream = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ b64_json: samplePngBase64 }], usage }))
    })
    upstream.listen(0, '127.0.0.1')
    await once(upstream, 'listening')
  }

  child = fork(new URL('../../desktop/server.mjs', import.meta.url), {
    env: {
      ...process.env,
      HOST: '127.0.0.1', PORT: '0', STUDIO_MODE: 'saas',
      STUDIO_OTP_DEV_SANDBOX: '1', ALLOW_HTTP_LOOPBACK: '1',
      IMAGE_STUDIO_MASTER_KEY: masterKey,
      DATA_DIR: path.join(dir, 'data'),
      CONFIG_PATH: path.join(dir, 'config.json'),
      BUILD_INFO_PATH: path.join(dir, 'no-existing-build-info.json'),
      AZURE_OPENAI_BASE_URL: `http://127.0.0.1:${upstream?.address().port ?? 9}/openai/v1`,
      AZURE_OPENAI_API_KEY: 'sk-test-founder-pool-key',
      AZURE_OPENAI_IMAGE_MODEL: 'gpt-image-2.5-flare',
    },
  })
  let timer
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Studio startup timed out')), 15000)
    child.once('error', reject)
    child.once('exit', code => reject(new Error(`Studio exited before startup (${code})`)))
    child.on('message', ({ readyPort }) => {
      if (readyPort) resolve(`http://127.0.0.1:${readyPort}`)
    })
  }).finally(() => clearTimeout(timer))
}
