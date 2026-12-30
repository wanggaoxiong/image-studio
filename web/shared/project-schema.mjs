import {validateBoards} from './industry-boards.mjs'
import {validateLibrary} from './asset-library.mjs'
import { validateCommerce, recoverCommerce } from './commerce.mjs'
import { validateWorkflowPresets } from './industry-workflows.mjs'
export const PROJECT_FIELDS = [
  'boards', 'assetLibrary', 'commerce', 'workflowPresets', 'trash', 'recipes', 'delivery', 'exportPreferences', 'workflow', 'industryScene', 'selectedPromptReference', 'processingScope', 'subjectRegionMap',
  'subjectRuns', 'prompt', 'promptMode', 'size', 'customSizeDraft', 'quality', 'resultCount',
  'background', 'activeWorkspaceTab', 'batchFiles', 'selectedMap', 'referenceMap', 'maskMap',
  'feedbackMap', 'layersMap', 'spatialPinsMap', 'activeImageId', 'activeResultId', 'activeOriginalInputId', 'history',
  'maskEnabled', 'brushSize', 'historyPage', 'historyPageSize', 'connection', 'taskStatus',
]
const maps = ['exportPreferences','delivery','subjectRegionMap', 'subjectRuns', 'customSizeDraft', 'selectedMap', 'referenceMap', 'maskMap', 'feedbackMap', 'layersMap', 'spatialPinsMap', 'connection']
const enums = {
  workflow: ['cutout', 'redesign', 'retouch', 'generate'],
  processingScope: ['whole', 'subjects'], activeWorkspaceTab: ['compare', 'refine', 'history'],
  background: ['auto', 'opaque', 'transparent'], quality: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  taskStatus: ['idle', 'running', 'interrupted'],
}
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype', 'apikey', 'api_key', 'authorization', 'token'])
function safeClone(value) {
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(safeClone)
  return Object.fromEntries(Object.entries(value).filter(([key]) => !unsafeKeys.has(key.toLowerCase())).map(([key, item]) => [key, safeClone(item)]))
}
export function sanitizeWorkspace(input = {}) {
  if (input.schemaVersion !== undefined && input.schemaVersion !== 1) throw new Error('此项目格式版本不受支持，请使用匹配版本的应用。')
  for (const field of ['batchFiles', 'history', 'trash', 'recipes']) {
    if (input[field] !== undefined && (!Array.isArray(input[field]) || input[field].some((item) => !item || typeof item !== 'object' || typeof item.id !== 'string'))) {
      throw new Error(`项目字段 ${field} 格式无效。`)
    }
  }
  for (const field of maps) {
    if (input[field] !== undefined && (!input[field] || typeof input[field] !== 'object' || Array.isArray(input[field]))) throw new Error(`项目字段 ${field} 格式无效。`)
  }
  for (const field of ['prompt', 'size', 'industryScene', 'promptMode', 'selectedPromptReference']) {
    if (input[field] !== undefined && typeof input[field] !== 'string') throw new Error(`项目字段 ${field} 格式无效。`)
  }
  for (const [field, choices] of Object.entries(enums)) {
    if (input[field] !== undefined && !choices.includes(input[field])) throw new Error(`项目字段 ${field} 无效。`)
  }
  for (const group of Object.values(input.subjectRegionMap || {})) {
    if (!group || !Array.isArray(group.regions) || group.regions.some((region) =>
      !region || typeof region.id !== 'string' || !['x', 'y', 'w', 'h'].every((key) => Number.isFinite(region[key])))) throw new Error('项目主体选区格式无效。')
    if(group.regions.some(region=>region.instruction!==undefined&&(typeof region.instruction!=='string'||region.instruction.length>2000)))throw new Error('主体处理说明须为不超过 2000 字符的文字。')
  }
  for (const run of Object.values(input.subjectRuns || {})) {
    if (!run || !run.outcomes || typeof run.outcomes !== 'object' ||
        Object.values(run.outcomes).some((result) => !result || !['pending', 'running', 'succeeded', 'failed', 'interrupted', 'stopped'].includes(result.status))) throw new Error('项目主体任务格式无效。')
  }
  for(const recipe of input.recipes || []) {
    if(typeof recipe.name!=='string' || !recipe.settings || typeof recipe.settings!=='object' || Array.isArray(recipe.settings))throw new Error('项目工作配方格式无效。')
  }
  for(const run of Object.values(input.subjectRuns || {})) for(const outcome of Object.values(run.outcomes || {})) {
    if(outcome.attempts!==undefined && (!Array.isArray(outcome.attempts) || outcome.attempts.some(attempt=>!attempt || typeof attempt.id!=='string')))throw new Error('项目尝试记录格式无效。')
  }
  if (input.boards !== undefined) validateBoards(input.boards)
  if (input.assetLibrary !== undefined) validateLibrary(input.assetLibrary)
  if (input.commerce !== undefined) validateCommerce(input.commerce)
  if (input.workflowPresets !== undefined) validateWorkflowPresets(input.workflowPresets)
  const result = { schemaVersion: 1 }
  for (const field of PROJECT_FIELDS) if (input[field] !== undefined) result[field] = safeClone(input[field])
  // Mobile <=1.5.2 kept text layers inline. Explicitly cleared Pro layers must stay empty.
  for (const item of result.history || []) {
    if (Array.isArray(item.overlayLayers)) {
      result.layersMap ||= {}
      if (!Object.hasOwn(result.layersMap, item.id)) Object.defineProperty(result.layersMap, item.id, {
        value: item.overlayLayers, enumerable: true, writable: true, configurable: true,
      })
      delete item.overlayLayers
    }
  }
  if (result.connection) {
    result.connection = Object.fromEntries(['activeProfileId', 'activeProfileName', 'model', 'capabilityModel', 'baseUrl', 'apiVersion']
      .filter((key) => typeof result.connection[key] === 'string').map((key) => [key, result.connection[key]]))
  }
  return result
}

