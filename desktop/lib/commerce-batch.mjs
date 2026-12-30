import { existsSync } from 'node:fs'
import { transaction } from './license-orders.mjs'
import { assertProductCurrent } from './sku-catalog.mjs'
import { requireFeature } from './product-policy.mjs'
import { generateSortableId } from './db-core.mjs'
const shared = existsSync(new URL('../shared/commerce.mjs', import.meta.url))
  ? new URL('../shared/', import.meta.url)
  : new URL('../../web/shared/', import.meta.url)
const { tasks, recipe } = await import(new URL('commerce.mjs', shared))
const { referencePhotos, shotPrompt } = await import(new URL('commerce-prompts.mjs', shared))
const { getModelCapabilities, validateImageOptions } = await import(new URL('model-capabilities.mjs', shared))
const reject = (message, status = 409) => {
  throw Object.assign(Error(message), { status })
}

// A batch consists solely of attempts from an already saved private project. Neither prompts
// nor images, connection settings, role or billing identity come from the dispatch request.
function resolveRow(c, row, config, projectId) {
  const { id, k, attempt, expectedMaxTotalMicros } = row || {}
  const p = c.items.find((product) => product.id === id)
  const task = p && tasks(c, [p]).find((t) => t.k === k)
  const r = p?.results[k]
  if (
    !task?.ai ||
    task.paused ||
    task.issue ||
    task.state !== 'uncertain' ||
    r.cloud !== true ||
    r.attempt !== attempt ||
    r.model !== config.model ||
    r.recipe !== recipe(p, k, c.style)
  )
    reject('云端图位与保存的任务不一致，请刷新项目')
  if (!Number.isSafeInteger(expectedMaxTotalMicros) || expectedMaxTotalMicros < 0) reject('请先确认单张报价', 400)
  const model = config.capabilityModel || config.model
  const caps = getModelCapabilities(model, config.customModels)
  const edit = task.ai === 'edit'
  if (edit && !caps.features?.edit) reject('当前模型不支持参考图编辑')
  const photos = edit ? referencePhotos(p, { model: config, service: config }, k) : []
  const payload = {
    projectId,
    commerceBatch: true,
    idempotencyKey: attempt,
    n: 1,
    quality: caps.qualities.includes('high') ? 'high' : caps.defaultQuality,
    size: `${task.edge}x${task.edge}`,
    background: k === 'alpha' ? 'transparent' : 'opaque',
    prompt: shotPrompt(p, k, c.style, photos),
    expectedMaxTotalMicros,
    ...(edit ? { workflow: 'redesign' } : {}),
  }
  const error = validateImageOptions(model, payload, config.customModels)
  if (error) reject(error, 400)
  return { mode: edit ? 'edit' : 'generate', payload, refs: photos.map(({ src }) => ({ src })) }
}

export function dispatchCommerceBatch(
  input,
  generation,
  {
    studioDb,
    authRbac,
    currentProduct,
    checkContent,
    prepareComparison,
    executeTrackedGeneration,
    acquireJobSlot,
    releaseJobSlot,
    blobStore,
  },
) {
  const { projectId, orderId, rows, expectedMaxTotalMicros } = input
  const { userId, workspaceId, effectiveConfig: config } = generation
  if (!workspaceId || generation.billingSource !== 'platform' || input.model !== config.model)
    reject('仅支持当前空间的平台模型，请刷新报价')
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > 8 ||
    new Set(rows.map((r) => r?.attempt)).size !== rows.length ||
    !Number.isSafeInteger(expectedMaxTotalMicros) ||
    expectedMaxTotalMicros < 0
  )
    reject('单批托管 1–8 张，请核对任务与总报价', 400)
  function project() {
    const saved = authRbac.loadWebProject(userId, projectId, workspaceId)
    if (saved.deletedAt || saved.visibility !== 'private' || saved.ownerUserId !== userId)
      reject('请在个人项目完成云端生产后再共享')
    const active = saved.workspace.commerce
    const c = active && [active, ...(active.orders || [])].find((o) => (o.orderId || 'original') === orderId)
    if (!c || c.archived) reject('任务单已归档或不存在')
    return c
  }
  function membership() {
    const ws = authRbac.listUserWorkspaces(userId).find((w) => w.id === workspaceId)
    const user = studioDb.coreDb
      .prepare("SELECT id FROM users WHERE id=? AND status='active' AND must_change_password=0")
      .get(userId)
    requireFeature(currentProduct({ user, activeWorkspace: ws }).batch)
    return ws
  }
  const priority = ['enterprise', 'team'].includes(membership().planTier) ? 30 : 20
  const c = project()
  const entries = rows.map((row) => {
    const { mode, payload, refs } = resolveRow(c, row, config, projectId)
    checkContent(payload.prompt, mode)
    return { row, refs, context: { ...generation, mode, payload, traceId: generateSortableId('tr') } }
  })
  // Same binding price snapshot and aggregate ceiling as comparison jobs. No partial admission.
  const plans = prepareComparison(
    entries.map((e) => e.context),
    { expectedMaxTotalMicros },
  )
  const jobs = transaction(studioDb.coreDb, () => {
    const records = entries.map(({ context }) =>
      studioDb.createOrReusePersistentJob({
        userId,
        workspaceId,
        projectId,
        mode: context.mode,
        priority,
        idempotencyKey: context.payload.idempotencyKey,
      }),
    )
    if (records.some((r) => r.created !== records[0].created)) reject('部分图位已提交，请同步原任务')
    if (records[0].created) {
      for (const row of rows) {
        const item = c.items.find(p => p.id === row.id)
        if (item.catalog) assertProductCurrent(studioDb.coreDb, workspaceId, {...item.catalog, sku:item.sku})
      }
    }
    return records
  })
  async function run({ row, context, refs }, jobId, plan) {
    if (!(await acquireJobSlot(jobId, priority))) return
    try {
      if (refs.length) {
        const photos = await blobStore.hydrateWorkspaceBlobs(refs)
        context.payload.images = photos.map(({ src }, i) => {
          const mime = /^data:(image\/(png|jpeg|webp));base64,/.exec(src)
          if (!mime) reject('商品参考图不可用')
          return { type: mime[1], name: `product-${i}.${mime[2]}`, dataUrl: src }
        })
        context.payload.image = context.payload.images[0]
      }
      const ws = membership()
      const fresh = resolveRow(project(), row, config, projectId)
      if (JSON.stringify(refs) !== JSON.stringify(fresh.refs) || fresh.payload.prompt !== context.payload.prompt)
        reject('排队期间素材已更改，未提交')
      await executeTrackedGeneration(
        { ...context, userQuotaMicros: Number(ws.memberMonthlyLimitMicros || context.userQuotaMicros), jobId },
        plan,
      )
    } catch (e) {
      // The DB preserves terminal states including cancelled and already settled receipts.
      studioDb.updatePersistentJob(jobId, {
        status: 'failed',
        stage: '未提交',
        error: e.message,
        errorCode: e.code || 'BATCH_PREFLIGHT',
      })
    } finally {
      releaseJobSlot()
    }
  }
  if (jobs[0].created)
    jobs.forEach(({ job }, i) => {
      void run(entries[i], job.jobId, plans[i])
    })
  return {
    deduped: !jobs[0].created,
    jobs: jobs.map(({ job: { jobId, idempotencyKey, status } }) => ({ jobId, idempotencyKey, status })),
  }
}
