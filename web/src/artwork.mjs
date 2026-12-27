import { resultSource } from './workflow.mjs'
import { getEntryLifecycleState } from '../shared/version-lifecycle.mjs'
import { deliveryDataUrl } from './imageDelivery.js'

export function editableLayers(item, map = {}) {
  if (!item) return []
  const layers = map[item.id] ?? item.overlayLayers
  return Array.isArray(layers) ? layers : []
}

export function artworkLayers(item, map) {
  return item?.finalSnapshot ? [] : editableLayers(item, map)
}

export function visibleLayers(layers) {
  return layers.filter(layer => layer && layer.visible !== false && String(layer.text || '').trim())
}

export function assertDeliverable(item) {
  if (!resultSource(item) || item.archived || item.lifecycleState === 'archived') {
    throw new Error('缺少完整原图或仅有归档预览，不能作为高清成片交付。')
  }
}

// The approval is a raster, not a replay of mutable layers or another device's fonts.
export async function toggleApproval(item, layersMap, render = deliveryDataUrl) {
  if (getEntryLifecycleState(item) === 'starred') {
    const { finalSnapshot, ...draft } = item
    return { ...draft, starred: false, lifecycleState: 'working' }
  }
  assertDeliverable(item)
  const layers = structuredClone(editableLayers(item, layersMap))
  const afterUrl = await render(resultSource(item), { enabled: false }, { overlayLayers: layers, format: 'png' })
  if (!/^data:image\/png;base64,.+/.test(afterUrl)) throw new Error('定稿生成失败，原版本未更改。')
  return { ...item, starred: true, lifecycleState: 'starred', finalSnapshot: {
    version: 1, afterUrl, layers, createdAt: new Date().toISOString(),
  } }
}

export function mobileWorkspace(base, { history, activeEntry, prompt, size, sceneId, layersMap, sourcePhoto, batchFiles }) {
  const changedSource = sourcePhoto?.id !== base.activeImageId
  return {
    ...base, schemaVersion: 1, history, activeResultId: activeEntry?.id || null, prompt, size,
    industryScene: sceneId, quality: base.quality || 'auto', background: base.background || 'opaque',
    layersMap, batchFiles, activeImageId: sourcePhoto?.id || (base.workflow === 'generate' ? base.activeImageId : null),
    ...(changedSource && sourcePhoto ? { selectedMap: { [sourcePhoto.id]: true }, workflow: 'redesign' } : {}),
    ...(!sourcePhoto && base.workflow !== 'generate' && (base.activeImageId || batchFiles.length) ? { workflow: 'generate', selectedMap: {} } : {}),
  }
}