export function recoverWorkspace(input) {
  const workspace = sanitizeWorkspace(input)
  if (workspace.commerce) recoverCommerce(workspace.commerce)
  let interrupted = workspace.taskStatus === 'running' || workspace.taskStatus === 'interrupted'
  workspace.subjectRuns = Object.fromEntries(Object.entries(workspace.subjectRuns || {}).map(([key, run]) => {
    const outcomes = Object.fromEntries(Object.entries(run.outcomes).map(([id, result]) => {
      if (result.status !== 'running' && result.status !== 'pending') return [id, result]
      interrupted = true
      return [id, { ...result, attempts: (result.attempts || []).map(attempt=>attempt.status==='running'?{...attempt,status:'interrupted',error:'应用中断，云端处理和计费状态未知。'}:attempt), status: 'interrupted', error: '上次处理未收到完成结果。云端可能仍已处理或计费，请确认后手动重试。' }]
    }))
    return [key, { ...run, outcomes, progress: run.progress ? {
      ...run.progress, running: 0,
      interrupted: Math.max(0, run.progress.total - run.progress.completed - run.progress.failed - (run.progress.stopped || 0)),
    } : null }]
  }))
  workspace.batchFiles = (workspace.batchFiles || []).map((item) =>
    item.status === '处理中' ? { ...item, status: '已中断' } : item)
  workspace.taskStatus = interrupted ? 'interrupted' : 'idle'
  return workspace
}

export function connectionMatches(saved, current) {
  if (!saved?.model) return true
  return Boolean(current && saved.model === current.model &&
    (saved.baseUrl || '').replace(/\/+$/, '') === (current.baseUrl || '').replace(/\/+$/, '') &&
    (saved.capabilityModel || saved.model) === (current.capabilityModel || current.model) &&
    (saved.apiVersion || 'v1') === (current.apiVersion || 'v1'))
}
