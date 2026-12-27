import { randomInt, randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

// A fixed SD/SDXL text-to-image graph; no user-provided node types or execution scripts.
export function comfyGraph({ model }, { size, n, prompt, quality }) {
  const [width, height] = size.split('x').map(Number)
  const steps = { low: 12, medium: 20, high: 30 }[quality] || 20
  return {
    1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: model } },
    2: { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1], text: prompt } },
    3: { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1], text: '' } },
    4: { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: n } },
    5: { class_type: 'KSampler', inputs: {
      model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0],
      seed: randomInt(2 ** 32), steps, cfg: 7, sampler_name: 'euler', scheduler: 'normal', denoise: 1,
    } },
    6: { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    7: { class_type: 'SaveImage', inputs: { images: ['6', 0], filename_prefix: 'Studio' } },
  }
}

export async function runComfy(request, profile, payload, signal, stage = () => {}) {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(900_000)])
  const submit = await request(profile, '/prompt', { signal: limit,
    body: { prompt: comfyGraph(profile, payload), client_id: randomUUID() } })
  const id = submit.prompt_id
  if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) throw new Error('ComfyUI 未返回有效任务编号')
  try {
    for (let poll = 0; ; poll++) {
      limit.throwIfAborted()
      const entry = (await request(profile, `/history/${id}`, { signal: limit }))[id]
      if (entry) {
        if (entry.status?.status_str === 'error') throw new Error('ComfyUI 推理失败，请检查模型兼容性和可用显存。')
        stage('ComfyUI · 正在取回图片')
        const images = []
        for (const item of (entry.outputs?.['7']?.images || []).slice(0, payload.n)) {
          if (item.type !== 'output' || !/^[^/\\]+\.png$/i.test(item.filename) || item.subfolder) continue
          try {
            const bytes = await request(profile, `/view?${new URLSearchParams({ filename: item.filename, type: 'output' })}`, { binary: true, signal: limit })
            images.push({ dataUrl: `data:image/png;base64,${bytes.toString('base64')}` })
          } catch { limit.throwIfAborted() }
        }
        return { images }
      }
      if (poll % 5 === 0) stage(`ComfyUI · 排队或推理中（${poll} 秒以上）`)
      await wait(1000, null, { signal: limit })
    }
  } catch (error) {
    if (limit.aborted) {
      // Never use the global interrupt: it can cancel another user's running task.
      await request(profile, '/queue', { body: { delete: [id] }, timeout: 2000 }).catch(() => {})
    }
    throw error
  }
}
