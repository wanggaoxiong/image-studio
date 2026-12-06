import {createPortal} from 'react-dom'
import ToolbarMenu from './components/workflow/ToolbarMenu.jsx'
import WorkflowModal from './components/workflow/WorkflowModal.jsx'
import {industrySceneOptions} from '../shared/industry-scenes.mjs'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import JSZip from 'jszip'
import './styles.css'
import './workflow.css'
import './studio-chrome.css'
import SubjectInventory from './components/workflow/SubjectInventory.jsx'
import SubjectRegionEditor from './components/workflow/SubjectRegionEditor.jsx'
import {subjectPrompt} from '../shared/subject-regions.mjs'
import InspectionViewer from './components/workflow/InspectionViewer.jsx'
import ExportDialog from './components/workflow/ExportDialog.jsx'
import VersionPanel from './components/workflow/VersionPanel.jsx'
import PromptComposer from './components/workflow/PromptComposer.jsx'
import QueuePanel from './components/workflow/QueuePanel.jsx'
import useCanvasUndo from './components/workflow/useCanvasUndo.js'
import {createQueueControl,defaultDelivery,latestSubjectResults,recipeSettings,resultSource} from './workflow.mjs'
import ImageDimensions from './components/workflow/ImageDimensions.jsx'
import {exportSettings} from '../shared/export-settings.mjs'
import { connectionMatches } from '../shared/project-schema.mjs'
import OutputSettings from './components/OutputSettings.jsx'
import { apiFetch, getSessionToken, setSessionByokConnection, clearSessionByokConnection, getSessionByokSummary } from './api.js'
import { BASE_SIZES, MODEL_IDS, canonicalModel, getModelCapabilities, fitDimensions, validateSize, outputCompatibilityErrors } from '../shared/model-capabilities.mjs'
import { runSubjectTasks } from './subjectTasks.mjs'

const baseSizeOptions = BASE_SIZES
const customSizeOptionValue = '__custom__'
const refineMaskExpansion = 1.18
const refineMaskFeather = 18
const maxEditInputImages = 48
const workflowOptions = [
  {
    value: 'cutout',
    label: '抠图去背景',
    mode: 'edit',
    defaultPrompt:
      '精准保留画面主体的真实外形、材质、文字、标识、结构、数量、颜色与比例，去除原始背景和无关杂物，输出边缘自然完整的透明背景图。主体完整露出，不裁切顶部、底部、侧边或关键细节，四周保留适度留白。',
    prompt:
      '请精准保留主体轮廓与真实信息，去除原始背景与杂物，输出干净的透明背景抠图。不得改变主体材质、结构、文字、标识、人物方向、排版、数量、颜色和比例。必须完整显示主体及其关键组成，不允许局部放大、裁切或改成特写镜头。',
    background: 'transparent',
    maskHint: '适合人物、物品、食品、设备等素材的纯净抠图或批量去背景。',
  },
  {
    value: 'redesign',
    label: '抠图并重设计',
    mode: 'edit',
    defaultPrompt:
      '保留原始主体的真实形状、材质、文字、标识、结构、数量与颜色关系，移除原始背景，并根据目标行业与传播用途重新设计为高质量画面。主体突出、构图清晰、光影统一、信息层级明确。完整保留主体与关键组成，禁止无意裁切或改成局部特写。',
    prompt:
      '请保留原始主体的真实形状、材质、文字、标识、结构、数量和颜色关系，移除原始背景，并围绕目标行业与传播用途进行高质量重设计。要求主体突出、构图简洁、背景与光影风格统一、细节清晰。必须完整显示主体与关键组成，不允许无意裁切或放大到只剩局部。',
    background: 'opaque',
    maskHint: '适合把现有素材升级为广告图、宣传图、封面或行业主题视觉。',
  },
  {
    value: 'retouch',
    label: '局部修复',
    mode: 'edit',
    defaultPrompt:
      '只修掉我圈选或涂抹区域中的问题，未选区域尽量保持像素级稳定。不改变主体结构、标签、品牌文字、logo、材质、配件数量、颜色关系和整体构图。整张图的主体取景必须完整保留，禁止重新裁切、放大或缩放主体，也不要把已删除内容重新补回。',
    prompt:
      '请仅修改我涂抹的区域，去除瑕疵、杂物或局部错误。未涂抹区域必须尽量保持像素级稳定，不允许改变主体结构、品牌细节、品牌文字、logo、标签位置、材质、光影、配件数量、背景透视和整体构图。必须保持整张图的完整主体取景，不允许裁切、放大、缩放，也不要把前一步已经删除或替换掉的内容重新补回。',
    background: 'auto',
    maskHint: '适合污点清理、局部补全和背景小范围整理。',
  },
  {
    value: 'generate',
    label: '文生图',
    mode: 'generate',
    defaultPrompt:
      '生成一张符合目标行业与使用场景的高质量图片，主体明确、构图完整、风格统一、信息层级清晰，画面自然且具有可用性。',
    prompt:
      '请生成一张构图完整、风格统一、适合展示的高质量图片。',
    background: 'opaque',
    maskHint: '适合从提示词生成行业配图、概念视觉、宣传素材或多版创意方案。',
  },
]



const formatTime = (value) => {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) return '时间未知'
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(date)
}

function getCompactFilenameLabel(name, maxBaseLength = 16) {
  const raw = String(name || '').trim()
  if (!raw) {
    return ''
  }

  const lastDotIndex = raw.lastIndexOf('.')
  if (lastDotIndex <= 0 || lastDotIndex === raw.length - 1) {
    return raw.length > maxBaseLength ? `${raw.slice(0, maxBaseLength)}...` : raw
  }

  const base = raw.slice(0, lastDotIndex)
  const extension = raw.slice(lastDotIndex + 1)
  if (base.length <= maxBaseLength) {
    return raw
  }

  return `${base.slice(0, maxBaseLength)}...${extension}`
}

const createSelectionMap = (items, defaultValue = true) =>
  Object.fromEntries(items.map((item) => [item.id, defaultValue]))

const fileToDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

function loadImageElement(source) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = source
  })
}

async function getImageDimensions(source) {
  const image = await loadImageElement(source)
  return {
    width: image.naturalWidth,
    height: image.naturalHeight,
  }
}

function clampUnit(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value))
}

function mergeNearbyBoxes(boxes, width, height) {
  const normalized = boxes.map((box) => ({ ...box }))
  const gapX = Math.max(4, width * 0.025)
  const gapY = Math.max(4, height * 0.025)
  let changed = true
  while (changed) {
    changed = false
    outer: for (let leftIndex = 0; leftIndex < normalized.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < normalized.length; rightIndex += 1) {
        const left = normalized[leftIndex]
        const right = normalized[rightIndex]
        const horizontalGap = Math.max(left.x, right.x) - Math.min(left.x + left.w, right.x + right.w)
        const verticalGap = Math.max(left.y, right.y) - Math.min(left.y + left.h, right.y + right.h)
        const overlapsX = horizontalGap <= gapX
        const overlapsY = verticalGap <= gapY
        if (!overlapsX || !overlapsY) continue
        const leftArea = left.w * left.h
        const rightArea = right.w * right.h
        const isFragmentMerge = Math.min(leftArea, rightArea) < Math.max(leftArea, rightArea) * 0.35
        if ((horizontalGap > 0 || verticalGap > 0) && !isFragmentMerge) continue
        const x = Math.min(left.x, right.x)
        const y = Math.min(left.y, right.y)
        const maxX = Math.max(left.x + left.w, right.x + right.w)
        const maxY = Math.max(left.y + left.h, right.y + right.h)
        normalized.splice(rightIndex, 1)
        normalized[leftIndex] = { x, y, w: maxX - x, h: maxY - y }
        changed = true
        break outer
      }
    }
  }
  return normalized
}

async function detectSubjectRegions(sourceUrl) {
  const image = await loadImageElement(sourceUrl)
  const maxDimension = 640
  const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight))
  const width = Math.max(1, Math.round(image.naturalWidth * scale))
  const height = Math.max(1, Math.round(image.naturalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.drawImage(image, 0, 0, width, height)
  const pixels = context.getImageData(0, 0, width, height).data
  let transparentPixels = 0
  for (let index = 3; index < pixels.length; index += 4) {
    if (pixels[index] < 245) transparentPixels += 1
  }
  const hasAlpha = transparentPixels / (width * height) > 0.02
  const cornerSamples = [
    [0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1],
  ].map(([x, y]) => {
    const offset = (y * width + x) * 4
    return [pixels[offset], pixels[offset + 1], pixels[offset + 2]]
  })
  const background = cornerSamples.reduce(
    (sum, sample) => sum.map((value, index) => value + sample[index] / cornerSamples.length),
    [0, 0, 0],
  )
  const mask = new Uint8Array(width * height)
  for (let pixelIndex = 0; pixelIndex < width * height; pixelIndex += 1) {
    const offset = pixelIndex * 4
    const alpha = pixels[offset + 3]
    if (hasAlpha) {
      mask[pixelIndex] = alpha > 35 ? 1 : 0
      continue
    }
    const red = pixels[offset]
    const green = pixels[offset + 1]
    const blue = pixels[offset + 2]
    const distance = Math.hypot(red - background[0], green - background[1], blue - background[2])
    const channelSpread = Math.max(red, green, blue) - Math.min(red, green, blue)
    const nearNeutralLight = red > 205 && green > 205 && blue > 205 && channelSpread < 24
    mask[pixelIndex] = distance > 52 && !nearNeutralLight ? 1 : 0
  }

  const visited = new Uint8Array(mask.length)
  const components = []
  const minArea = Math.max(18, width * height * 0.00045)
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || visited[start]) continue
    const stack = [start]
    visited[start] = 1
    let minX = width
    let minY = height
    let maxX = 0
    let maxY = 0
    let area = 0
    while (stack.length) {
      const current = stack.pop()
      const x = current % width
      const y = Math.floor(current / width)
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
      area += 1
      const neighbors = [current - 1, current + 1, current - width, current + width]
      for (const neighbor of neighbors) {
        if (neighbor < 0 || neighbor >= mask.length || visited[neighbor] || !mask[neighbor]) continue
        const neighborX = neighbor % width
        if (Math.abs(neighborX - x) > 1) continue
        visited[neighbor] = 1
        stack.push(neighbor)
      }
    }
    if (area >= minArea) {
      components.push({ x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 })
    }
  }

  const merged = mergeNearbyBoxes(components, width, height)
    .filter((box) => box.w * box.h >= width * height * 0.008)
    .sort((left, right) => {
      const rowDistance = Math.abs(left.y - right.y)
      return rowDistance > height * 0.12 ? left.y - right.y : left.x - right.x
    })
    .slice(0, 24)

  const paddingX = width * 0.025
  const paddingY = height * 0.025
  return {
    hasAlpha,
    regions: merged.map((box, index) => {
      const x = clampUnit((box.x - paddingX) / width)
      const y = clampUnit((box.y - paddingY) / height)
      const maxX = clampUnit((box.x + box.w + paddingX) / width)
      const maxY = clampUnit((box.y + box.h + paddingY) / height)
      return {
        id: crypto.randomUUID(),
        label: index + 1,
        x,
        y,
        w: Math.max(0.04, maxX - x),
        h: Math.max(0.04, maxY - y),
        selected: true,
      }
    }),
  }
}

async function cropSubjectImage(sourceUrl, region, keepAlpha = true) {
  const image = await loadImageElement(sourceUrl)
  const sx = Math.max(0, Math.floor(region.x * image.naturalWidth))
  const sy = Math.max(0, Math.floor(region.y * image.naturalHeight))
  const sw = Math.max(1, Math.min(image.naturalWidth - sx, Math.ceil(region.w * image.naturalWidth)))
  const sh = Math.max(1, Math.min(image.naturalHeight - sy, Math.ceil(region.h * image.naturalHeight)))
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const context = canvas.getContext('2d')
  if (!keepAlpha) {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, sw, sh)
  }
  context.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)
  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: sw,
    height: sh,
  }
}

function parseSizeOption(value) {
  const match = /^(\d+)x(\d+)$/.exec(value || '')
  if (!match) {
    return null
  }
  return {
    width: Number(match[1]),
    height: Number(match[2]),
  }
}

function getSizeOptionsForModel(model) {
  return getModelCapabilities(model).sizes
}

function createCustomSizeDraft(width = '', height = '') {
  return {
    width: width ? String(width) : '',
    height: height ? String(height) : '',
  }
}

function normalizeCustomSizeDraft(draft, fallback = { width: 1024, height: 1024 }) {
  return fitDimensions(Number(draft?.width) || fallback.width, Number(draft?.height) || fallback.height)
}

function formatSizeValue(width, height) {
  return `${width}x${height}`
}

function getDefaultCustomSizeForItem(item) {
  return fitDimensions(item?.width || 1024, item?.height || 1024)
}

function getSuggestedSizeStateForImage(item, model) {
  const candidateOptions = getSizeOptionsForModel(model)
  if (!item?.width || !item?.height) {
    return {
      value: candidateOptions[0],
      customDraft: createCustomSizeDraft(),
    }
  }

  if (getModelCapabilities(model).customSize) {
    const customSize = getDefaultCustomSizeForItem(item)
    const customValue = formatSizeValue(customSize.width, customSize.height)
    if (candidateOptions.includes(customValue)) {
      return {
        value: customValue,
        customDraft: createCustomSizeDraft(customSize.width, customSize.height),
      }
    }
    return {
      value: customSizeOptionValue,
      customDraft: createCustomSizeDraft(customSize.width, customSize.height),
    }
  }

  return {
    value: inferBestSizeOption(item.width, item.height, candidateOptions),
    customDraft: createCustomSizeDraft(),
  }
}

function getPreservedSizeValueForItem(item) {
  const normalized = getDefaultCustomSizeForItem(item)
  return formatSizeValue(normalized.width, normalized.height)
}

function inferBestSizeOption(width, height, candidateOptions = baseSizeOptions) {
  if (!width || !height) {
    return candidateOptions[0]
  }

  const targetRatio = width / height
  const ranked = candidateOptions
    .map((option) => {
      const parsed = parseSizeOption(option)
      const ratio = parsed ? parsed.width / parsed.height : 1
      return {
        option,
        distance: Math.abs(Math.log(targetRatio / ratio)),
      }
    })
    .sort((left, right) => left.distance - right.distance)

  return ranked[0]?.option || candidateOptions[0]
}

function describeSizeOption(value) {
  if (value === '2048x2048') {
    return '超清方图'
  }
  if (value === '1024x1536') {
    return '竖版长图比例'
  }
  if (value === '1536x1024') {
    return '横版长图比例'
  }
  return '方图比例'
}

function dataUrlToBlob(dataUrl) {
  const match = /^data:(.+?);base64,(.+)$/.exec(dataUrl || '')
  if (!match) {
    throw new Error('图片数据无效，无法下载')
  }

  const mimeType = match[1]
  const binary = window.atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new Blob([bytes], { type: mimeType })
}

function isDataUrl(value) {
  return typeof value === 'string' && /^data:/i.test(value)
}

function parseDataUrlParts(dataUrl) {
  const match = /^data:(.+?);base64,(.+)$/.exec(dataUrl || '')
  if (!match) {
    throw new Error('图片数据无效，无法下载')
  }
  return {
    mimeType: match[1],
    base64Data: match[2],
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function sourceToBlob(source) {
  if (source instanceof Blob) {
    return source
  }

  if (isDataUrl(source)) {
    return dataUrlToBlob(source)
  }

  if (typeof source === 'string' && source) {
    const response = await fetch(source)
    if (!response.ok) {
      throw new Error(`图片下载失败: ${response.status}`)
    }
    return response.blob()
  }

  throw new Error('图片数据无效，无法下载')
}

async function sourceToDataUrl(source) {
  if (isDataUrl(source)) {
    return source
  }
  return blobToDataUrl(await sourceToBlob(source))
}

async function submitServerDownload({ filename, mimeType, base64Data }) {
  const iframeName = 'download-target-frame'
  let iframe = document.querySelector(`iframe[name=\"${iframeName}\"]`)
  if (!iframe) {
    iframe = document.createElement('iframe')
    iframe.name = iframeName
    iframe.style.display = 'none'
    document.body.appendChild(iframe)
  }

  const form = document.createElement('form')
  form.method = 'POST'
  form.action = '/api/download-file'
  form.target = iframeName
  form.style.display = 'none'

  ;[
    ['sessionToken', await getSessionToken()],
    ['filename', filename],
    ['mimeType', mimeType],
    ['base64Data', base64Data],
  ].forEach(([name, value]) => {
    const input = document.createElement('textarea')
    input.name = name
    input.value = value
    form.appendChild(input)
  })

  document.body.appendChild(form)
  form.submit()
  window.setTimeout(() => {
    document.body.removeChild(form)
  }, 300)
}

async function downloadBinaryFile(source, filename) {
  if (isDataUrl(source)) {
    const { mimeType, base64Data } = parseDataUrlParts(source)
    await submitServerDownload({ filename, mimeType, base64Data })
    return
  }

  const dataUrl = await sourceToDataUrl(source)
  const { mimeType, base64Data } = parseDataUrlParts(dataUrl)
  await submitServerDownload({ filename, mimeType, base64Data })
}

function downloadJsonFile(payload, filename) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  window.setTimeout(() => URL.revokeObjectURL(url), 300)
}

function toFilenameToken(value) {
  return (value || 'image')
    .replace(/\.[^.]+$/, '')
    .trim()
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'image'
}

function formatFilenameTimestamp(value = new Date()) {
  return [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, '0'),
    String(value.getDate()).padStart(2, '0'),
    '-',
    String(value.getHours()).padStart(2, '0'),
    String(value.getMinutes()).padStart(2, '0'),
    String(value.getSeconds()).padStart(2, '0'),
  ].join('')
}

function buildHistoryFilename(name, workflow, createdAt = new Date(), index = 1) {
  return `${toFilenameToken(name)}-${workflow || 'result'}-${formatFilenameTimestamp(createdAt)}-${index}.png`
}

function getRootReference(item) {
  return {
    url: item?.rootOriginalUrl || item?.referenceOriginalUrl || item?.preview || '',
    name: item?.rootOriginalName || item?.referenceOriginalName || item?.name || 'original-image.png',
    type: item?.rootOriginalType || item?.referenceOriginalType || item?.type || 'image/png',
  }
}

function buildZipFilename() {
  const now = new Date()
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
  ].join('')
  return `gpt-image-workbench-${stamp}.zip`
}

function buildConfigTemplateFilename(scope = 'profiles') {
  const now = new Date()
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
  ].join('')
  return `image-tools-${scope}-${stamp}.json`
}

function getConfigProfile(meta, profileId) {
  if (!meta?.profiles?.length) {
    return null
  }
  return (
    meta.profiles.find((profile) => profile.id === profileId) ||
    meta.profiles.find((profile) => profile.isActive) ||
    meta.profiles[0]
  )
}

function createConfigDraft(meta, profileId) {
  const profile = getConfigProfile(meta, profileId)
  return {
    profileId: profile?.id || '',
    profileName: profile?.name || '',
    baseUrl: profile?.baseUrl || meta?.baseUrl || '',
    apiKey: '',
    model: profile?.model || meta?.model || 'gpt-image-2.5-flare',
    capabilityModel: canonicalModel(profile?.model || meta?.model || 'gpt-image-2.5-flare') || (profile ? profile.capabilityModel : meta?.capabilityModel) || '',
    apiVersion:
      (profile?.apiVersion || meta?.apiVersion) &&
      (profile?.apiVersion || meta?.apiVersion) !== 'v1'
        ? profile?.apiVersion || meta?.apiVersion
        : '',
  }
}

function sanitizeHistoryEntries(entries) {
  return limitHistoryEntries(entries).map((item) => ({
    ...item,
    createdAt:
      item.createdAt instanceof Date ? item.createdAt.toISOString() : item.createdAt,
  }))
}

function hydrateHistoryEntries(entries) {
  return entries.map((item) => ({
    ...item,
    createdAt: new Date(item.createdAt),
  }))
}

function getHistoryGroupKey(item) {
  return item?.taskGroupId || item?.batchId || item?.id || ''
}

function groupHistoryEntries(entries) {
  const groups = new Map()
  entries.forEach((item) => {
    const key = getHistoryGroupKey(item)
    const existing = groups.get(key)
    if (existing) {
      existing.entries.push(item)
      return
    }
    groups.set(key, {
      id: key,
      createdAt: item.createdAt,
      workflow: item.workflow,
      sourceId: item.sourceId || '',
      entries: [item],
    })
  })

  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      entries: latestSubjectResults(group.entries).sort((left, right) => (left.batchIndex || 0) - (right.batchIndex || 0)),
    }))
    .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt))
}

function limitHistoryEntries(entries) { return entries } // Pagination limits UI only; never silently discard versions.

function getHistoryPreviewSlotCount(entryCount) {
  if (entryCount <= 1) {
    return 1
  }
  if (entryCount <= 4) {
    return 4
  }
  if (entryCount <= 9) {
    return 9
  }
  return 16
}

function buildHistoryPreviewCells(entries) {
  const slotCount = getHistoryPreviewSlotCount(entries.length)
  const visibleEntries = entries.slice(0, slotCount)
  const cells = visibleEntries.map((entry) => ({
    id: entry.id,
    entry,
    overflow: null,
    placeholder: false,
  }))

  while (cells.length < slotCount) {
    cells.push({
      id: `placeholder-${cells.length + 1}`,
      entry: null,
      overflow: null,
      placeholder: true,
    })
  }

  if (entries.length > slotCount) {
    const overflowCount = entries.length - slotCount
    cells[slotCount - 1] = {
      id: `${visibleEntries[slotCount - 1]?.id || 'overflow'}-overflow`,
      entry: visibleEntries[slotCount - 1] || null,
      overflow: overflowCount,
      placeholder: false,
    }
  }

  return {
    slotCount,
    cells,
  }
}

function getWorkflowMeta(workflow) {
  return workflowOptions.find((item) => item.value === workflow) || workflowOptions[0]
}

function getIndustrySceneMeta(scene) {
  return industrySceneOptions.find((item) => item.value === scene) || industrySceneOptions[0]
}

function getDefaultQualityForModel(model) {
  return getModelCapabilities(model).defaultQuality
}

function supportsTransparentBackground(model) {
  return getModelCapabilities(model).transparent
}

function getWorkflowDefaultBackground(workflow, model) {
  const meta = getWorkflowMeta(workflow)
  if (workflow === 'cutout') {
    return supportsTransparentBackground(model) ? 'transparent' : 'opaque'
  }
  return meta.background
}

function normalizeBackgroundForRequest(background) {
  return !background || background === 'auto' ? undefined : background
}

function getWorkflowDefaultPrompt(workflow, model, scene = 'general') {
  const meta = getWorkflowMeta(workflow)
  const sceneMeta = getIndustrySceneMeta(scene)
  let basePrompt = meta.defaultPrompt || meta.prompt
  if (workflow === 'cutout') {
    if (!supportsTransparentBackground(model)) {
      basePrompt = '精准保留画面主体的真实外形、材质、文字、标识、结构、数量、颜色与比例，去除原始背景和无关杂物，输出干净的纯色背景图。边缘自然完整，主体完整露出，不裁切顶部、底部、侧边或关键细节，四周保留适度留白。'
    }
  }
  const sceneGuidance = sceneMeta.guidance?.[workflow]
  return sceneGuidance ? `${basePrompt} ${sceneGuidance}` : basePrompt
}

function getAssetRoleMeta(item) {
  if (item?.assetRole === 'derived') {
    return { label: '精修衍生', tone: 'derived' }
  }
  return { label: '原图底板', tone: 'original' }
}

function getAssetStatusMeta(item, activeItemId, workflow, referenceMap) {
  if (workflow === 'redesign' && item?.id === activeItemId) {
    return { label: '主图', tone: 'main' }
  }
  if (workflow === 'redesign' && referenceMap[item?.id]) {
    return { label: '参考图', tone: 'reference' }
  }
  return getAssetRoleMeta(item)
}

function getAssetStatusLabel(item, activeItemId, workflow, referenceMap) {
  return getAssetStatusMeta(item, activeItemId, workflow, referenceMap).label
}

function getAssetStatusTone(item, activeItemId, workflow, referenceMap) {
  return getAssetStatusMeta(item, activeItemId, workflow, referenceMap).tone
}

function getAssetLineageText(item, assetMap) {
  if (!item) {
    return ''
  }
  if (item.assetRole === 'derived') {
    const workflowLabel = getWorkflowMeta(item.assetSourceWorkflow || 'retouch').label
    const parentItem = item.parentAssetId ? assetMap[item.parentAssetId] : null
    const parentName = parentItem?.name || item.parentAssetName || '上一版工作图'
    if (item.lineageDepth > 0) {
      return `第 ${item.lineageDepth} 轮精修底图 · 基于 ${parentName} 继续${workflowLabel}`
    }
    return `基于 ${parentName} 继续${workflowLabel}`
  }
  return '上传原图底板，生成结果会进入右侧历史区，不覆盖原素材。'
}

function composePrompt(workflow, userPrompt, promptMode = 'standard', model, scene = 'general') {
  const meta = getWorkflowMeta(workflow)
  const trimmedPrompt = userPrompt.trim()
  if (promptMode === 'refine') {
    return trimmedPrompt || meta.prompt
  }
  return trimmedPrompt || getWorkflowDefaultPrompt(workflow, model, scene)
}

function createEmptyFeedbackState() {
  return {
    regions: [],
    drawShape: 'circle',
    note: '',
    touched: false,
    maskDataUrl: '',
    overlayDataUrl: '',
    activeIndex: -1,
  }
}

function normalizeRegionSelection(selection) {
  if (!selection) {
    return null
  }
  const shape =
    selection.shape === 'rect' || (!selection.shape && 'x' in selection && 'w' in selection)
      ? 'rect'
      : 'circle'

  if (shape === 'rect') {
    const width = Math.abs(Number(selection.w) || 0)
    const height = Math.abs(Number(selection.h) || 0)
    return {
      shape: 'rect',
      x: Number(selection.x) || 0,
      y: Number(selection.y) || 0,
      w: width,
      h: height,
    }
  }

  return {
    shape: 'circle',
    cx: Number(selection.cx) || 0,
    cy: Number(selection.cy) || 0,
    r: Math.abs(Number(selection.r) || 0),
  }
}

function getRegionCenter(region) {
  if (!region) {
    return { x: 0.5, y: 0.5 }
  }
  if (region.shape === 'rect') {
    return {
      x: region.x + region.w / 2,
      y: region.y + region.h / 2,
    }
  }
  return {
    x: region.cx,
    y: region.cy,
  }
}

function getRegionMaxSpan(region) {
  if (!region) {
    return 0
  }
  return region.shape === 'rect' ? Math.max(region.w, region.h) : region.r * 2
}

function getContainedImageMetrics(containerRect, imageWidth, imageHeight) {
  if (!containerRect || !imageWidth || !imageHeight) {
    return null
  }
  const containerRatio = containerRect.width / containerRect.height
  const imageRatio = imageWidth / imageHeight

  let drawWidth = containerRect.width
  let drawHeight = containerRect.height
  let offsetX = 0
  let offsetY = 0

  if (imageRatio > containerRatio) {
    drawHeight = containerRect.width / imageRatio
    offsetY = (containerRect.height - drawHeight) / 2
  } else {
    drawWidth = containerRect.height * imageRatio
    offsetX = (containerRect.width - drawWidth) / 2
  }

  return {
    left: containerRect.left + offsetX,
    top: containerRect.top + offsetY,
    width: drawWidth,
    height: drawHeight,
  }
}

function normalizeFeedbackState(value) {
  const base = createEmptyFeedbackState()
  if (!value) {
    return base
  }

  const legacyCircles = Array.isArray(value.circles)
    ? value.circles.map(normalizeRegionSelection).filter(Boolean)
    : []
  const regions = Array.isArray(value.regions)
    ? value.regions
        .map((region, index) => ({
          id: region?.id || `region-${index + 1}`,
          resultCircle: normalizeRegionSelection(region?.resultCircle),
          originalCircle: normalizeRegionSelection(region?.originalCircle),
        }))
        .filter((region) => region.resultCircle)
    : legacyCircles.map((circle, index) => ({
        id: `region-${index + 1}`,
        resultCircle: circle,
        originalCircle: null,
      }))

  return {
    ...base,
    ...value,
    regions,
    drawShape: value.drawShape === 'rect' ? 'rect' : 'circle',
    activeIndex:
      regions.length > 0
        ? Math.min(
            value.activeIndex >= 0 ? value.activeIndex : regions.length - 1,
            regions.length - 1,
          )
        : -1,
  }
}

function getFeedbackResultCircles(value) {
  return normalizeFeedbackState(value).regions
    .map((region) => region.resultCircle)
    .filter(Boolean)
}

function buildRefinePrompt(contextLabel, note, circleCount, useOriginalReference, sizeLabel = '') {
  const parts = []
  parts.push('请基于当前结果图做局部精修，以下要求按优先级执行：')
  if (note.trim()) {
    parts.push(`1. 优先处理这些明确问题：${note.trim()}`)
  }
  if (circleCount > 0) {
    parts.push(`2. 只修正当前选中的 ${circleCount} 处问题区域。`)
  }
  if (useOriginalReference) {
    parts.push('3. 必须同时对照原始整图与原始局部参考，只把它们用于校正选区内的品牌细节、人物方向、文案、边缘位置、结构比例和贴标关系，不得把整张图恢复成原始背景、原始取景或原始打光。')
  }
  parts.push('4. 必须严格保留当前结果图的完整构图、主体大小、机位和留白，不允许裁切、放大、缩放主体或改成局部特写，杯身上下边缘都必须完整保留。')
  if (sizeLabel) {
    parts.push(`5. 最终输出必须继续保持当前结果图的 ${describeSizeOption(sizeLabel)}，不得改成方图、横图或更紧的近景裁切。`)
  }
  parts.push('6. 掩码外区域必须保持当前结果图一致，不得改动主体轮廓、标签、材质、光影、阴影、背景透视或其他未选区域细节。')
  parts.push('7. 选区内新生成的内容必须与周围未选区域在透视、边缘、轮廓、标签基线和文字框位置上自然衔接，不能出现贴片感、错位、上下左右偏移或局部拼接痕迹。')
  parts.push('8. 禁止输出任何辅助标记，包括蓝圈、红圈、橙圈、边框、编号、描边、高亮、定位框、裁片拼贴痕迹或任何批注元素。')
  parts.push('9. 原图参考和局部裁片只用于识别差异，不得把示意圈、局部放大感、裁片边框或拼贴布局复制到最终整图里。')
  if (contextLabel) {
    parts.push(`10. 整体风格只需延续上一轮的“${contextLabel}”方向，不要重新大幅改图。`)
  }
  return parts.join('\n')
}

function getRegionPreviewStyle(region) {
  if (!region) {
    return {}
  }
  const center = getRegionCenter(region)
  const safeSpan = Math.max(getRegionMaxSpan(region), 0.08)
  const zoom = Math.min(4.6, Math.max(1.9, 0.68 / safeSpan))
  return {
    transform: `scale(${zoom})`,
    transformOrigin: `${center.x * 100}% ${center.y * 100}%`,
  }
}

function getRegionCropBounds(region, width, height, options = {}) {
  if (!region || !width || !height) {
    return null
  }
  const paddingRatio = options.paddingRatio ?? 0.12
  const circleScale = options.circleScale ?? 2.8
  const minCropPx = options.minCropPx ?? 42

  if (region.shape === 'rect') {
    const rawWidth = Math.max(region.w * width, 1)
    const rawHeight = Math.max(region.h * height, 1)
    const padding = Math.max(Math.max(rawWidth, rawHeight) * paddingRatio, 6)
    const cropWidth = Math.min(width, rawWidth + padding * 2)
    const cropHeight = Math.min(height, rawHeight + padding * 2)
    const centerX = (region.x + region.w / 2) * width
    const centerY = (region.y + region.h / 2) * height
    return {
      sx: Math.max(0, Math.min(width - cropWidth, centerX - cropWidth / 2)),
      sy: Math.max(0, Math.min(height - cropHeight, centerY - cropHeight / 2)),
      sw: cropWidth,
      sh: cropHeight,
    }
  }

  const radius = Math.max(region.r * width, 1)
  const cropSize = Math.min(
    width,
    Math.min(height, Math.max(radius * circleScale, minCropPx)),
  )
  const centerX = region.cx * width
  const centerY = region.cy * height
  return {
    sx: Math.max(0, Math.min(width - cropSize, centerX - cropSize / 2)),
    sy: Math.max(0, Math.min(height - cropSize, centerY - cropSize / 2)),
    sw: cropSize,
    sh: cropSize,
  }
}

async function buildRegionPreviewDataUrl(sourceUrl, region, previewMode = 'standard') {
  if (!sourceUrl || !region) {
    return ''
  }
  const image = await loadImageElement(sourceUrl)
  const isTight = previewMode === 'tight'
  const bounds = getRegionCropBounds(region, image.naturalWidth, image.naturalHeight, {
    paddingRatio: region.shape === 'rect' ? (isTight ? 0.015 : 0.03) : isTight ? 0.008 : 0.02,
    circleScale: region.shape === 'rect' ? 2.8 : isTight ? 2.02 : 2.2,
    minCropPx: isTight ? 24 : 42,
  })
  if (!bounds) {
    return ''
  }
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(Math.round(bounds.sw), 1)
  canvas.height = Math.max(Math.round(bounds.sh), 1)
  const context = canvas.getContext('2d')
  context.drawImage(
    image,
    bounds.sx,
    bounds.sy,
    bounds.sw,
    bounds.sh,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  const scaleX = canvas.width / bounds.sw
  const scaleY = canvas.height / bounds.sh
  context.save()
  context.strokeStyle = 'rgba(255, 92, 92, 0.95)'
  context.fillStyle = 'rgba(255, 92, 92, 0.08)'
  context.lineWidth = Math.max(2, Math.min(canvas.width, canvas.height) / 50)
  if (region.shape === 'rect') {
    const x = region.x * image.naturalWidth - bounds.sx
    const y = region.y * image.naturalHeight - bounds.sy
    const w = region.w * image.naturalWidth
    const h = region.h * image.naturalHeight
    context.beginPath()
    context.rect(x * scaleX, y * scaleY, w * scaleX, h * scaleY)
    context.fill()
    context.stroke()
  } else {
    const cx = (region.cx * image.naturalWidth - bounds.sx) * scaleX
    const cy = (region.cy * image.naturalHeight - bounds.sy) * scaleY
    const r = region.r * image.naturalWidth * scaleX
    context.beginPath()
    context.arc(cx, cy, r, 0, Math.PI * 2)
    context.fill()
    context.stroke()
  }
  context.restore()
  return canvas.toDataURL('image/png')
}

async function drawDataUrlToCanvas(context, dataUrl) {
  const image = await loadImageElement(dataUrl)
  context.drawImage(image, 0, 0, context.canvas.width, context.canvas.height)
}

function drawRegionShape(context, region, width, height, options = {}) {
  if (!region) {
    return
  }
  const scale = options.scale ?? 1
  if (region.shape === 'rect') {
    const rectWidth = region.w * width * scale
    const rectHeight = region.h * height * scale
    const centerX = (region.x + region.w / 2) * width
    const centerY = (region.y + region.h / 2) * height
    context.beginPath()
    context.rect(centerX - rectWidth / 2, centerY - rectHeight / 2, rectWidth, rectHeight)
    return
  }
  context.beginPath()
  context.arc(
    region.cx * width,
    region.cy * height,
    region.r * width * scale,
    0,
    Math.PI * 2,
  )
}

async function buildCircleAssets(width, height, circles, options = {}) {
  const maskCanvas = document.createElement('canvas')
  const overlayCanvas = document.createElement('canvas')
  maskCanvas.width = width
  maskCanvas.height = height
  overlayCanvas.width = width
  overlayCanvas.height = height

  const maskContext = maskCanvas.getContext('2d')
  const overlayContext = overlayCanvas.getContext('2d')
  const maskScale = options.maskScale ?? 1
  const featherPx = options.featherPx ?? 0
  maskContext.fillStyle = '#000'
  maskContext.fillRect(0, 0, width, height)

  circles.forEach((circle, index) => {
    const featherRadius =
      circle.shape === 'rect'
        ? Math.min(
            Math.max(featherPx, 0),
            Math.max(Math.max(circle.w * width, circle.h * height) * maskScale - 1, 0),
          )
        : Math.min(
            Math.max(featherPx, 0),
            Math.max(circle.r * width * maskScale - 1, 0),
          )

    maskContext.save()
    maskContext.globalCompositeOperation = 'destination-out'
    if (featherRadius > 0) {
      const tempCanvas = document.createElement('canvas')
      tempCanvas.width = width
      tempCanvas.height = height
      const tempContext = tempCanvas.getContext('2d')
      tempContext.filter = `blur(${Math.max(featherRadius / 2, 1)}px)`
      tempContext.fillStyle = '#ffffff'
      drawRegionShape(tempContext, circle, width, height, { scale: maskScale })
      tempContext.fill()
      maskContext.drawImage(tempCanvas, 0, 0)
    } else {
      maskContext.fillStyle = '#ffffff'
      drawRegionShape(maskContext, circle, width, height, { scale: maskScale })
      maskContext.fill()
    }
    maskContext.restore()

    const center = getRegionCenter(circle)
    const centerX = center.x * width
    const centerY = center.y * height

    overlayContext.save()
    overlayContext.strokeStyle = 'rgba(255, 122, 54, 0.95)'
    overlayContext.fillStyle = 'rgba(255, 122, 54, 0.18)'
    overlayContext.lineWidth = Math.max(width / 180, 4)
    drawRegionShape(overlayContext, circle, width, height)
    overlayContext.fill()
    overlayContext.stroke()
    overlayContext.fillStyle = '#ffffff'
    overlayContext.font = `700 ${Math.max(width / 40, 24)}px sans-serif`
    overlayContext.textAlign = 'center'
    overlayContext.textBaseline = 'middle'
    overlayContext.fillText(String(index + 1), centerX, centerY)
    overlayContext.restore()
  })

  return {
    maskDataUrl: circles.length ? maskCanvas.toDataURL('image/png') : '',
    overlayDataUrl: circles.length ? overlayCanvas.toDataURL('image/png') : '',
  }
}

async function buildReferenceCropSheet(sourceUrl, circles) {
  if (!sourceUrl || !circles?.length) {
    return ''
  }

  const image = await loadImageElement(sourceUrl)

  const cellSize = 360
  const gap = 18
  const cols = Math.min(2, circles.length)
  const rows = Math.ceil(circles.length / cols)
  const canvas = document.createElement('canvas')
  canvas.width = cols * cellSize + (cols + 1) * gap
  canvas.height = rows * cellSize + (rows + 1) * gap

  const context = canvas.getContext('2d')
  context.fillStyle = '#f8f5ef'
  context.fillRect(0, 0, canvas.width, canvas.height)

  circles.forEach((circle, index) => {
    const col = index % cols
    const row = Math.floor(index / cols)
    const targetX = gap + col * (cellSize + gap)
    const targetY = gap + row * (cellSize + gap)
    let sx = 0
    let sy = 0
    let cropWidth = image.naturalWidth
    let cropHeight = image.naturalHeight

    if (circle.shape === 'rect') {
      const rawWidth = Math.max(circle.w * image.naturalWidth, image.naturalWidth * 0.12)
      const rawHeight = Math.max(circle.h * image.naturalHeight, image.naturalHeight * 0.12)
      const padding = Math.max(Math.max(rawWidth, rawHeight) * 0.28, 36)
      const centerX = (circle.x + circle.w / 2) * image.naturalWidth
      const centerY = (circle.y + circle.h / 2) * image.naturalHeight
      cropWidth = Math.min(image.naturalWidth, rawWidth + padding * 2)
      cropHeight = Math.min(image.naturalHeight, rawHeight + padding * 2)
      sx = Math.max(0, Math.min(image.naturalWidth - cropWidth, centerX - cropWidth / 2))
      sy = Math.max(0, Math.min(image.naturalHeight - cropHeight, centerY - cropHeight / 2))
    } else {
      const cx = circle.cx * image.naturalWidth
      const cy = circle.cy * image.naturalHeight
      const radius = circle.r * image.naturalWidth
      const cropSize = Math.max(radius * 4.4, image.naturalWidth * 0.2)
      cropWidth = cropSize
      cropHeight = cropSize
      sx = Math.max(0, Math.min(image.naturalWidth - cropSize, cx - cropSize / 2))
      sy = Math.max(0, Math.min(image.naturalHeight - cropSize, cy - cropSize / 2))
    }

    context.fillStyle = '#ffffff'
    context.fillRect(targetX, targetY, cellSize, cellSize)
    context.drawImage(
      image,
      sx,
      sy,
      cropWidth,
      cropHeight,
      targetX,
      targetY,
      cellSize,
      cellSize,
    )
  })

  return canvas.toDataURL('image/png')
}

async function mergeMaskedResult(baseUrl, generatedUrl, maskDataUrl) {
  if (!baseUrl || !generatedUrl || !maskDataUrl) {
    return generatedUrl
  }

  const [baseImage, generatedImage, maskImage] = await Promise.all([
    loadImageElement(baseUrl),
    loadImageElement(generatedUrl),
    loadImageElement(maskDataUrl),
  ])

  const width = baseImage.naturalWidth
  const height = baseImage.naturalHeight
  const baseCanvas = document.createElement('canvas')
  const generatedCanvas = document.createElement('canvas')
  const maskCanvas = document.createElement('canvas')
  const blendMaskCanvas = document.createElement('canvas')
  const outputCanvas = document.createElement('canvas')

  ;[baseCanvas, generatedCanvas, maskCanvas, blendMaskCanvas, outputCanvas].forEach((canvas) => {
    canvas.width = width
    canvas.height = height
  })

  const baseContext = baseCanvas.getContext('2d')
  const generatedContext = generatedCanvas.getContext('2d')
  const maskContext = maskCanvas.getContext('2d')
  const blendMaskContext = blendMaskCanvas.getContext('2d')
  const outputContext = outputCanvas.getContext('2d')

  baseContext.drawImage(baseImage, 0, 0, width, height)
  generatedContext.drawImage(generatedImage, 0, 0, width, height)
  maskContext.drawImage(maskImage, 0, 0, width, height)
  blendMaskContext.filter = `blur(${Math.max(6, Math.min(width, height) / 180)}px)`
  blendMaskContext.drawImage(maskCanvas, 0, 0, width, height)

  const baseData = baseContext.getImageData(0, 0, width, height)
  const generatedData = generatedContext.getImageData(0, 0, width, height)
  const maskData = blendMaskContext.getImageData(0, 0, width, height)
  const outputData = outputContext.createImageData(width, height)

  for (let index = 0; index < outputData.data.length; index += 4) {
    const blend = 1 - maskData.data[index + 3] / 255
    outputData.data[index] = Math.round(
      baseData.data[index] * (1 - blend) + generatedData.data[index] * blend,
    )
    outputData.data[index + 1] = Math.round(
      baseData.data[index + 1] * (1 - blend) + generatedData.data[index + 1] * blend,
    )
    outputData.data[index + 2] = Math.round(
      baseData.data[index + 2] * (1 - blend) + generatedData.data[index + 2] * blend,
    )
    outputData.data[index + 3] = Math.round(
      baseData.data[index + 3] * (1 - blend) + generatedData.data[index + 3] * blend,
    )
  }

  outputContext.putImageData(outputData, 0, 0)
  return outputCanvas.toDataURL('image/png')
}


function MaskEditor({
  imageUrl,
  imageName,
  value,
  enabled,
  brushSize,
  onChange,
}) {
  const overlayRef = useRef(null)
  const maskRef = useRef(null)
  const drawingRef = useRef(false)
  const lastPointRef = useRef(null)
  const [aspectRatio, setAspectRatio] = useState('1 / 1')

  useEffect(() => {
    if (!imageUrl || !overlayRef.current || !maskRef.current) {
      return
    }

    let cancelled = false
    const image = new Image()
    image.onload = async () => {
      if (cancelled) {
        return
      }

      const overlayCanvas = overlayRef.current
      const maskCanvas = maskRef.current
      overlayCanvas.width = image.naturalWidth
      overlayCanvas.height = image.naturalHeight
      maskCanvas.width = image.naturalWidth
      maskCanvas.height = image.naturalHeight
      setAspectRatio(`${image.naturalWidth} / ${image.naturalHeight}`)

      const overlayContext = overlayCanvas.getContext('2d')
      const maskContext = maskCanvas.getContext('2d')
      overlayContext.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height)
      maskContext.clearRect(0, 0, maskCanvas.width, maskCanvas.height)
      maskContext.fillStyle = '#000'
      maskContext.fillRect(0, 0, maskCanvas.width, maskCanvas.height)

      const overlayPreviewUrl = value?.previewOverlayDataUrl || value?.overlayDataUrl
      if (overlayPreviewUrl) {
        await drawDataUrlToCanvas(overlayContext, overlayPreviewUrl)
      }

      if (value?.maskDataUrl) {
        maskContext.clearRect(0, 0, maskCanvas.width, maskCanvas.height)
        await drawDataUrlToCanvas(maskContext, value.maskDataUrl)
      }
    }

    image.src = imageUrl
    return () => {
      cancelled = true
    }
  }, [imageUrl, value?.maskDataUrl, value?.overlayDataUrl, value?.previewOverlayDataUrl])

  const emitMask = (touched) => {
    const overlayCanvas = overlayRef.current
    const maskCanvas = maskRef.current
    if (!overlayCanvas || !maskCanvas) {
      return
    }
    onChange({
      touched,
      overlayDataUrl: touched ? overlayCanvas.toDataURL('image/png') : '',
      maskDataUrl: touched ? maskCanvas.toDataURL('image/png') : '',
    })
  }

  const getPoint = (event) => {
    const overlayCanvas = overlayRef.current
    if (!overlayCanvas) {
      return { x: 0, y: 0 }
    }

    const rect = overlayCanvas.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * overlayCanvas.width,
      y: ((event.clientY - rect.top) / rect.height) * overlayCanvas.height,
    }
  }

  const drawSegment = (fromPoint, toPoint) => {
    const overlayCanvas = overlayRef.current
    const maskCanvas = maskRef.current
    if (!overlayCanvas || !maskCanvas) {
      return
    }

    const overlayContext = overlayCanvas.getContext('2d')
    const maskContext = maskCanvas.getContext('2d')

    overlayContext.save()
    overlayContext.globalCompositeOperation = 'source-over'
    overlayContext.lineCap = 'round'
    overlayContext.lineJoin = 'round'
    overlayContext.strokeStyle = 'rgba(255, 119, 56, 0.55)'
    overlayContext.lineWidth = brushSize
    overlayContext.beginPath()
    overlayContext.moveTo(fromPoint.x, fromPoint.y)
    overlayContext.lineTo(toPoint.x, toPoint.y)
    overlayContext.stroke()
    overlayContext.restore()

    maskContext.save()
    maskContext.globalCompositeOperation = 'destination-out'
    maskContext.lineCap = 'round'
    maskContext.lineJoin = 'round'
    maskContext.strokeStyle = 'rgba(0, 0, 0, 1)'
    maskContext.lineWidth = brushSize
    maskContext.beginPath()
    maskContext.moveTo(fromPoint.x, fromPoint.y)
    maskContext.lineTo(toPoint.x, toPoint.y)
    maskContext.stroke()
    maskContext.restore()
  }

  const startDrawing = (event) => {
    if (!enabled) {
      return
    }
    drawingRef.current = true
    const point = getPoint(event)
    lastPointRef.current = point
    drawSegment(point, point)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const continueDrawing = (event) => {
    if (!enabled || !drawingRef.current || !lastPointRef.current) {
      return
    }
    const point = getPoint(event)
    drawSegment(lastPointRef.current, point)
    lastPointRef.current = point
  }

  const stopDrawing = () => {
    if (!drawingRef.current) {
      return
    }
    drawingRef.current = false
    lastPointRef.current = null
    emitMask(true)
  }

  const resetMask = () => {
    const overlayCanvas = overlayRef.current
    const maskCanvas = maskRef.current
    if (!overlayCanvas || !maskCanvas) {
      return
    }

    const overlayContext = overlayCanvas.getContext('2d')
    const maskContext = maskCanvas.getContext('2d')
    overlayContext.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height)
    maskContext.clearRect(0, 0, maskCanvas.width, maskCanvas.height)
    maskContext.fillStyle = '#000'
    maskContext.fillRect(0, 0, maskCanvas.width, maskCanvas.height)
    onChange({
      touched: false,
      overlayDataUrl: '',
      maskDataUrl: '',
    })
  }

  return (
    <div className="mask-workbench">
      <div className="mask-toolbar">
        <div className="mask-tip">
          <strong>{imageName || '局部修复'}</strong>
          <span>涂抹需要修改的区域，未涂抹区域尽量保持不变。</span>
        </div>
        <button className="toolbar-link" onClick={resetMask} type="button">
          清空掩码
        </button>
      </div>

      <div className="mask-stage" style={{ aspectRatio }}>
        <img alt={imageName || 'mask target'} className="mask-base-image" src={imageUrl} />
        <canvas
          className={enabled ? 'mask-overlay enabled' : 'mask-overlay'}
          onPointerCancel={stopDrawing}
          onPointerDown={startDrawing}
          onPointerLeave={stopDrawing}
          onPointerMove={continueDrawing}
          onPointerUp={stopDrawing}
          ref={overlayRef}
        />
      </div>
      <canvas ref={maskRef} style={{ display: 'none' }} />
    </div>
  )
}

function CircleFeedbackEditor({
  imageUrl,
  imageName,
  onChange,
  onSelectCircle,
  selectedIndex,
  value,
}) {
  const stageRef = useRef(null)
  const drawingRef = useRef(false)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [draftCircle, setDraftCircle] = useState(null)
  const feedbackState = useMemo(() => normalizeFeedbackState(value), [value])
  const circles = feedbackState.regions.map((region) => region.resultCircle).filter(Boolean)
  const drawShape = feedbackState.drawShape === 'rect' ? 'rect' : 'circle'
  const aspectRatio =
    dimensions.width && dimensions.height
      ? `${dimensions.width} / ${dimensions.height}`
      : '1 / 1'

  useEffect(() => {
    if(!imageUrl)return
    let cancelled=false
    const image=new Image()
    image.onload=()=>{if(!cancelled)setDimensions({width:image.naturalWidth,height:image.naturalHeight})}
    image.src=imageUrl
    return()=>{cancelled=true}
  },[imageUrl])

  const getNaturalPoint = (event) => {
    if (!stageRef.current || !dimensions.width || !dimensions.height) {
      return null
    }
    const rect = stageRef.current.getBoundingClientRect()
    const imageRect = getContainedImageMetrics(rect, dimensions.width, dimensions.height)
    if (!imageRect) {
      return null
    }
    const localX = event.clientX - imageRect.left
    const localY = event.clientY - imageRect.top
    if (localX < 0 || localY < 0 || localX > imageRect.width || localY > imageRect.height) {
      return null
    }
    return {
      x: (localX / imageRect.width) * dimensions.width,
      y: (localY / imageRect.height) * dimensions.height,
    }
  }

  const emitCircles = async (nextCircles, nextActiveIndex = nextCircles.length - 1) => {
    if (!dimensions.width || !dimensions.height) {
      return
    }
    const assets = await buildCircleAssets(
      dimensions.width,
      dimensions.height,
      nextCircles,
      {
        maskScale: refineMaskExpansion,
        featherPx: Math.max(refineMaskFeather, dimensions.width / 160),
      },
    )
    onChange({
      ...feedbackState,
      touched: nextCircles.length > 0,
      circles: nextCircles,
      activeIndex: nextCircles.length ? Math.max(0, Math.min(nextActiveIndex, nextCircles.length - 1)) : -1,
      ...assets,
    })
  }

  const handlePointerDown = (event) => {
    if (!dimensions.width || !dimensions.height) {
      return
    }
    drawingRef.current = true
    const point = getNaturalPoint(event)
    if (!point) {
      drawingRef.current = false
      return
    }
    if (drawShape === 'rect') {
      setDraftCircle({
        shape: 'rect',
        startX: point.x,
        startY: point.y,
        x: point.x,
        y: point.y,
        w: 1,
        h: 1,
      })
    } else {
      setDraftCircle({
        shape: 'circle',
        cx: point.x,
        cy: point.y,
        r: 1,
      })
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event) => {
    if (!drawingRef.current || !draftCircle) {
      return
    }
    const point = getNaturalPoint(event)
    if (!point) {
      return
    }
    if (draftCircle.shape === 'rect') {
      const nextX = Math.min(draftCircle.startX, point.x)
      const nextY = Math.min(draftCircle.startY, point.y)
      setDraftCircle((current) =>
        current
          ? {
              ...current,
              x: nextX,
              y: nextY,
              w: Math.abs(point.x - draftCircle.startX),
              h: Math.abs(point.y - draftCircle.startY),
            }
          : null,
      )
      return
    }
    const radius = Math.hypot(point.x - draftCircle.cx, point.y - draftCircle.cy)
    setDraftCircle((current) => (current ? { ...current, r: radius } : null))
  }

  const handlePointerUp = async () => {
    if (!drawingRef.current || !draftCircle || !dimensions.width) {
      drawingRef.current = false
      setDraftCircle(null)
      return
    }
    drawingRef.current = false
    const normalizedRegion =
      draftCircle.shape === 'rect'
        ? draftCircle.w > 12 && draftCircle.h > 12
          ? {
              shape: 'rect',
              x: draftCircle.x / dimensions.width,
              y: draftCircle.y / dimensions.height,
              w: draftCircle.w / dimensions.width,
              h: draftCircle.h / dimensions.height,
            }
          : null
        : draftCircle.r > 12
          ? {
              shape: 'circle',
              cx: draftCircle.cx / dimensions.width,
              cy: draftCircle.cy / dimensions.height,
              r: draftCircle.r / dimensions.width,
            }
          : null
    if (normalizedRegion) {
      const nextCircles = [
        ...circles,
        normalizedRegion,
      ]
      const nextIndex = nextCircles.length - 1
      await emitCircles(nextCircles, nextIndex)
      onSelectCircle?.(nextIndex)
    }
    setDraftCircle(null)
  }

  const handleClear = async () => {
    await emitCircles([], -1)
    onSelectCircle?.(-1)
  }

  const handleUndo = async () => {
    if (!circles.length) {
      return
    }
    const nextCircles = circles.slice(0, -1)
    const nextIndex = nextCircles.length - 1
    await emitCircles(nextCircles, nextIndex)
    onSelectCircle?.(nextIndex)
  }

  const setDrawShapeMode = (nextShape) => {
    onChange({
      ...feedbackState,
      drawShape: nextShape,
    })
  }

  return (
    <div className="feedback-editor">
      <div className="panel-inline">
        <div>
          <strong>{imageName || '生成结果标注'}</strong>
          <span>拖拽画圈或画框标出问题区域，点击编号聚焦对应区域，并与原图局部对照。</span>
        </div>
        <div className="toolbar-actions">
          <div className="shape-toggle" role="tablist" aria-label="圈选形状">
            <button
              className={drawShape === 'circle' ? 'shape-chip active' : 'shape-chip'}
              onClick={() => setDrawShapeMode('circle')}
              type="button"
            >
              圆形
            </button>
            <button
              className={drawShape === 'rect' ? 'shape-chip active' : 'shape-chip'}
              onClick={() => setDrawShapeMode('rect')}
              type="button"
            >
              矩形
            </button>
          </div>
          <button className="toolbar-link" disabled={!circles.length} onClick={handleUndo} type="button">
            撤销上一个
          </button>
          <button className="toolbar-link" disabled={!circles.length} onClick={handleClear} type="button">
            清空标注
          </button>
        </div>
      </div>

      <div
        className="feedback-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        ref={stageRef}
        style={{ aspectRatio }}
      >
        <img alt={imageName || 'feedback target'} className="feedback-image" src={imageUrl} />
        <svg
          className="feedback-svg"
          preserveAspectRatio="xMidYMid meet"
          viewBox={`0 0 ${dimensions.width || 1} ${dimensions.height || 1}`}
        >
          {circles.map((circle, index) => (
            <g
              className={selectedIndex === index ? 'feedback-marker active' : 'feedback-marker'}
              key={
                circle.shape === 'rect'
                  ? `${circle.x}-${circle.y}-${circle.w}-${circle.h}-${index}`
                  : `${circle.cx}-${circle.cy}-${circle.r}-${index}`
              }
              onClick={(event) => {
                event.stopPropagation()
                onSelectCircle?.(index)
              }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              {circle.shape === 'rect' ? (
                <rect
                  fill="rgba(255,122,54,0.14)"
                  height={circle.h * (dimensions.height || 1)}
                  stroke="rgba(255,122,54,0.95)"
                  strokeWidth={Math.max((dimensions.width || 1) / 200, 4)}
                  width={circle.w * (dimensions.width || 1)}
                  x={circle.x * (dimensions.width || 1)}
                  y={circle.y * (dimensions.height || 1)}
                />
              ) : (
                <circle
                  cx={circle.cx * (dimensions.width || 1)}
                  cy={circle.cy * (dimensions.height || 1)}
                  fill="rgba(255,122,54,0.14)"
                  r={circle.r * (dimensions.width || 1)}
                  stroke="rgba(255,122,54,0.95)"
                  strokeWidth={Math.max((dimensions.width || 1) / 200, 4)}
                />
              )}
              <text
                fill="#ffffff"
                fontSize={Math.max((dimensions.width || 1) / 38, 22)}
                fontWeight="700"
                textAnchor="middle"
                x={getRegionCenter(circle).x * (dimensions.width || 1)}
                y={getRegionCenter(circle).y * (dimensions.height || 1) + 6}
              >
                {index + 1}
              </text>
            </g>
          ))}

          {draftCircle ? (
            draftCircle.shape === 'rect' ? (
              <rect
                fill="rgba(255,122,54,0.12)"
                height={draftCircle.h}
                stroke="rgba(255,122,54,0.95)"
                strokeDasharray="10 10"
                strokeWidth={Math.max((dimensions.width || 1) / 220, 4)}
                width={draftCircle.w}
                x={draftCircle.x}
                y={draftCircle.y}
              />
            ) : (
              <circle
                cx={draftCircle.cx}
                cy={draftCircle.cy}
                fill="rgba(255,122,54,0.12)"
                r={draftCircle.r}
                stroke="rgba(255,122,54,0.95)"
                strokeDasharray="10 10"
                strokeWidth={Math.max((dimensions.width || 1) / 220, 4)}
              />
            )
          ) : null}
        </svg>
      </div>
    </div>
  )
}

function OriginalReferenceEditor({
  disabled,
  imageUrl,
  imageName,
  onChange,
  resultCircle,
  selectedCircle,
}) {
  const stageRef = useRef(null)
  const drawingRef = useRef(false)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [draftCircle, setDraftCircle] = useState(null)
  const activeShape =
    (selectedCircle?.shape || resultCircle?.shape) === 'rect' ? 'rect' : 'circle'

  const aspectRatio =
    dimensions.width && dimensions.height
      ? `${dimensions.width} / ${dimensions.height}`
      : '1 / 1'

  useEffect(() => {
    if (!imageUrl) {
      return
    }
    let cancelled = false
    const image = new Image()
    image.onload = () => {
      if (!cancelled) {
        setDimensions({
          width: image.naturalWidth,
          height: image.naturalHeight,
        })
      }
    }
    image.src = imageUrl
    return () => {
      cancelled = true
    }
  }, [imageUrl])

  const getNaturalPoint = (event) => {
    if (!stageRef.current || !dimensions.width || !dimensions.height) {
      return null
    }
    const rect = stageRef.current.getBoundingClientRect()
    const imageRect = getContainedImageMetrics(rect, dimensions.width, dimensions.height)
    if (!imageRect) {
      return null
    }
    const localX = event.clientX - imageRect.left
    const localY = event.clientY - imageRect.top
    if (localX < 0 || localY < 0 || localX > imageRect.width || localY > imageRect.height) {
      return null
    }
    return {
      x: (localX / imageRect.width) * dimensions.width,
      y: (localY / imageRect.height) * dimensions.height,
    }
  }

  const handlePointerDown = (event) => {
    if (disabled || !dimensions.width || !dimensions.height) {
      return
    }
    drawingRef.current = true
    const point = getNaturalPoint(event)
    if (!point) {
      drawingRef.current = false
      return
    }
    if (activeShape === 'rect') {
      setDraftCircle({
        shape: 'rect',
        startX: point.x,
        startY: point.y,
        x: point.x,
        y: point.y,
        w: 1,
        h: 1,
      })
    } else {
      setDraftCircle({
        shape: 'circle',
        cx: point.x,
        cy: point.y,
        r: 1,
      })
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event) => {
    if (!drawingRef.current || !draftCircle) {
      return
    }
    const point = getNaturalPoint(event)
    if (!point) {
      return
    }
    if (draftCircle.shape === 'rect') {
      const nextX = Math.min(draftCircle.startX, point.x)
      const nextY = Math.min(draftCircle.startY, point.y)
      setDraftCircle((current) =>
        current
          ? {
              ...current,
              x: nextX,
              y: nextY,
              w: Math.abs(point.x - draftCircle.startX),
              h: Math.abs(point.y - draftCircle.startY),
            }
          : null,
      )
      return
    }
    const radius = Math.hypot(point.x - draftCircle.cx, point.y - draftCircle.cy)
    setDraftCircle((current) => (current ? { ...current, r: radius } : null))
  }

  const handlePointerUp = () => {
    if (!drawingRef.current || !draftCircle || !dimensions.width || !dimensions.height) {
      drawingRef.current = false
      setDraftCircle(null)
      return
    }
    drawingRef.current = false
    const nextRegion =
      draftCircle.shape === 'rect'
        ? draftCircle.w > 12 && draftCircle.h > 12
          ? {
              shape: 'rect',
              x: draftCircle.x / dimensions.width,
              y: draftCircle.y / dimensions.height,
              w: draftCircle.w / dimensions.width,
              h: draftCircle.h / dimensions.height,
            }
          : null
        : draftCircle.r > 12
          ? {
              shape: 'circle',
              cx: draftCircle.cx / dimensions.width,
              cy: draftCircle.cy / dimensions.height,
              r: draftCircle.r / dimensions.width,
            }
          : null
    if (nextRegion) {
      onChange?.(nextRegion)
    }
    setDraftCircle(null)
  }

  return (
    <div className="reference-editor">
      <div className="panel-inline">
        <div>
          <strong>{imageName || '原图参考区域'}</strong>
        </div>
        <div className="toolbar-actions">
          <button
            className="toolbar-link"
            disabled={disabled || !selectedCircle}
            onClick={() => onChange?.(null)}
            type="button"
          >
            清空参考区域
          </button>
        </div>
      </div>

      <div
        className={disabled ? 'feedback-stage reference-stage disabled' : 'feedback-stage reference-stage'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        ref={stageRef}
        style={{ aspectRatio }}
      >
        <img alt={imageName || 'reference target'} className="feedback-image" src={imageUrl} />
        <svg
          className="feedback-svg"
          preserveAspectRatio="xMidYMid meet"
          viewBox={`0 0 ${dimensions.width || 1} ${dimensions.height || 1}`}
        >
          {selectedCircle ? (
            <g className="feedback-marker active">
              {selectedCircle.shape === 'rect' ? (
                <rect
                  fill="rgba(255,122,54,0.14)"
                  height={selectedCircle.h * (dimensions.height || 1)}
                  stroke="rgba(255,122,54,0.95)"
                  strokeWidth={Math.max((dimensions.width || 1) / 220, 4)}
                  width={selectedCircle.w * (dimensions.width || 1)}
                  x={selectedCircle.x * (dimensions.width || 1)}
                  y={selectedCircle.y * (dimensions.height || 1)}
                />
              ) : (
                <circle
                  cx={selectedCircle.cx * (dimensions.width || 1)}
                  cy={selectedCircle.cy * (dimensions.height || 1)}
                  fill="rgba(255,122,54,0.14)"
                  r={selectedCircle.r * (dimensions.width || 1)}
                  stroke="rgba(255,122,54,0.95)"
                  strokeWidth={Math.max((dimensions.width || 1) / 220, 4)}
                />
              )}
            </g>
          ) : null}

          {draftCircle ? (
            draftCircle.shape === 'rect' ? (
              <rect
                fill="rgba(255,122,54,0.12)"
                height={draftCircle.h}
                stroke="rgba(255,122,54,0.95)"
                strokeDasharray="10 10"
                strokeWidth={Math.max((dimensions.width || 1) / 240, 4)}
                width={draftCircle.w}
                x={draftCircle.x}
                y={draftCircle.y}
              />
            ) : (
              <circle
                cx={draftCircle.cx}
                cy={draftCircle.cy}
                fill="rgba(255,122,54,0.12)"
                r={draftCircle.r}
                stroke="rgba(255,122,54,0.95)"
                strokeDasharray="10 10"
                strokeWidth={Math.max((dimensions.width || 1) / 240, 4)}
              />
            )
          ) : null}
        </svg>
      </div>

      <p className="reference-stage-note">
        {disabled
          ? '先在左侧结果图圈问题，再到这里关联原图参考区域。'
          : activeShape === 'rect'
            ? '当前区域为矩形，请在原图中拖拽画框对应位置。'
            : '当前区域为圆形，请在原图中拖拽画圈对应位置。'}
      </p>
    </div>
  )
}

function RegionPreview({
  emptyText,
  imageUrl,
  region,
  alt,
  compact = false,
  previewMode = 'standard',
}) {
  const [previewUrl, setPreviewUrl] = useState('')

  useEffect(() => {
    let cancelled = false
    if (!imageUrl || !region) {
      setPreviewUrl('')
      return () => {
        cancelled = true
      }
    }

    const renderPreview = async () => {
      const nextPreviewUrl = await buildRegionPreviewDataUrl(
        imageUrl,
        region,
        previewMode,
      )
      if (!cancelled) {
        setPreviewUrl(nextPreviewUrl)
      }
    }

    renderPreview()
    return () => {
      cancelled = true
    }
  }, [imageUrl, previewMode, region])

  return (
    <div className={compact ? 'region-thumb compact' : 'region-thumb'}>
      {previewUrl ? (
        <img alt={alt} src={previewUrl} />
      ) : (
        <div className="region-thumb-empty">{emptyText}</div>
      )}
    </div>
  )
}

function connectionFromService(meta) {
  return Object.fromEntries(['activeProfileId', 'activeProfileName', 'model', 'capabilityModel', 'baseUrl', 'apiVersion']
    .filter((key) => typeof meta?.[key] === 'string').map((key) => [key, meta[key]]))
}

function App({ headerTarget, initialWorkspace = {}, templates = [], onTemplateCommand, projectName = '未命名项目', onWorkspaceChange, onCheckpoint, onBusyChange }) {
  const uploaderInputId = 'workspace-image-input'
  const configImportInputId = 'config-template-import-input'
  const isWebBrowserMode = typeof window !== 'undefined' && !window.desktopBridge
  const [serverServiceMeta, setServiceMeta] = useState(null)
  const [sessionByokMeta, setSessionByokMeta] = useState(() => getSessionByokSummary())
  const [sessionByokMode, setSessionByokMode] = useState(false)
  const serviceMeta = useMemo(
    () => (sessionByokMeta && serverServiceMeta ? { ...serverServiceMeta, ...sessionByokMeta } : serverServiceMeta || sessionByokMeta),
    [serverServiceMeta, sessionByokMeta],
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [configDraft, setConfigDraft] = useState(createConfigDraft(null))
  const [settingsProfileId, setSettingsProfileId] = useState('')
  const [configBusy, setConfigBusy] = useState(false)
  const [configNotice, setConfigNotice] = useState('')
  const [didAutoOpenSettings, setDidAutoOpenSettings] = useState(false)
  const [workflow, setWorkflow] = useState(() => initialWorkspace.workflow ?? 'redesign')
  const [industryScene, setIndustryScene] = useState(() => initialWorkspace.industryScene ?? 'general')
  const [selectedPromptReference, setSelectedPromptReference] = useState(() => initialWorkspace.selectedPromptReference ?? '')
  const [processingScope, setProcessingScope] = useState(() => initialWorkspace.processingScope ?? 'whole')
  const [subjectRegionMap, setSubjectRegionMap] = useState(() => initialWorkspace.subjectRegionMap ?? {})
  const [subjectDetectionBusy, setSubjectDetectionBusy] = useState(false)
  const [subjectRuns, setSubjectRuns] = useState(() => initialWorkspace.subjectRuns ?? {})
  const [prompt, setPrompt] = useState(
    initialWorkspace.prompt ?? getWorkflowDefaultPrompt('redesign', null, 'general'),
  )
  const [promptMode, setPromptMode] = useState(() => initialWorkspace.promptMode ?? 'standard')
  const [size, setSize] = useState(() => initialWorkspace.size ?? baseSizeOptions[0])
  const [customSizeDraft, setCustomSizeDraft] = useState(() => initialWorkspace.customSizeDraft ?? createCustomSizeDraft())
  const [quality, setQuality] = useState(() => initialWorkspace.quality ?? 'high')
  const [resultCount, setResultCount] = useState(() => initialWorkspace.resultCount ?? 1)
  const [background, setBackground] = useState(() => initialWorkspace.background ?? 'opaque')
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState(() => initialWorkspace.activeWorkspaceTab ?? 'compare')
  const [batchFiles, setBatchFiles] = useState(() => initialWorkspace.batchFiles ?? [])
  const [selectedMap, setSelectedMap] = useState(() => initialWorkspace.selectedMap ?? {})
  const [referenceMap, setReferenceMap] = useState(() => initialWorkspace.referenceMap ?? {})
  const [maskMap, setMaskMap] = useState(() => initialWorkspace.maskMap ?? {})
  const [feedbackMap, setFeedbackMap] = useState(() => initialWorkspace.feedbackMap ?? {})
  const [activeImageId, setActiveImageId] = useState(() => initialWorkspace.activeImageId ?? null)
  const [activeResultId, setActiveResultId] = useState(() => initialWorkspace.activeResultId ?? null)
  const [activeOriginalInputId, setActiveOriginalInputId] = useState(() => initialWorkspace.activeOriginalInputId ?? null)
  const [history, setHistoryState] = useState(() => hydrateHistoryEntries(initialWorkspace.history || []))
  const historyRef = useRef(history)
  const setHistory = (update) => {
    const next = typeof update === 'function' ? update(historyRef.current) : update
    historyRef.current = next
    setHistoryState(next)
  }
  const [trash,setTrash] = useState(() => initialWorkspace.trash || [])
  const [delivery,setDelivery] = useState(() => ({...defaultDelivery,...initialWorkspace.delivery}))
  const [exportPreferences,setExportPreferences] = useState(()=>exportSettings(initialWorkspace.exportPreferences,Boolean(window.desktopBridge?.exports)))
  const [exportBusy,setExportBusy] = useState(false)
  const [workflowDialog,setWorkflowDialog] = useState(null)
  const [focusedSubject,setFocusedSubject] = useState(null)
  const [queueState,setQueueState] = useState({paused:false,stopped:false})
  const queueControl = useRef(null)
  const runLock = useRef(false)
  const [completionNotice,setCompletionNotice] = useState('')
  const [maskEnabled, setMaskEnabled] = useState(() => initialWorkspace.maskEnabled ?? false)
  const [brushSize, setBrushSize] = useState(() => initialWorkspace.brushSize ?? 42)
  const [lightboxState, setLightboxState] = useState(null)
  const [isDraggingFiles, setIsDraggingFiles] = useState(false)
  const [globalStatus, setGlobalStatus] = useState('等待开始')
  const [isRunning, setIsRunning] = useState(false)
  const [requestError, setRequestError] = useState('')
  const [statusDetailOpen, setStatusDetailOpen] = useState(false)
  const [downloadBusy, setDownloadBusy] = useState(false)
  const [zipBusy, setZipBusy] = useState(false)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [isResultPromptExpanded, setIsResultPromptExpanded] = useState(false)
  const [historyPage, setHistoryPage] = useState(() => initialWorkspace.historyPage ?? 1)
  const [historyPageSize, setHistoryPageSize] = useState(() => initialWorkspace.historyPageSize ?? 12)
  const configImportRef = useRef(null)
  const uploaderInputRef = useRef(null)
  const initialImageId = initialWorkspace.activeImageId || initialWorkspace.batchFiles?.[0]?.id
  const autoSizedImageRef = useRef(initialImageId || '')
  const [savedConnection, setSavedConnection] = useState(initialWorkspace.connection || {})
  const [taskStatus, setTaskStatus] = useState(initialWorkspace.taskStatus || 'idle')
  const [assetBusy, setAssetBusy] = useState(false)
  const snapshotRef = useRef(null)
  const subjectRunsRef = useRef(subjectRuns)
  subjectRunsRef.current = subjectRuns
  const connectionChanged = Boolean(savedConnection.model && serviceMeta && !connectionMatches(savedConnection, serviceMeta))
  const effectiveConnection = serviceMeta || savedConnection
  const connection = useMemo(() => Object.fromEntries(
    ['activeProfileId', 'activeProfileName', 'model', 'capabilityModel', 'baseUrl', 'apiVersion']
      .filter((key) => typeof effectiveConnection?.[key] === 'string').map((key) => [key, effectiveConnection[key]])
  ), [effectiveConnection])


  const capabilityModel = effectiveConnection?.capabilityModel || effectiveConnection?.model
  const workflowMeta = getWorkflowMeta(workflow)
  const mode = workflowMeta.mode
  const sizeOptions = useMemo(() => getSizeOptionsForModel(capabilityModel), [capabilityModel])
  const selectedSettingsProfile = useMemo(
    () => getConfigProfile(serviceMeta, settingsProfileId),
    [serviceMeta, settingsProfileId],
  )
  const supportsMultiResult = workflow === 'generate' || workflow === 'redesign'
  const isCustomSizeSelected = size === customSizeOptionValue

  const canvasUndo = useCanvasUndo({subjectRegionMap,maskMap,feedbackMap}, next => {
    setSubjectRegionMap(next.subjectRegionMap);setMaskMap(next.maskMap);setFeedbackMap(next.feedbackMap)
  },isRunning)
  useEffect(()=>{
    const shortcut=event=>{
      if(workflowDialog || document.querySelector('.workflow-modal') || isRunning || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase()!=='z' || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName) || event.target?.isContentEditable)return
      event.preventDefault();event.shiftKey?canvasUndo.redo():canvasUndo.undo()
    }
    window.addEventListener('keydown',shortcut)
    return()=>window.removeEventListener('keydown',shortcut)
  },[canvasUndo,isRunning,workflowDialog])
  const workspaceSnapshot = useMemo(() => ({
    schemaVersion: 1, trash, delivery, exportPreferences,
    workflow, industryScene, selectedPromptReference, processingScope, subjectRegionMap, subjectRuns, promptMode, size, customSizeDraft, quality, resultCount, background, activeWorkspaceTab, batchFiles, selectedMap, referenceMap, maskMap, feedbackMap, activeImageId, activeResultId, activeOriginalInputId, maskEnabled, brushSize, historyPage, historyPageSize, prompt, history, connection, taskStatus
  }), [trash, delivery, exportPreferences, workflow, industryScene, selectedPromptReference, processingScope, subjectRegionMap, subjectRuns, promptMode, size, customSizeDraft, quality, resultCount, background, activeWorkspaceTab, batchFiles, selectedMap, referenceMap, maskMap, feedbackMap, activeImageId, activeResultId, activeOriginalInputId, maskEnabled, brushSize, historyPage, historyPageSize, prompt, history, connection, taskStatus])
  snapshotRef.current = workspaceSnapshot
  useEffect(() => { onWorkspaceChange?.(workspaceSnapshot) }, [workspaceSnapshot, onWorkspaceChange])
  useEffect(() => { onBusyChange?.(isRunning || subjectDetectionBusy || assetBusy || exportBusy) }, [isRunning, subjectDetectionBusy, assetBusy, exportBusy, onBusyChange])
  const checkpoint = async (patch = {}) => {
    await onCheckpoint?.({ ...snapshotRef.current, history: sanitizeHistoryEntries(historyRef.current), subjectRuns: subjectRunsRef.current, ...patch })
  }

  const loadServiceMeta = async () => {
    const response = await apiFetch('/api/config')
    if (!response.ok) {
      throw new Error(`配置读取失败: ${response.status}`)
    }
    const data = await response.json()
    setServiceMeta(data)
    setSettingsProfileId(data.activeProfileId || '')
    setConfigDraft(createConfigDraft(data, data.activeProfileId))
    return data
  }

  useEffect(() => {
    let ignore = false
    const loadMeta = async () => {
      try {
        const data = await loadServiceMeta()
        if (ignore) {
          return
        }
        setServiceMeta(data)
      } catch (error) {
        if (!ignore) {
          setRequestError(error.message)
        }
      }
    }
    loadMeta()
    const onUnlocked = () => {
      setRequestError('')
      loadMeta()
    }
    window.addEventListener('studio:access-unlocked', onUnlocked)
    return () => {
      ignore = true
      window.removeEventListener('studio:access-unlocked', onUnlocked)
    }
  }, [])

  useEffect(() => {
    if (!serviceMeta?.requiresSetup || didAutoOpenSettings) {
      return
    }
    setConfigNotice('首次使用请先填写你的 Azure OpenAI endpoint、API Key 和模型名称。')
    setSettingsProfileId(serviceMeta.activeProfileId || '')
    setConfigDraft(createConfigDraft(serviceMeta, serviceMeta.activeProfileId))
    setSettingsOpen(true)
    setDidAutoOpenSettings(true)
  }, [didAutoOpenSettings, serviceMeta])

  // Connection changes only change the request destination/capability validation.
  // Preserve the user's prompt, quality, background and dimensions until explicitly edited.
  useEffect(() => {
    if (!supportsMultiResult && resultCount !== 1) {
      setResultCount(1)
    }
  }, [resultCount, supportsMultiResult])

  const referenceItems = useMemo(
    () => batchFiles.filter((item) => referenceMap[item.id] && item.id !== activeImageId),
    [activeImageId, batchFiles, referenceMap],
  )
  const usesReferenceInputs = workflow === 'redesign' && referenceItems.length > 0

  useEffect(() => {
    if (usesReferenceInputs && resultCount !== 1) {
      setResultCount(1)
    }
  }, [resultCount, usesReferenceInputs])

  useEffect(() => {
    if (promptMode === 'refine' && workflow !== 'retouch') {
      setPromptMode('standard')
    }
  }, [promptMode, workflow])

  const selectedItems = useMemo(
    () => batchFiles.filter((item) => selectedMap[item.id]),
    [batchFiles, selectedMap],
  )
  const activeItem =
    batchFiles.find((item) => item.id === activeImageId) ?? batchFiles[0] ?? null
  const activeSubjectState = activeItem
    ? subjectRegionMap[activeItem.id] || { regions: [], hasAlpha: false }
    : { regions: [], hasAlpha: false }
  const subjectRunKey = activeItem ? `${activeItem.id}:${workflow}` : ''
  const activeSubjectRun = subjectRuns[subjectRunKey]
  const subjectOutcomes = activeSubjectRun?.outcomes || {}
  const subjectProgress = processingScope === 'subjects' ? activeSubjectRun?.progress || null : null
  const selectedSubjectRegions = activeSubjectState.regions.filter(
    (region) => region.selected !== false,
  )
  const supportsMultiSubjectScope = workflow === 'cutout' || workflow === 'redesign'
  const isMultiSubjectScope = supportsMultiSubjectScope && processingScope === 'subjects'
  const batchFileMap = useMemo(
    () => Object.fromEntries(batchFiles.map((item) => [item.id, item])),
    [batchFiles],
  )
  const runnableItems = useMemo(() => {
    if (mode === 'generate') {
      return []
    }
    if (usesReferenceInputs) {
      return activeItem ? [activeItem] : []
    }
    return selectedItems
  }, [activeItem, mode, selectedItems, usesReferenceInputs])

  useEffect(() => {
    if (!supportsMultiSubjectScope && processingScope !== 'whole') {
      setProcessingScope('whole')
    }
  }, [processingScope, supportsMultiSubjectScope])

  useEffect(() => {
    if (isMultiSubjectScope && resultCount !== 1) {
      setResultCount(1)
    }
  }, [isMultiSubjectScope, resultCount])

  useEffect(() => {
    if (
      isMultiSubjectScope &&
      activeItem?.preview &&
      !subjectRegionMap[activeItem.id]?.regions?.length &&
      !subjectDetectionBusy
    ) {
      detectActiveSubjects()
    }
  }, [activeItem?.id, isMultiSubjectScope])

  const activeHistory = useMemo(() => {
    const directHit = history.find((item) => item.id === activeResultId)
    if (directHit) {
      return directHit
    }
    if (mode === 'generate') {
      return history.find((item) => item.type === 'generate') ?? history[0] ?? null
    }
    return history.find((item) => item.sourceId === activeItem?.id) ?? history[0] ?? null
  }, [activeItem?.id, activeResultId, history, mode])

  const activeBatchResults = useMemo(() => {
    if (!activeHistory) {
      return []
    }
    if (!activeHistory.batchId) {
      return [activeHistory]
    }
    const entries=history.filter(item=>item.batchId===activeHistory.batchId)
    const visible=latestSubjectResults(entries)
    if(!visible.some(item=>item.id===activeHistory.id))visible.push(activeHistory)
    return visible.sort((left, right) => (left.batchIndex || 0) - (right.batchIndex || 0))
  }, [activeHistory, history])
  const activeTaskGroupResults = useMemo(() => {
    if(!activeHistory?.taskGroupId)return []
    const visible=latestSubjectResults(history.filter(item=>item.taskGroupId===activeHistory.taskGroupId))
    if(!visible.some(item=>item.id===activeHistory.id))visible.push(activeHistory)
    return visible.sort((a,b)=>(a.batchIndex || 0)-(b.batchIndex || 0))
  },[activeHistory,history])
  const isLinkedCutoutBatchCompare =
    activeHistory?.workflow === 'cutout' && activeTaskGroupResults.length > 1
  const activeDisplayResults = isLinkedCutoutBatchCompare
    ? activeTaskGroupResults
    : activeBatchResults
  const compareOriginalItems = useMemo(() => {
    if (isLinkedCutoutBatchCompare) {
      return activeTaskGroupResults.map((entry, index) => ({
        id: entry.id,
        index: index + 1,
        count: activeTaskGroupResults.length,
        src: entry.beforeUrl || entry.rootOriginalUrl || '',
        label: entry.rootOriginalName || entry.filename || `原始图片 ${index + 1}`,
        role: 'main',
      }))
    }
    const inputs = Array.isArray(activeHistory?.inputImages) && activeHistory.inputImages.length
      ? activeHistory.inputImages
      : activeItem
        ? [
            {
              id: activeItem.id,
              url: activeItem.preview,
              name: activeItem.name,
              role: 'main',
            },
          ]
        : []
    return inputs.map((item, index) => ({
      id: item.id || `original-${index + 1}`,
      index: index + 1,
      count: inputs.length,
      src: item.url || item.preview || '',
      label: item.name || `原始图片 ${index + 1}`,
      role: item.role || (index === 0 ? 'main' : 'reference'),
    }))
  }, [activeHistory?.inputImages, activeItem, activeTaskGroupResults, isLinkedCutoutBatchCompare])
  const activeOriginalCompareIndex = isLinkedCutoutBatchCompare
    ? Math.max(
        0,
        activeDisplayResults.findIndex((item) => item.id === activeHistory?.id),
      )
    : Math.max(
        0,
        compareOriginalItems.findIndex((item) => item.id === activeOriginalInputId),
      )
  const activeOriginalCompareItem =
    compareOriginalItems[activeOriginalCompareIndex] || compareOriginalItems[0] || null
  const activeBatchIndex = Math.max(
    0,
    activeDisplayResults.findIndex((item) => item.id === activeHistory?.id),
  )
  const activeBatchResult =
    activeDisplayResults[activeBatchIndex] || activeHistory || null
  const historyGroups = useMemo(() => groupHistoryEntries(history), [history])

  const currentMaskState = activeItem ? maskMap[activeItem.id] : null
  const currentFeedback = activeHistory
    ? normalizeFeedbackState(feedbackMap[activeHistory.id] || createEmptyFeedbackState())
    : null
  const selectedCircleIndex =
    currentFeedback && currentFeedback.regions.length
      ? Math.min(
          currentFeedback.activeIndex >= 0
            ? currentFeedback.activeIndex
            : currentFeedback.regions.length - 1,
          currentFeedback.regions.length - 1,
        )
      : -1
  const selectedRegion =
    selectedCircleIndex >= 0 ? currentFeedback?.regions?.[selectedCircleIndex] || null : null
  const selectedCircle = selectedRegion?.resultCircle || null
  const selectedOriginalCircle = selectedRegion?.originalCircle || null
  const compareOriginal = {
    url:
      activeOriginalCompareItem?.src ||
      activeHistory?.rootOriginalUrl ||
      activeHistory?.beforeUrl ||
      activeItem?.preview ||
      '',
    name:
      activeOriginalCompareItem?.label ||
      activeHistory?.rootOriginalName ||
      activeItem?.rootOriginalName ||
      activeItem?.referenceOriginalName ||
      activeItem?.name ||
      '原始图片',
  }
  const compareBeforeUrl = compareOriginal.url
  const activeCircleCount = currentFeedback?.regions?.length || 0
  const maskStatLabel =
    activeWorkspaceTab === 'refine' && activeHistory?.afterUrl ? '圈选区域' : '局部掩码'

  useEffect(() => {
    if (!activeImageId && batchFiles[0]) {
      setActiveImageId(batchFiles[0].id)
    }
  }, [activeImageId, batchFiles])

  useEffect(() => {
    if (!serviceMeta || mode !== 'edit' || !activeItem?.id || !activeItem?.width || !activeItem?.height) {
      return
    }
    const autoSizeKey = activeItem.id
    if (autoSizedImageRef.current === autoSizeKey) {
      return
    }
    const nextSizeState = getSuggestedSizeStateForImage(activeItem, capabilityModel)
    setSize(nextSizeState.value)
    setCustomSizeDraft(nextSizeState.customDraft)
    autoSizedImageRef.current = autoSizeKey
  }, [activeItem?.height, activeItem?.id, activeItem?.width, mode, capabilityModel, sizeOptions, serviceMeta])

  useEffect(() => {
    setIsResultPromptExpanded(false)
  }, [activeHistory?.id])

  useEffect(() => {
    if (!compareOriginalItems.length) {
      setActiveOriginalInputId(null)
      return
    }
    if (!compareOriginalItems.some((item) => item.id === activeOriginalInputId)) {
      setActiveOriginalInputId(compareOriginalItems[0].id)
    }
  }, [activeOriginalInputId, compareOriginalItems])

  useEffect(() => {
    const nextPageCount = Math.max(1, Math.ceil(historyGroups.length / historyPageSize))
    setHistoryPage((current) => Math.min(current, nextPageCount))
  }, [historyGroups.length, historyPageSize])

  const stats = useMemo(
    () => ({
      selected:
        usesReferenceInputs && activeItem
          ? 1 + referenceItems.length
          : selectedItems.length,
      history: historyGroups.length,
      masked:
        activeWorkspaceTab === 'refine' && activeHistory?.afterUrl
          ? activeCircleCount
          : Object.values(maskMap).filter((item) => item?.touched).length,
    }),
    [
      activeCircleCount,
      activeHistory?.afterUrl,
      activeItem,
      activeWorkspaceTab,
      historyGroups.length,
      maskMap,
      referenceItems.length,
      selectedItems.length,
      usesReferenceInputs,
    ],
  )
  const historyPageCount = Math.max(1, Math.ceil(historyGroups.length / historyPageSize))
  const pagedHistory = useMemo(() => {
    const start = (historyPage - 1) * historyPageSize
    return historyGroups.slice(start, start + historyPageSize)
  }, [historyGroups, historyPage, historyPageSize])

  const onFileChange = async (event) => {
    const files = Array.from(event.target.files ?? [])
    if (!files.length) {
      return
    }

    setAssetBusy(true)
    onBusyChange?.(true)
    try {
    const prepared = await Promise.all(
      files.map(async (file) => {
        const preview = await fileToDataUrl(file)
        const dimensions = await getImageDimensions(preview)
        return {
          id: crypto.randomUUID(),
          name: file.name,
          size: file.size,
          type: file.type || 'image/png',
          preview,
          width: dimensions.width,
          height: dimensions.height,
          status: '待处理',
          assetRole: 'original',
          lineageDepth: 0,
          updatedAt: new Date(),
        }
      }),
    )

    prepared.forEach((item) => {
      item.rootOriginalUrl = item.preview
      item.rootOriginalName = item.name
      item.rootOriginalType = item.type
    })

    setBatchFiles((current) => [...current, ...prepared])
    setSelectedMap((current) => ({ ...createSelectionMap(prepared), ...current }))
    setActiveImageId((current) => current ?? prepared[0].id)
    setRequestError('')
    event.target.value = ''
    } catch (error) { setRequestError(error.message || '素材读取失败') } finally { setAssetBusy(false) }
  }

  const handleUploaderDrop = async (event) => {
    event.preventDefault()
    setIsDraggingFiles(false)
    const files = Array.from(event.dataTransfer?.files || [])
    if (!files.length) {
      return
    }

    setAssetBusy(true)
    onBusyChange?.(true)
    try {
    const prepared = await Promise.all(
      files
        .filter((file) => file.type.startsWith('image/'))
        .map(async (file) => {
          const preview = await fileToDataUrl(file)
          const dimensions = await getImageDimensions(preview)
          return {
            id: crypto.randomUUID(),
            name: file.name,
            size: file.size,
            type: file.type || 'image/png',
            preview,
            width: dimensions.width,
            height: dimensions.height,
            status: '待处理',
            assetRole: 'original',
            lineageDepth: 0,
            updatedAt: new Date(),
          }
        }),
    )

    prepared.forEach((item) => {
      item.rootOriginalUrl = item.preview
      item.rootOriginalName = item.name
      item.rootOriginalType = item.type
    })

    if (!prepared.length) {
      setRequestError('请拖入图片文件')
      return
    }

    setBatchFiles((current) => [...current, ...prepared])
    setSelectedMap((current) => ({ ...createSelectionMap(prepared), ...current }))
    setActiveImageId((current) => current ?? prepared[0].id)
    setRequestError('')
    } catch (error) { setRequestError(error.message || '素材读取失败') } finally { setAssetBusy(false) }
  }

  const applyWorkflowSelection = (nextWorkflow) => {
    if(isRunning)return
    setIndustryScene('general')
    setWorkflow(nextWorkflow)
    setMaskEnabled(nextWorkflow==='retouch')
    setPrompt(getWorkflowDefaultPrompt(nextWorkflow, capabilityModel, 'general'))
    setSelectedPromptReference('')
    setBackground(getWorkflowDefaultBackground(nextWorkflow, capabilityModel))
    setQuality(getDefaultQualityForModel(capabilityModel))
    setPromptMode('standard')
    setRequestError('')
  }

  const detectActiveSubjects = async () => {
    if (isRunning || subjectDetectionBusy) return
    if (!activeItem?.preview) {
      setRequestError('请先上传并选择一张主图')
      return
    }
    setSubjectDetectionBusy(true)
    setRequestError('')
    try {
      const detected = await detectSubjectRegions(activeItem.preview)
      if (!detected.regions.length) {
        throw new Error('没有自动识别到独立主体，请使用“手动添加”框选主体。')
      }
      setSubjectRegionMap((current) => ({
        ...current,
        [activeItem.id]: detected,
      }))
      // Re-detection creates new region IDs; old outcomes no longer describe these boxes.
      setSubjectRuns((current) => Object.fromEntries(
        Object.entries(current).filter(([key]) => !key.startsWith(`${activeItem.id}:`)),
      ))
      setGlobalStatus(`已识别 ${detected.regions.length} 个主体`)
    } catch (error) {
      setRequestError(error.message || '主体识别失败')
    } finally {
      setSubjectDetectionBusy(false)
    }
  }

  const updateActiveSubjectRegions = (regions) => {
    canvasUndo.record()
    if (!activeItem) return
    setSubjectRegionMap((current) => ({
      ...current,
      [activeItem.id]: {
        ...(current[activeItem.id] || { hasAlpha: false }),
        regions,
      },
    }))
  }

  const applyProcessingScope = async (nextScope) => {
    if(isRunning)return
    setProcessingScope(nextScope)
    setRequestError('')
    if (nextScope === 'subjects' && activeItem && !subjectRegionMap[activeItem.id]?.regions?.length) {
      window.setTimeout(() => detectActiveSubjects(), 0)
    }
  }

  const setActiveAsset = (id) => {
    if(isRunning)return
    setActiveImageId(id)
    setReferenceMap((current) => {
      if (!current[id]) {
        return current
      }
      const next = { ...current }
      delete next[id]
      return next
    })
  }

  const toggleSelection = (id) => {
    if(isRunning)return
    setSelectedMap((current) => ({
      ...current,
      [id]: !current[id],
    }))
  }

  const toggleReference = (id) => {
    if(isRunning)return
    if (id === activeImageId) {
      return
    }
    setReferenceMap((current) => {
      const next = { ...current }
      if (next[id]) {
        delete next[id]
      } else {
        next[id] = true
      }
      return next
    })
  }

  const selectAll = (value) => {
    if(isRunning)return
    setSelectedMap(createSelectionMap(batchFiles, value))
  }

  const removeItem = (id) => {
    if(isRunning)return
    setBatchFiles((current) => current.filter((item) => item.id !== id))
    setSelectedMap((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    setReferenceMap((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    setMaskMap((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    if (activeImageId === id) {
      setActiveImageId(null)
    }
  }

  const updateItemStatus = (id, status) => {
    setBatchFiles((current) =>
      current.map((item) =>
        item.id === id ? { ...item, status, updatedAt: new Date() } : item,
      ),
    )
  }

  const addHistoryEntries = (entries) => {
    setHistory((current) => limitHistoryEntries([...entries, ...current]))
    setActiveResultId(entries[0]?.id ?? null)
  }

  const normalizedBackground = normalizeBackgroundForRequest(background)
  const resolvedSizeValue = useMemo(() => {
    if (!isCustomSizeSelected) {
      return size
    }
    return `${customSizeDraft.width}x${customSizeDraft.height}`
  }, [customSizeDraft, isCustomSizeSelected, size])
  const compatibilityErrors = outputCompatibilityErrors(capabilityModel,{size:resolvedSizeValue,quality,background,customSize:isCustomSizeSelected})
  const outputValidationError = compatibilityErrors.join('；')
  const shouldUsePerItemPreservedCutoutSize =
    workflow === 'cutout' && isCustomSizeSelected && runnableItems.length > 1

  const handleConfigFieldChange = (field, value) => {
    setConfigDraft((current) => ({
      ...current,
      [field]: value,
      ...(field === 'model' ? { capabilityModel: canonicalModel(value) } : {}),
    }))
    setConfigNotice('')
    setRequestError('')
  }

  const openSettings = () => {
    const useByok = Boolean(sessionByokMeta) || serverServiceMeta?.canEdit === false
    setSessionByokMode(useByok)
    const sourceMeta = useByok && sessionByokMeta ? sessionByokMeta : serverServiceMeta || serviceMeta
    setSettingsProfileId(sourceMeta?.activeProfileId || '')
    setConfigDraft(
      useByok && sessionByokMeta
        ? {
            profileId: 'session-byok',
            profileName: sessionByokMeta.activeProfileName || '当前会话密钥',
            baseUrl: sessionByokMeta.baseUrl || '',
            apiKey: '',
            model: sessionByokMeta.model || 'gpt-image-2.5-flare',
            capabilityModel: sessionByokMeta.capabilityModel || canonicalModel(sessionByokMeta.model),
            apiVersion: sessionByokMeta.apiVersion === 'v1' ? '' : sessionByokMeta.apiVersion || '',
          }
        : createConfigDraft(serverServiceMeta || serviceMeta, serverServiceMeta?.activeProfileId),
    )
    setConfigNotice('')
    setSettingsOpen(true)
  }

  const handleClearSessionByok = () => {
    clearSessionByokConnection()
    setSessionByokMeta(null)
    if (serverServiceMeta?.canEdit !== false) {
      setSessionByokMode(false)
    }
    if (serverServiceMeta) {
      setSettingsProfileId(serverServiceMeta.activeProfileId || '')
      setConfigDraft(createConfigDraft(serverServiceMeta, serverServiceMeta.activeProfileId))
    }
    setConfigNotice('已清除当前浏览器会话临时密钥，已恢复服务端默认连接。')
    setGlobalStatus('已恢复默认连接')
  }

  const handleProfilePick = (profileId) => {
    if (serverServiceMeta?.canEdit !== false) {
      setSessionByokMode(false)
    }
    setSettingsProfileId(profileId)
    setConfigDraft(createConfigDraft(serverServiceMeta || serviceMeta, profileId))
    setConfigNotice('')
  }

  const handleCreateProfileDraft = () => {
    setSettingsProfileId('')
    setConfigDraft({
      profileId: '',
      profileName: `环境 ${(serviceMeta?.profiles?.length || 0) + 1}`,
      baseUrl: '',
      apiKey: '',
      model: serviceMeta?.model || 'gpt-image-2.5-flare',
      capabilityModel: capabilityModel || 'gpt-image-2.5-flare',
      apiVersion: '',
    })
    setConfigNotice('正在创建新的连接环境。保存后会自动设为当前使用环境。')
  }

  const handleConfigSave = async (options = {}) => {
    setConfigBusy(true)
    setConfigNotice('')
    setRequestError('')
    try {
      if (sessionByokMode || serverServiceMeta?.canEdit === false) {
        const summary = setSessionByokConnection(configDraft)
        setSessionByokMeta(summary)
        setSavedConnection(connectionFromService(summary))
        setConfigNotice('当前浏览器会话密钥已启用（仅内存生效，关闭页面即销毁，不写入服务器磁盘）。')
        setSettingsOpen(false)
        setGlobalStatus('当前会话密钥已启用')
        return
      }
      const response = await apiFetch('/api/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...configDraft,
          saveAsNew: Boolean(options.saveAsNew),
        }),
      })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.error || '连接设置保存失败')
      }
      clearSessionByokConnection()
      setSessionByokMeta(null)
      setServiceMeta(payload)
      setSavedConnection(connectionFromService(payload))
      setSettingsProfileId(payload.activeProfileId || '')
      setConfigDraft(createConfigDraft(payload, payload.activeProfileId))
      setConfigNotice('连接设置已保存，后续请求会使用新的 Azure 配置。')
      setSettingsOpen(false)
      setGlobalStatus('连接设置已更新')
    } catch (error) {
      setConfigNotice(error.message || '连接设置保存失败')
    } finally {
      setConfigBusy(false)
    }
  }

  const handleProfileActivate = async () => {
    if (!settingsProfileId || (settingsProfileId === serverServiceMeta?.activeProfileId && !sessionByokMeta)) {
      return
    }
    setConfigBusy(true)
    setConfigNotice('')
    setRequestError('')
    try {
      const response = await apiFetch('/api/config/select', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          profileId: settingsProfileId,
        }),
      })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.error || '环境切换失败')
      }
      clearSessionByokConnection()
      setSessionByokMeta(null)
      setSessionByokMode(false)
      setServiceMeta(payload)
      setSavedConnection(connectionFromService(payload))
      setSettingsProfileId(payload.activeProfileId || '')
      setConfigDraft(createConfigDraft(payload, payload.activeProfileId))
      setConfigNotice('已切换到所选连接环境。')
      setSettingsOpen(false)
      setGlobalStatus('连接环境已切换')
    } catch (error) {
      setConfigNotice(error.message || '环境切换失败')
    } finally {
      setConfigBusy(false)
    }
  }

  const handleProfileDelete = async () => {
    if (!settingsProfileId || settingsProfileId === 'env-default') {
      return
    }
    setConfigBusy(true)
    setConfigNotice('')
    setRequestError('')
    try {
      const response = await apiFetch('/api/config/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          profileId: settingsProfileId,
        }),
      })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.error || '环境删除失败')
      }
      setServiceMeta(payload)
      setSettingsProfileId(payload.activeProfileId || '')
      setConfigDraft(createConfigDraft(payload, payload.activeProfileId))
      setConfigNotice('所选连接环境已删除。')
      setGlobalStatus('连接环境已删除')
    } catch (error) {
      setConfigNotice(error.message || '环境删除失败')
    } finally {
      setConfigBusy(false)
    }
  }

  const handleExportProfiles = async (scope = 'all') => {
    setConfigBusy(true)
    setConfigNotice('')
    setRequestError('')
    try {
      const response = await apiFetch('/api/config/export')
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.error || '配置模板导出失败')
      }

      const exported =
        scope === 'current'
          ? (() => {
              const activeProfileId =
                settingsProfileId || serviceMeta?.activeProfileId || payload.activeProfileId
              const matchedProfiles = (payload.profiles || []).filter(
                (profile) => profile.id === activeProfileId,
              )

              if (matchedProfiles.length) {
                return {
                  ...payload,
                  profiles: matchedProfiles,
                  activeProfileId,
                }
              }

              return {
                schemaVersion: 1,
                exportedAt: payload.exportedAt || new Date().toISOString(),
                activeProfileId: '',
                profiles: serviceMeta
                  ? [
                      {
                        id: '',
                        name: serviceMeta.activeProfileName || '导入环境模板',
                        baseUrl: serviceMeta.baseUrl || '',
                        apiKey: '',
                        model: serviceMeta.model || 'gpt-image-2.5-flare',
                        capabilityModel: serviceMeta.capabilityModel,
                        apiVersion:
                          serviceMeta.apiVersion && serviceMeta.apiVersion !== 'v1'
                            ? serviceMeta.apiVersion
                            : '',
                        updatedAt: new Date().toISOString(),
                      },
                    ]
                  : [],
              }
            })()
          : payload

      downloadJsonFile(
        exported,
        buildConfigTemplateFilename(scope === 'current' ? 'current-profile' : 'profiles'),
      )
      setConfigNotice('配置模板已导出，不包含 API Key；导入后请单独填写密钥。')
    } catch (error) {
      setConfigNotice(error.message || '配置模板导出失败')
    } finally {
      setConfigBusy(false)
    }
  }

  const handleImportProfiles = async (event) => {
    const file = event.target.files?.[0]
    if (!file) {
      return
    }
    setConfigBusy(true)
    setConfigNotice('')
    setRequestError('')
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const response = await apiFetch('/api/config/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(parsed),
      })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.error || '配置模板导入失败')
      }
      setServiceMeta(payload)
      setSettingsProfileId(payload.activeProfileId || '')
      setConfigDraft(createConfigDraft(payload, payload.activeProfileId))
      setConfigNotice('配置模板已导入，可以继续切换或编辑环境。')
      setGlobalStatus('连接模板已导入')
    } catch (error) {
      setConfigNotice(error.message || '配置模板导入失败')
    } finally {
      if (event.target) {
        event.target.value = ''
      }
      setConfigBusy(false)
    }
  }

  const runSingleEdit = async (item, options = {}) => {
    updateItemStatus(item.id, '处理中')

    const rootSource = getRootReference(item)
    const maskState = options.maskState ?? maskMap[item.id]
    const rootReference = options.referenceImage || null
    const additionalReferenceImages = Array.isArray(options.additionalReferenceImages)
      ? options.additionalReferenceImages
      : []
    const workflowValue = options.workflow ?? workflow
    const promptModeValue = options.promptMode ?? promptMode
    const promptText = options.prompt ?? prompt
    const backgroundValue = options.background ?? normalizedBackground
    const chosenSize =
      options.sizeOverride ||
      (options.usePerItemPreservedSize
        ? getPreservedSizeValueForItem(item)
        : resolvedSizeValue)
    const requestErrors=outputCompatibilityErrors(capabilityModel,{size:chosenSize,quality,background:backgroundValue || 'auto',customSize:!options.sizeOverride && isCustomSizeSelected})
    if(requestErrors.length)throw new Error(requestErrors.join('；'))
    const requestedCount = options.resultCount ?? (workflowValue === 'redesign' ? resultCount : 1)
    const taskGroupId = options.taskGroupId || crypto.randomUUID()
    const finalPrompt = composePrompt(
      workflowValue,
      promptText,
      promptModeValue,
      capabilityModel,
      industryScene,
    )
    const shouldUseMask = (options.forceMaskEnabled ?? maskEnabled) && maskState?.touched
    const editImages = []
    const seenSources = new Set()
    const appendEditImage = (image) => {
      if (!image?.dataUrl) {
        return
      }
      const fingerprint = `${image.type || 'image/png'}::${image.dataUrl}`
      if (seenSources.has(fingerprint)) {
        return
      }
      seenSources.add(fingerprint)
      editImages.push(image)
    }

    appendEditImage({
      name: item.name,
      type: item.type,
      dataUrl: item.preview,
    })
    if (rootReference?.url) {
      appendEditImage({
        name: rootReference.name || `reference-${item.name}`,
        type: rootReference.type || 'image/png',
        dataUrl: rootReference.url,
      })
    }
    additionalReferenceImages.forEach((image, index) => {
      appendEditImage({
        name: image?.name || `reference-extra-${index + 1}-${item.name}`,
        type: image?.type || 'image/png',
        dataUrl: image?.url,
      })
    })
    if (editImages.length > maxEditInputImages) {
      updateItemStatus(item.id, '失败')
      throw new Error(
        `当前一次最多支持 ${maxEditInputImages} 张输入图片，请减少参考图后重试。`,
      )
    }
    const normalizedEditImages = await Promise.all(
      editImages.map(async (image) => ({
        ...image,
        dataUrl: await sourceToDataUrl(image.dataUrl),
      })),
    )
    await options.onStage?.('请求处理中')
    const response = await apiFetch('/api/images/edit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        workflow: workflowValue,
        prompt: finalPrompt,
        size: chosenSize,
        quality,
        n: requestedCount,
        background: backgroundValue,
        image: normalizedEditImages[0],
        images: normalizedEditImages,
        mask: shouldUseMask
          ? {
              name: `${item.name.replace(/\.[^.]+$/, '')}-mask.png`,
              type: 'image/png',
              dataUrl: maskState.maskDataUrl,
            }
          : undefined,
      }),
    })

    const payload = await response.json()
    if (!response.ok) {
      updateItemStatus(item.id, '失败')
      throw new Error(payload.error || '图片编辑失败')
    }

    const images = payload.images || []
    if (!images.length) {
      updateItemStatus(item.id, '失败')
      throw new Error('服务返回中未包含图片结果')
    }

    await options.onStage?.('保存结果')
    const resultCreatedAt = new Date()
    const batchId = options.batchId || crypto.randomUUID()
    const results = await Promise.all(
      images.map(async (generated, index) => {
        const generatedSource = generated?.dataUrl || generated?.url
        if (!generatedSource) {
          throw new Error('服务返回中未包含图片结果')
        }

        let outputDataUrl =
          workflowValue === 'retouch' && promptModeValue !== 'refine' && shouldUseMask
            ? await mergeMaskedResult(
                item.preview,
                await sourceToDataUrl(generatedSource),
                maskState.maskDataUrl,
              )
            : await sourceToDataUrl(generatedSource)
        const actualDimensions = await getImageDimensions(outputDataUrl)
        return {
          id: crypto.randomUUID(),
          parentResultId: options.parentResultId || item.parentResultId || '',
          attemptId: options.attemptId || '', subjectNumber: options.subjectNumber || null, subjectName: options.subjectName || '',
          parameters: {connection:connectionFromService(serviceMeta),model:serviceMeta?.model,capabilityModel,size:chosenSize,quality,n:requestedCount,background:backgroundValue,promptMode:promptModeValue,industryScene},
          batchId,
          taskGroupId,
          batchIndex: options.subjectIndex || index + 1,
          batchCount: options.subjectCount || images.length,
          sourceId: options.sourceId || item.id,
          type: 'edit',
          workflow: workflowValue,
          prompt: finalPrompt,
          createdAt: resultCreatedAt,
          beforeUrl: item.preview,
          afterUrl: outputDataUrl,
          filename: buildHistoryFilename(item.name, workflowValue, resultCreatedAt, index + 1),
          revisedPrompt: generated.revisedPrompt || '',
          usedMask: Boolean(shouldUseMask),
          requestMaskUrl: shouldUseMask ? maskState.maskDataUrl : undefined,
          usedOriginalReference: Boolean(rootReference?.url && rootReference.url !== item.preview),
          processingScope: options.processingScope || 'whole',
          subjectId: options.subjectId || '',
          subjectLabel: options.subjectLabel || '',
          background: backgroundValue || 'auto',
          rootOriginalUrl: rootSource.url || item.preview,
          rootOriginalName: rootSource.name || item.name,
          rootOriginalType: rootSource.type || item.type,
          inputImages: normalizedEditImages.map((image, imageIndex) => ({
            id: imageIndex === 0 ? item.id : `${item.id}-reference-${imageIndex}`,
            url: image.dataUrl,
            name: image.name || `参考图片 ${imageIndex + 1}`,
            role: imageIndex === 0 ? 'main' : 'reference',
          })),
          width: actualDimensions.width,
          height: actualDimensions.height,
        }
      }),
    )

    setHistory((current) => limitHistoryEntries([...results, ...current]))
    setActiveResultId(results[0]?.id ?? null)
    setBatchFiles((current) =>
      current.map((entry) =>
        entry.id === item.id
          ? {
              ...entry,
              status: '已完成',
              updatedAt: resultCreatedAt,
            }
          : entry,
      ),
    )
    return {
      actualCount: results.length,
      results,
      requestedCount,
    }
  }

  const runGenerate = async (onStage) => {
    await onStage?.('请求处理中')
    const response = await apiFetch('/api/images/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: composePrompt(workflow, prompt, promptMode, capabilityModel, industryScene),
        size: resolvedSizeValue,
        quality,
        n: resultCount,
        background: normalizedBackground,
      }),
    })

    const payload = await response.json()
    if (!response.ok) {
      throw new Error(payload.error || '图片生成失败')
    }

    const images = payload.images || []
    if (!images.length) {
      throw new Error('服务返回中未包含生成图片')
    }

    await onStage?.('保存结果')
    const createdAt = new Date()
    const batchId = crypto.randomUUID()
    const created = await Promise.all(images.map(async (image, index) => ({
      id: crypto.randomUUID(),
      batchId,
      taskGroupId: batchId,
      batchIndex: index + 1,
      batchCount: images.length,
      type: 'generate',
      workflow,
      prompt: composePrompt(workflow, prompt, promptMode, capabilityModel, industryScene),
      createdAt,
      afterUrl: await sourceToDataUrl(image.dataUrl || image.url),
      parameters: {connection:connectionFromService(serviceMeta),model:serviceMeta?.model,capabilityModel,size:resolvedSizeValue,quality,n:resultCount,background:normalizedBackground,promptMode,industryScene},
      filename: buildHistoryFilename('text-to-image', workflow, createdAt, index + 1),
      revisedPrompt: image.revisedPrompt || '',
      background: normalizedBackground || 'auto',
    })))

    addHistoryEntries(created)
    setActiveResultId(created[0]?.id ?? null)
    return {
      actualCount: created.length,
      requestedCount: resultCount,
    }
  }

  const runMultiSubjectTask = async (regions = selectedSubjectRegions) => {
    if (!activeItem) {
      throw new Error('请先上传并选择一张主图')
    }
    if (!regions.length) {
      throw new Error('请至少选择一个主体选区')
    }

    const taskGroupId = subjectRunsRef.current[subjectRunKey]?.taskGroupId || historyRef.current.find(item=>item.subjectId && regions.some(region=>region.id===item.subjectId) && item.workflow===workflow)?.taskGroupId || crypto.randomUUID()
    const createdAt = new Date()
    const subjectCount = regions.length
    const canUseLocalTransparentCrop =
      workflow === 'cutout' && activeSubjectState.hasAlpha && normalizedBackground === 'transparent' && supportsTransparentBackground(capabilityModel)
    const runKey = subjectRunKey
    const outcomes = await runSubjectTasks({
      regions,
      control: queueControl.current,
      previousOutcomes: subjectRunsRef.current[runKey]?.outcomes || {},
      attemptContext: region => ({prompt:composePrompt(workflow,subjectPrompt(prompt,region),promptMode,capabilityModel,industryScene),parameters:{connection:connectionFromService(serviceMeta),model:serviceMeta?.model,capabilityModel,size:resolvedSizeValue,quality,background:normalizedBackground},region:{...region}}),
      onUpdate: async ({ outcomes, ...progress }) => {
        const current = subjectRunsRef.current
        const next = { ...current, [runKey]: { taskGroupId, outcomes: { ...current[runKey]?.outcomes, ...outcomes }, progress } }
        subjectRunsRef.current = next
        setSubjectRuns(next)
        await checkpoint({ subjectRuns: next, taskStatus: 'running' })
        setGlobalStatus(`多主体处理中 ${progress.completed + progress.failed}/${subjectCount}`)
      },
      processSubject: async (region, index, onStage, attemptId) => {
        const crop = await cropSubjectImage(activeItem.preview, region, true)
        const item = {
          ...activeItem,
          id: `${activeItem.id}-subject-${region.id}`,
          name: `${activeItem.name.replace(/\.[^.]+$/, '')}-主体${region.label}.png`,
          type: 'image/png', preview: crop.dataUrl, width: crop.width, height: crop.height,
          rootOriginalUrl: activeItem.preview,
          rootOriginalName: activeItem.name,
          rootOriginalType: activeItem.type,
        }
        const previousResult=historyRef.current.find(entry=>entry.taskGroupId===taskGroupId && entry.subjectId===region.id)
        if (canUseLocalTransparentCrop && !region.instruction?.trim()) {
          await onStage('保存结果')
          const output = crop.dataUrl
          const dimensions = await getImageDimensions(output)
          const entry = {
            id: crypto.randomUUID(), batchId: taskGroupId, taskGroupId,
            batchIndex: region.label, batchCount: subjectCount, sourceId: activeItem.id,
            type: 'edit', workflow,
            prompt: composePrompt(workflow, prompt, promptMode, capabilityModel, industryScene),
            createdAt:new Date(), beforeUrl: crop.dataUrl, afterUrl: output,
            parentResultId:previousResult?.id || '',attemptId,subjectNumber:region.label,subjectName:region.name || '',
            parameters:{localProcessing:true,background:'transparent'},
            filename: buildHistoryFilename(item.name, workflow, createdAt, index + 1),
            revisedPrompt: '', usedMask: false, usedOriginalReference: false, background: 'transparent',
            rootOriginalUrl: activeItem.preview, rootOriginalName: activeItem.name, rootOriginalType: activeItem.type,
            inputImages: [{ id: item.id, url: crop.dataUrl, name: item.name, role: 'main' }],
            width: dimensions.width, height: dimensions.height, processingScope: 'subjects',
            subjectId: region.id, subjectLabel: `主体 ${region.label}`,
          }
          setHistory((current) => limitHistoryEntries([entry, ...current]))
          setActiveResultId(entry.id)
          return {resultIds:[entry.id]}
        } else {
          const response = await runSingleEdit(item, {
            prompt:subjectPrompt(prompt,region),onStage,attemptId,subjectNumber:region.label,subjectName:region.name || '',parentResultId:previousResult?.id || '',
            sourceId:activeItem.id, taskGroupId, batchId: taskGroupId, resultCount: 1,
            subjectIndex: region.label, subjectCount, processingScope: 'subjects',
            subjectId: region.id, subjectLabel: `主体 ${region.label}`, sizeOverride: resolvedSizeValue,
          })
          return {resultIds:response.results.map(entry=>entry.id)}
        }
      },
    })
    const failures = Object.values(outcomes).filter((result) => result.status === 'failed')
    const completed = Object.values(outcomes).filter(result=>result.status==='succeeded').length
    const stopped = Object.values(outcomes).filter(result=>result.status==='stopped').length
    const finalRuns={...subjectRunsRef.current,[runKey]:{...subjectRunsRef.current[runKey],finishedAt:Date.now()}}
    subjectRunsRef.current=finalRuns;setSubjectRuns(finalRuns)
    await checkpoint({subjectRuns:finalRuns})
    if (failures.length) {
      setRequestError(`主体 ${failures.map((result) => result.label).join('、')} 处理失败。可点击“仅选择失败主体”后再次开始；展开“查看失败原因”了解详情。`)
    }
    return { completed, failed: failures.length, stopped }
  }

  const updateGeneralQueue = async ({outcomes,...progress}) => {
    const next={...subjectRunsRef.current,__general__:{outcomes,progress,finishedAt:progress.running===0 && progress.completed+progress.failed+progress.stopped===progress.total?Date.now():null}}
    subjectRunsRef.current=next;setSubjectRuns(next)
    await checkpoint({subjectRuns:next,taskStatus:'running'})
  }
  const handleRun = async (subjectIds = null) => {
    if(runLock.current || isRunning)return
    const regionsToRun=Array.isArray(subjectIds)?activeSubjectState.regions.filter(region=>subjectIds.includes(region.id)):selectedSubjectRegions
    if (configBusy || !serviceMeta || serviceMeta.requiresSetup) { setRequestError('请先完成当前连接设置。'); return }
    if (outputValidationError) { setRequestError(outputValidationError); return }
    runLock.current=true
    setQueueState({paused:false,stopped:false});queueControl.current=createQueueControl(setQueueState)
    setCompletionNotice('')
    onBusyChange?.(true)
    setTaskStatus('running')
    setIsRunning(true)
    setRequestError('')
    try {
      await checkpoint({ taskStatus: 'running' })
      if (mode === 'generate') {
        setGlobalStatus('正在生成新图')
        let actualCount=0,requestedCount=0
        const results=await runSubjectTasks({regions:[{id:crypto.randomUUID(),label:'文生图'}],control:queueControl.current,onUpdate:updateGeneralQueue,processSubject:async(region,index,onStage)=>{const response=await runGenerate(onStage);actualCount=response.actualCount;requestedCount=response.requestedCount}})
        const failed=Object.values(results).find(item=>item.status==='failed');if(failed)throw new Error(failed.error)
        const generatedSuffix =
          requestedCount > 1
            ? ` · 返回 ${actualCount}/${requestedCount} 张结果`
            : actualCount > 1
              ? ` · 共 ${actualCount} 张`
              : ''
        setGlobalStatus(`文生图完成${generatedSuffix}`)
        return
      }

      if (isMultiSubjectScope) {
        setGlobalStatus(`准备处理 ${selectedSubjectRegions.length} 个主体`)
        const { completed, failed, stopped } = await runMultiSubjectTask(regionsToRun)
        setGlobalStatus(`多主体处理完成 ${completed}/${regionsToRun.length}${failed ? ` · 失败 ${failed}` : ''}${stopped ? ` · 未提交 ${stopped}` : ''}`)
        return
      }

      if (!runnableItems.length) {
        throw new Error('请先上传并选择至少一张图片')
      }
      if (workflow === 'redesign' && resultCount > 1 && runnableItems.length > 1) {
        throw new Error('当前多结果模式仅支持单张输入，请先只选择 1 张图片进行抠图并重设计。')
      }

      const taskGroupId = crypto.randomUUID()
      setGlobalStatus(`正在处理 ${runnableItems.length} 张图片`)
      let totalResultCount = 0
      let totalRequestedResultCount = 0
      const wholeOutcomes=await runSubjectTasks({
        regions:runnableItems.map(item=>({...item,label:item.name})),concurrency:1,control:queueControl.current,onUpdate:updateGeneralQueue,
        processSubject:async(item,index,onStage)=>{
          const {actualCount,requestedCount}=await runSingleEdit(item,{taskGroupId,onStage,usePerItemPreservedSize:shouldUsePerItemPreservedCutoutSize,
            additionalReferenceImages:workflow==='redesign' && referenceItems.length?referenceItems.map(reference=>({url:reference.preview,name:reference.name,type:reference.type})):undefined})
          totalResultCount+=actualCount;totalRequestedResultCount+=requestedCount
        }
      })
      const wholeFailures=Object.values(wholeOutcomes).filter(item=>item.status==='failed')
      if(wholeFailures.length)setRequestError(wholeFailures.map(item=>`${item.label}：${item.error}`).join('\n'))
      const wholeCompleted=Object.values(wholeOutcomes).filter(item=>item.status==='succeeded').length
      const suffix =
        workflow === 'redesign' && totalRequestedResultCount > runnableItems.length
          ? ` · 返回 ${totalResultCount}/${totalRequestedResultCount} 张结果`
          : ''
      setGlobalStatus(`已完成 ${wholeCompleted}/${runnableItems.length} 张图片${suffix}${wholeFailures.length?` · 失败 ${wholeFailures.length}`:''}`)
    } catch (error) {
      setRequestError(error.message)
      setGlobalStatus('执行失败')
    } finally {
      setCompletionNotice('本轮任务已结束。请检查结果或失败原因。')
      setTaskStatus('idle')
      try { await checkpoint({ taskStatus: 'idle' }) } catch (error) { setRequestError(`项目保存失败：${error.message}`) }
      runLock.current=false
      setIsRunning(false)
    }
  }

  const getCurrentDownloadItem = () => {
    if (activeHistory?.afterUrl) {
      return activeHistory
    }
    if (mode === 'generate') {
      return history.find((item) => item.type === 'generate') ?? null
    }
    return null
  }

  const getCurrentZipList = () => {
    const current = getCurrentDownloadItem()
    if (!current) return []
    if (current.processingScope === 'subjects' && current.taskGroupId) {
      return latestSubjectResults(history.filter((item) => item.taskGroupId === current.taskGroupId))
        .sort((left, right) => (left.batchIndex || 0) - (right.batchIndex || 0))
    }
    return [current]
  }

  const handleDownloadSelected = async () => {
    const current = getCurrentDownloadItem()
    if (!current?.afterUrl) {
      return
    }
    try {
      setDownloadBusy(true)
      await downloadBinaryFile(resultSource(current), current.filename)
    } catch (error) {
      setRequestError(error.message || '当前结果下载失败')
    } finally {
      window.setTimeout(() => setDownloadBusy(false), 250)
    }
  }

  const handleZipDownload = async () => {
    const list = getCurrentZipList()
    if (!list.length) {
      return
    }

    setZipBusy(true)
    try {
      const zip = new JSZip()
      const resultFolder = zip.folder('results')
      const sourceFolder = zip.folder('source-images')
      const manifest = []

      for (const item of list) {
        resultFolder.file(item.filename, await sourceToBlob(resultSource(item)))
        if (item.beforeUrl && sourceFolder) {
          sourceFolder.file(`source-${item.filename}`, await sourceToBlob(item.beforeUrl))
        }
        manifest.push({
          id: item.id,
          type: item.type,
          workflow: item.workflow,
          prompt: item.prompt,
          createdAt:
            item.createdAt instanceof Date
              ? item.createdAt.toISOString()
              : item.createdAt,
          filename: item.filename,
          revisedPrompt: item.revisedPrompt || '',
          usedMask: Boolean(item.usedMask),
          background: item.background || 'auto',
        })
      }

      zip.file(
        'manifest.json',
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            model: serviceMeta?.model || 'gpt-image-2.5-flare',
            capabilityModel: capabilityModel || 'gpt-image-2.5-flare',
            total: manifest.length,
            items: manifest,
          },
          null,
          2,
        ),
      )

      await downloadBinaryFile(await zip.generateAsync({ type: 'blob' }), buildZipFilename())
    } catch (error) {
      setRequestError(error.message || 'ZIP 打包失败')
    } finally {
      setZipBusy(false)
    }
  }

  const viewResult = (item) => {setActiveResultId(item.id);setActiveWorkspaceTab('compare')}
  const focusSubject = (id,scroll=false) => {setFocusedSubject(id);if(scroll)requestAnimationFrame(()=>document.querySelector(`[data-region-id="${id}"]`)?.scrollIntoView({block:'center',behavior:'smooth'}))}
  const branchResult = async (item) => {
    try {
      const dimensions=await getImageDimensions(resultSource(item)),root=getRootReference(item)
      const asset={id:crypto.randomUUID(),name:`分支-${item.filename}`,type:'image/png',preview:resultSource(item),...dimensions,parentResultId:item.id,rootOriginalUrl:root.url || item.beforeUrl || item.afterUrl,rootOriginalName:root.name || item.filename,assetRole:'derived',status:'待处理'}
      setBatchFiles(current=>[asset,...current]);setSelectedMap({[asset.id]:true});setActiveImageId(asset.id)
      const suggested=getSuggestedSizeStateForImage(dimensions,capabilityModel)
      setWorkflow('retouch');setPromptMode('standard');setMaskEnabled(false);setProcessingScope('whole');setActiveWorkspaceTab('compare');setWorkflowDialog(null)
      setSize(suggested.value);setCustomSizeDraft(suggested.customDraft || createCustomSizeDraft())
      setPrompt(item.prompt || '在当前版本基础上修改，保留未指定修改的内容。')
      if(getModelCapabilities(capabilityModel).qualities.includes(item.parameters?.quality))setQuality(item.parameters.quality)
      if(item.background!=='transparent' || supportsTransparentBackground(capabilityModel))setBackground(item.background || 'auto')
      autoSizedImageRef.current=asset.id
      setGlobalStatus('已从所选版本建立分支素材；修改提示词后手动开始，不会覆盖旧版。')
    } catch(error){setRequestError(error.message)}
  }
  const applyRecipe = (settings) => {
    if(!settings)return
    if(settings.background==='transparent' && !supportsTransparentBackground(capabilityModel)){setRequestError('此模板需要支持透明背景的模型。请先切换连接。');return}
    const recipe=recipeSettings(settings)
    if(!getModelCapabilities(capabilityModel).qualities.includes(recipe.quality)){setRequestError('此模板质量档位不适合当前模型，请切换模型或调整模板。');return}
    const recipeSize=recipe.size==='__custom__'?`${recipe.customSizeDraft?.width}x${recipe.customSizeDraft?.height}`:recipe.size
    const error=validateSize(capabilityModel,recipeSize)
    if(error){setRequestError(`模板尺寸不适合当前模型：${error}`);return}
    setIndustryScene('general');setSelectedPromptReference('')
    setMaskEnabled(recipe.workflow==='retouch')
    setWorkflow(recipe.workflow);setPrompt(recipe.prompt);setPromptMode(recipe.promptMode || 'standard');setSize(recipe.size)
    if(recipe.customSizeDraft)setCustomSizeDraft(recipe.customSizeDraft)
    setQuality(recipe.quality);setBackground(recipe.background);setResultCount(recipe.resultCount || 1)
    setDelivery({...defaultDelivery,...recipe.delivery})
    // Suppress automatic workflow defaults for this intentional, complete preset.
    setRequestError('')
    setGlobalStatus('模板已应用，可继续调整；尚未发送请求。')
    return true
  }

  const trashResult = (id) => {
    if(isRunning)return
    const item=historyRef.current.find(entry=>entry.id===id)
    if(!item)return
    setTrash(current=>[{...item,deletedAt:new Date().toISOString()},...current])
    setHistory(current=>current.filter(entry=>entry.id!==id))
  }
  const restoreResult = (id) => {
    if(isRunning)return
    const item=trash.find(entry=>entry.id===id)
    if(!item)return
    if(!historyRef.current.some(entry=>entry.id===id))setHistory(current=>[...current,{...item,deletedAt:undefined}].sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt)))
    setTrash(current=>current.filter(entry=>entry.id!==id))
  }
  const handleClearHistory = async () => {
    setHistoryBusy(true)
    try {
      const removed=historyRef.current.map(item=>({...item,deletedAt:new Date().toISOString()}))
      setTrash(current=>[...removed,...current])
      setHistory([])
      setActiveResultId(null)
      setGlobalStatus('历史已移入最近删除，可在版本面板恢复')
    } finally {
      setHistoryBusy(false)
    }
  }

  const handleHistoryResultStep = (direction) => {
    if (activeDisplayResults.length <= 1) {
      return
    }
    const nextIndex =
      direction === 'next'
        ? (activeBatchIndex + 1) % activeDisplayResults.length
        : (activeBatchIndex - 1 + activeDisplayResults.length) % activeDisplayResults.length
    setActiveResultId(activeDisplayResults[nextIndex]?.id ?? null)
  }

  const handleOriginalCompareStep = (direction) => {
    if (compareOriginalItems.length <= 1) {
      return
    }
    const nextIndex =
      direction === 'next'
        ? (activeOriginalCompareIndex + 1) % compareOriginalItems.length
        : (activeOriginalCompareIndex - 1 + compareOriginalItems.length) % compareOriginalItems.length
    if (isLinkedCutoutBatchCompare) {
      setActiveResultId(activeDisplayResults[nextIndex]?.id ?? null)
      return
    }
    setActiveOriginalInputId(compareOriginalItems[nextIndex]?.id ?? null)
  }

  const handleRemoveHistoryGroup = async (groupId) => {
    setHistoryBusy(true)
    try {
      const removed=historyRef.current.filter(item=>getHistoryGroupKey(item)===groupId).map(item=>({...item,deletedAt:new Date().toISOString()}))
      setTrash(current=>[...removed,...current])
      setHistory((current) => {
        const nextHistory = current.filter((item) => getHistoryGroupKey(item) !== groupId)
        if (current.some((item) => item.id === activeResultId && getHistoryGroupKey(item) === groupId)) {
          setActiveResultId(nextHistory[0]?.id ?? null)
        }
        return nextHistory
      })
      setGlobalStatus('已移入最近删除')
    } finally {
      setHistoryBusy(false)
    }
  }

  const handleMaskChange = (imageId, nextMaskState) => {
    if(isRunning)return
    canvasUndo.record()
    setMaskMap((current) => ({
      ...current,
      [imageId]: nextMaskState,
    }))
  }

  const handleFeedbackChange = (historyId, patch) => {
    if(isRunning)return
    canvasUndo.record()
    setFeedbackMap((current) => {
      const existing = normalizeFeedbackState(current[historyId] || createEmptyFeedbackState())
      const nextPatch = { ...patch }
      if (Array.isArray(nextPatch.circles)) {
        nextPatch.regions = nextPatch.circles.map((circle, index) => ({
          id: existing.regions[index]?.id || crypto.randomUUID(),
          resultCircle: normalizeRegionSelection(circle),
          originalCircle: existing.regions[index]?.originalCircle || null,
        }))
        delete nextPatch.circles
      }
      const nextValue = normalizeFeedbackState({
        ...existing,
        ...nextPatch,
      })
      return {
        ...current,
        [historyId]: nextValue,
      }
    })
  }

  const handleFeedbackNoteChange = (historyId, note) => {
    handleFeedbackChange(historyId, { note })
  }

  const handleFeedbackSelectCircle = (historyId, nextIndex) => {
    setFeedbackMap(current=>({...current,[historyId]:{...normalizeFeedbackState(current[historyId] || createEmptyFeedbackState()),activeIndex:nextIndex}}))
  }

  const handleFeedbackReferenceCircleChange = (historyId, nextCircle) => {
    if(isRunning)return
    canvasUndo.record()
    setFeedbackMap((current) => {
      const existing = normalizeFeedbackState(current[historyId] || createEmptyFeedbackState())
      if (existing.activeIndex < 0 || !existing.regions[existing.activeIndex]) {
        return current
      }
      const nextRegions = existing.regions.map((region, index) =>
        index === existing.activeIndex
          ? {
              ...region,
              originalCircle: normalizeRegionSelection(nextCircle),
            }
          : region,
      )
      return {
        ...current,
        [historyId]: {
          ...existing,
          regions: nextRegions,
        },
      }
    })
  }

  const handleRemoveSelectedCircle = async (historyId) => {
    const feedback = normalizeFeedbackState(feedbackMap[historyId] || createEmptyFeedbackState())
    if (!feedback.regions.length) {
      return
    }
    const removalIndex =
      feedback.activeIndex >= 0
        ? Math.min(feedback.activeIndex, feedback.regions.length - 1)
        : feedback.regions.length - 1
    const nextRegions = feedback.regions.filter((_, index) => index !== removalIndex)
    const result=historyRef.current.find(item=>item.id===historyId)
    if(!result)return
    let assets
    try {
      const dimensions=await getImageDimensions(result.afterUrl)
      assets=await buildCircleAssets(dimensions.width,dimensions.height,nextRegions.map(region=>region.resultCircle),{maskScale:refineMaskExpansion,featherPx:Math.max(refineMaskFeather,dimensions.width/160)})
    } catch(error){setRequestError(error.message);return}
    handleFeedbackChange(historyId, {
      ...assets,
      regions: nextRegions,
      touched: nextRegions.length > 0,
      activeIndex: nextRegions.length ? Math.min(removalIndex, nextRegions.length - 1) : -1,
    })
  }

  const handleRefineFromResult = async () => {
    if(runLock.current || isRunning)return
    if (!activeHistory?.afterUrl) {
      return
    }

    const feedback = normalizeFeedbackState(
      feedbackMap[activeHistory.id] || createEmptyFeedbackState(),
    )
    const resultCircles = feedback.regions.map((region) => region.resultCircle).filter(Boolean)
    const referenceCircles = feedback.regions
      .map((region) => region.originalCircle || region.resultCircle)
      .filter(Boolean)
    if (!resultCircles.length || !feedback.maskDataUrl) {
      setRequestError('请先在结果图上圈出需要精修的区域')
      return
    }
    if (configBusy || !serviceMeta || serviceMeta.requiresSetup) { setRequestError('请先完成当前连接设置。'); return }
    const refineErrors=outputCompatibilityErrors(capabilityModel,{size:'auto',quality,background})
    if(refineErrors.length){setRequestError(refineErrors.join('；'));return}
    runLock.current=true;setIsRunning(true);onBusyChange?.(true);setTaskStatus('running');setRequestError('');setGlobalStatus('准备精修素材')
    setQueueState({paused:false,stopped:false});queueControl.current=createQueueControl(setQueueState)
    try {
    const rootReference = {
      url:
        activeHistory.rootOriginalUrl ||
        activeItem?.rootOriginalUrl ||
        activeItem?.referenceOriginalUrl ||
        activeItem?.preview ||
        '',
      name:
        activeHistory.rootOriginalName ||
        activeItem?.rootOriginalName ||
        activeItem?.referenceOriginalName ||
        activeItem?.name ||
        activeHistory.filename,
      type:
        activeHistory.rootOriginalType ||
        activeItem?.rootOriginalType ||
        activeItem?.referenceOriginalType ||
        activeItem?.type ||
        'image/png',
    }
    const activeResultDimensions =
      activeHistory.width && activeHistory.height
        ? {
            width: activeHistory.width,
            height: activeHistory.height,
          }
        : await getImageDimensions(activeHistory.afterUrl)
    setProcessingScope('whole')
    const nextRefineSizeState = getSuggestedSizeStateForImage(
      activeResultDimensions,
      capabilityModel,
    )
    const lockedRefineSize =
      nextRefineSizeState.value === customSizeOptionValue
        ? formatSizeValue(
            normalizeCustomSizeDraft(nextRefineSizeState.customDraft, activeResultDimensions).width,
            normalizeCustomSizeDraft(nextRefineSizeState.customDraft, activeResultDimensions).height,
          )
        : nextRefineSizeState.value

    const refineSizeError = validateSize(capabilityModel, lockedRefineSize)
    if (refineSizeError) throw new Error(refineSizeError)
    const newId = crypto.randomUUID()
    const nextItem = {
      id: newId,
      parentResultId:activeHistory.id,
      name: `refine-${activeHistory.filename}`,
      size: 0,
      type: 'image/png',
      preview: activeHistory.afterUrl,
      width: activeResultDimensions.width || activeItem?.width || 0,
      height: activeResultDimensions.height || activeItem?.height || 0,
      referenceOriginalUrl: rootReference.url,
      referenceOriginalName: rootReference.name,
      referenceOriginalType: rootReference.type,
      rootOriginalUrl: rootReference.url,
      rootOriginalName: rootReference.name,
      rootOriginalType: rootReference.type,
      status: '待处理',
      assetRole: 'derived',
      lineageDepth: (activeItem?.lineageDepth || 0) + 1,
      parentAssetId: activeItem?.id || '',
      parentAssetName: activeItem?.name || activeHistory.filename,
      assetSourceWorkflow: activeHistory.workflow || 'retouch',
      updatedAt: new Date(),
    }

    setBatchFiles((current) => [nextItem, ...current])
    setSelectedMap((current) => ({
      ...Object.fromEntries(Object.keys(current).map((key) => [key, false])),
      [newId]: true,
    }))
    setActiveImageId(newId)
    setWorkflow('retouch')
    setMaskEnabled(true)
    setPromptMode('refine')
    setSize(nextRefineSizeState.value)
    setCustomSizeDraft(nextRefineSizeState.customDraft)
    const refinePrompt = buildRefinePrompt(
      getWorkflowMeta(activeHistory.workflow || 'redesign').label,
      feedback.note || '',
      resultCircles.length,
      Boolean(rootReference.url),
      lockedRefineSize,
    )
    const referenceCropSheet = await buildReferenceCropSheet(rootReference.url, referenceCircles)
    setPrompt(refinePrompt)

    if (feedback.touched && feedback.maskDataUrl) {
      setMaskMap((current) => ({
        ...current,
        [newId]: {
          touched: true,
          maskDataUrl: feedback.maskDataUrl,
          overlayDataUrl: '',
          previewOverlayDataUrl: feedback.overlayDataUrl || '',
        },
      }))
    }

      await checkpoint({ taskStatus: 'running' })
      setGlobalStatus('正在提交精修')
      await new Promise((resolve) => window.requestAnimationFrame(resolve))
      const refinement=await runSubjectTasks({regions:[{...nextItem,label:'精修结果'}],control:queueControl.current,onUpdate:updateGeneralQueue,processSubject:async(item,index,onStage)=>{await runSingleEdit(item, {
        onStage,
        workflow: 'retouch',
        prompt: refinePrompt,
        promptMode: 'refine',
        sizeOverride: lockedRefineSize,
        background: normalizedBackground || 'auto',
        forceMaskEnabled: true,
        referenceImage: rootReference,
        additionalReferenceImages: referenceCropSheet
          ? [
              {
                url: referenceCropSheet,
                name: `reference-crops-${rootReference.name || 'original'}.png`,
                type: 'image/png',
              },
            ]
          : [],
        maskState: {
          touched: true,
          maskDataUrl: feedback.maskDataUrl,
          overlayDataUrl: '',
          previewOverlayDataUrl: feedback.overlayDataUrl || '',
        },
      })}})
      const failed=Object.values(refinement).find(item=>item.status==='failed');if(failed)throw new Error(failed.error)
      setGlobalStatus('精修已完成')
      setCompletionNotice('精修任务已结束，新版本已保留。')
      setActiveWorkspaceTab('compare')
    } catch (error) {
      setRequestError(error.message || '精修失败')
      setGlobalStatus('精修失败')
    } finally {
      setTaskStatus('idle')
      try { await checkpoint({ taskStatus: 'idle' }) } catch (error) { setRequestError(`项目保存失败：${error.message}`) }
      runLock.current=false
      setIsRunning(false)
    }
  }

  const canRun =
    !isRunning &&
    !assetBusy &&
    !configBusy &&
    Boolean(serviceMeta && !serviceMeta.requiresSetup) &&
    !subjectDetectionBusy &&
    !outputValidationError &&
    (mode === 'generate' ||
      (isMultiSubjectScope ? Boolean(activeItem && selectedSubjectRegions.length) : runnableItems.length > 0))
  const currentDownloadItem = getCurrentDownloadItem()
  const hasStatusDetail = Boolean(requestError)
  const isFailureStatus = Boolean(requestError) || /失败/.test(globalStatus)

  return (
    <div className="shell">
      <div className="board">
        {headerTarget && createPortal(<>
          {(isRunning || hasStatusDetail) && <button aria-label={hasStatusDetail?'查看执行详情':'当前执行状态'} className={`compact-task-status ${isFailureStatus?'failed':''}`} disabled={!hasStatusDetail} onClick={()=>setStatusDetailOpen(true)} title={requestError || globalStatus}><span aria-hidden="true">{isFailureStatus?'!':'●'}</span>{isRunning?'正在处理':globalStatus}</button>}
          <ToolbarMenu label={`${serviceMeta?.model || '配置连接'} ⌄`} className="connection-menu" disabled={isRunning || configBusy}>
            {close=><><span className="popover-heading">当前连接</span><strong>{serviceMeta?.activeProfileName || '尚未配置'}</strong><span>{serviceMeta?.model || '请选择模型部署'}</span><small>{serviceMeta?.baseUrl || '配置 Azure Endpoint 和 API Key 后开始'}</small>
            {connectionChanged && <div className="connection-history-note"><span>项目上次使用</span><strong>{savedConnection.activeProfileName || '原连接'} · {savedConnection.model}</strong><small>{savedConnection.baseUrl}</small><p>本次使用当前连接，历史结果保持不变。</p></div>}
            <div className="popover-divider"/><button onClick={()=>{close();openSettings()}}>连接设置</button></>}
          </ToolbarMenu>
        </>,headerTarget)}

        <main className="workspace">
          <aside className="sidebar">
            <section className="panel task-panel">
              <div className="panel-header task-header">
                <span className="panel-tag">任务中心</span>
              </div>

              <div className="workflow-grid">
                {workflowOptions.map((item) => (
                  <button
                    key={item.value}
                    disabled={isRunning}
                    aria-label={`${item.label}：${item.maskHint}`}
                    className={item.value === workflow ? 'workflow-card active' : 'workflow-card'}
                    onClick={() => applyWorkflowSelection(item.value)}
                    type="button"
                  >
                    <strong>{item.label}</strong>
                    <span className="workflow-card-icon" data-tip={item.maskHint}>
                      ?
                    </span>
                  </button>
                ))}
              </div>

              <PromptComposer value={prompt} onChange={value=>{setPrompt(value);setSelectedPromptReference('')}}
                templates={templates} onTemplateCommand={onTemplateCommand} onApply={applyRecipe}
                current={{workflow,prompt,promptMode,size,customSizeDraft,quality,background,resultCount,delivery}}
                disabled={isRunning} templatesDisabled={isRunning || configBusy || !serviceMeta}/>

              {supportsMultiSubjectScope ? (
                <div className="processing-scope-panel">
                  <span>处理范围</span>
                  <div className="processing-scope-options">
                    <button
                      className={processingScope === 'whole' ? 'active' : ''}
                      disabled={isRunning}
                      onClick={() => applyProcessingScope('whole')}
                      type="button"
                    >
                      整张图片
                    </button>
                    <button
                      className={processingScope === 'subjects' ? 'active' : ''}
                      disabled={isRunning}
                      onClick={() => applyProcessingScope('subjects')}
                      type="button"
                    >
                      分别处理多个主体
                    </button>
                  </div>
                </div>
              ) : null}


              {isMultiSubjectScope ? (
                activeItem ? (
                  <SubjectRegionEditor
                    detecting={subjectDetectionBusy}
                    busy={isRunning}
                    outcomes={subjectOutcomes}
                    imageUrl={activeItem.preview}
                    onChange={updateActiveSubjectRegions}
                    onDetect={detectActiveSubjects}
                    regions={activeSubjectState.regions}
                    focused={focusedSubject} onFocus={focusSubject} onEditStart={canvasUndo.begin} onEditEnd={canvasUndo.end}
                    inventory={<SubjectInventory regions={activeSubjectState.regions} outcomes={subjectOutcomes} imageUrl={activeItem.preview} onChange={updateActiveSubjectRegions} focused={focusedSubject} onFocus={focusSubject} busy={isRunning || subjectDetectionBusy} results={history.filter(item=>item.workflow===workflow)} onView={viewResult} onDownload={item=>downloadBinaryFile(resultSource(item),item.filename).catch(error=>setRequestError(error.message))} onRetry={id=>handleRun([id])}/>}
                  />
                ) : (
                  <div className="workflow-inline-note">请先上传并选择一张主图，再进行主体识别。</div>
                )
              ) : null}

              {!isMultiSubjectScope && <QueuePanel run={subjectRuns.__general__} regions={[]} running={isRunning} control={queueControl} state={queueState}/> }
              {isMultiSubjectScope && <QueuePanel run={activeSubjectRun} regions={activeSubjectState.regions} running={isRunning} control={queueControl} state={queueState}/>}
              {subjectProgress ? (
                <div className="subject-progress">
                  <strong>本轮主体任务 {subjectProgress.completed + subjectProgress.failed}/{subjectProgress.total}</strong>
                  <span>完成 {subjectProgress.completed} · 处理中 {subjectProgress.running} · 失败 {subjectProgress.failed}{subjectProgress.stopped ? ` · 未提交 ${subjectProgress.stopped}` : ''}{subjectProgress.interrupted ? ` · 中断 ${subjectProgress.interrupted}` : ''}</span>
                  <progress max={subjectProgress.total} value={subjectProgress.completed + subjectProgress.failed} />
                </div>
              ) : null}

              {workflow === 'cutout' && !supportsTransparentBackground(capabilityModel) ? (
                <div className="workflow-inline-note">当前模型不支持透明背景。如需透明抠图，请选择 GPT Image 2.5 或 GPT Image 1.5。</div>
              ) : null}
              <div className="task-config-strip">
                <OutputSettings
                  model={capabilityModel} size={size} quality={quality} background={background}
                  resultCount={resultCount} resolvedSize={resolvedSizeValue} customDraft={customSizeDraft}
                  multiResult={supportsMultiResult && !usesReferenceInputs && !isMultiSubjectScope}
                  disabled={isRunning} perItemSize={shouldUsePerItemPreservedCutoutSize}
                  canFitOriginal={Boolean(activeItem?.width && activeItem?.height)}
                  onSizeChange={(value) => {
                    setSize(value)
                    if (value === customSizeOptionValue) {
                      const fitted = getDefaultCustomSizeForItem(activeItem)
                      setCustomSizeDraft(createCustomSizeDraft(fitted.width, fitted.height))
                    }
                  }}
                  onQualityChange={setQuality} onBackgroundChange={setBackground}
                  onResultCountChange={setResultCount} onCustomDraftChange={setCustomSizeDraft}
                  onFitOriginal={() => {
                    const fitted = getDefaultCustomSizeForItem(activeItem)
                    setCustomSizeDraft(createCustomSizeDraft(fitted.width, fitted.height))
                  }}
                />
                {isMultiSubjectScope && workflow==='cutout' && activeSubjectState.hasAlpha && normalizedBackground==='transparent' && <p className="workflow-inline-note">透明素材中未填写独立处理说明的主体将直接本地裁切，不使用生成尺寸或质量。需要模型修改时，请为该主体填写处理说明。</p>}
                <div className="stat-grid compact-stat-grid">
                  <article>
                    <strong>{stats.selected}</strong>
                    <span>已选图片</span>
                  </article>
                  <article>
                    <strong>{stats.history}</strong>
                    <span>历史结果</span>
                  </article>
                  <article>
                    <strong>{stats.masked}</strong>
                    <span>{maskStatLabel}</span>
                  </article>
                </div>
              </div>

              {mode === 'edit' ? (
                <div className="mask-panel">
                  <div className="panel-inline">
                    <div className="inline-heading">
                      <h3>局部掩码</h3>
                      <button
                        aria-label="局部掩码说明"
                        className="hint-icon-btn"
                        data-tip="只圈出需要修改的区域。模型会结合原图与当前图，仅针对选区修正，未选区域尽量保持不变。"
                        type="button"
                      >
                        ?
                      </button>
                    </div>
                    <label className="toggle">
                      <input
                        checked={maskEnabled}
                        onChange={(event) => setMaskEnabled(event.target.checked)}
                        type="checkbox"
                      />
                      <span>{maskEnabled ? '已启用' : '未启用'}</span>
                    </label>
                  </div>

                  <div className="mask-brush-row">
                    <span className="mask-brush-label">画笔大小 {brushSize}px</span>
                    <input
                      className="range-input"
                      max="120"
                      min="16"
                      onChange={(event) => setBrushSize(Number(event.target.value))}
                      type="range"
                      value={brushSize}
                    />
                  </div>

                  {activeItem ? (
                    <MaskEditor
                      brushSize={brushSize}
                      enabled={maskEnabled && !isRunning}
                      imageName={activeItem.name}
                      imageUrl={activeItem.preview}
                      onChange={(next) => handleMaskChange(activeItem.id, next)}
                      value={currentMaskState}
                    />
                  ) : (
                    <div className="empty compact">
                      <strong>还没有选中图片</strong>
                      <span>上传图片后即可开始局部圈定。</span>
                    </div>
                  )}
                </div>
              ) : null}

            </section>

            <section className="panel asset-panel">
              <div className="panel-header">
                <span className="panel-tag">素材区</span>
                <div className="toolbar-actions">
                  <button className="toolbar-link" onClick={() => selectAll(true)} type="button">
                    全选
                  </button>
                  <button className="toolbar-link" onClick={() => selectAll(false)} type="button">
                    清空
                  </button>
                </div>
              </div>

              <div className="asset-scroll-window">
                <div
                  className={isDraggingFiles ? 'uploader compact-uploader dragging' : 'uploader compact-uploader'}
                  onDragEnter={(event) => {
                    event.preventDefault()
                    setIsDraggingFiles(true)
                  }}
                  onDragLeave={(event) => {
                    event.preventDefault()
                    if (event.currentTarget === event.target) {
                      setIsDraggingFiles(false)
                    }
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={handleUploaderDrop}
                >
                  <div className="uploader-copy">
                    <strong>拖入图片或点击上传</strong>
                    <span>支持人物、物品、空间、食品等原图，以及生成后的二次精修素材。</span>
                  </div>
                  <div className="uploader-actions">
                    <div className="uploader-cta">
                      <button
                        className="primary-btn slim-btn uploader-btn"
                        onClick={() => uploaderInputRef.current?.click()}
                        type="button"
                      >
                        选择图片上传
                      </button>
                    </div>
                    <input
                      accept="image/*"
                      className="uploader-native-input sr-only-input"
                      id={uploaderInputId}
                      multiple
                      onChange={onFileChange}
                      ref={uploaderInputRef}
                      type="file"
                    />
                  </div>
                </div>

                <div className="asset-list">
                  {!batchFiles.length ? (
                    <div className="empty">
                      <strong>还没有素材</strong>
                      <span>上传图片后可在这里切换当前处理对象。</span>
                    </div>
                  ) : null}

                  {batchFiles.map((item) => (
                    <article
                      key={item.id}
                      className={item.id === activeItem?.id ? 'asset-card active' : 'asset-card'}
                    >
                      <div className="asset-thumb-stack">
                        <button
                          className="asset-thumb"
                          onClick={() => {
                            setActiveAsset(item.id)
                            const matchedHistory = history.find(
                              (entry) => entry.type === 'edit' && entry.sourceId === item.id,
                            )
                            if (matchedHistory) {
                              setActiveResultId(matchedHistory.id)
                            }
                          }}
                          type="button"
                        >
                          <img alt={item.name} src={item.preview} />
                        </button>
                        <span
                          className={`asset-status-pill ${getAssetStatusTone(
                            item,
                            activeItem?.id,
                            workflow,
                            referenceMap,
                          )}`}
                        >
                          {getAssetStatusLabel(item, activeItem?.id, workflow, referenceMap)}
                        </span>
                      </div>

                      <div className="asset-meta">
                        <div className="asset-role-row">
                          {item.id === activeItem?.id ? (
                            <span className="asset-role-chip current">
                              {workflow === 'redesign' ? '当前主图' : '当前工作底图'}
                            </span>
                          ) : null}
                        </div>
                        {workflow === 'redesign' && item.id !== activeItem?.id ? (
                          <div className="asset-action-row">
                            <button
                              className="asset-role-chip primary-switch"
                              onClick={() => setActiveAsset(item.id)}
                              type="button"
                            >
                              设为主图
                            </button>
                            <button
                              className={
                                referenceMap[item.id]
                                  ? 'asset-role-chip reference active'
                                  : 'asset-role-chip reference'
                              }
                              onClick={() => toggleReference(item.id)}
                              type="button"
                            >
                              {referenceMap[item.id] ? '已设为参考图' : '设为参考图'}
                            </button>
                          </div>
                        ) : null}
                        <div className="asset-topline">
                          <label className="checkline">
                            <input
                              checked={Boolean(selectedMap[item.id])}
                              onChange={() => toggleSelection(item.id)}
                              type="checkbox"
                            />
                            <span title={item.name}>{getCompactFilenameLabel(item.name, 8)}</span>
                          </label>
                          <button
                            className="toolbar-link danger"
                            onClick={() => removeItem(item.id)}
                            type="button"
                          >
                            移除
                          </button>
                        </div>
                        <div className="asset-lineage">{getAssetLineageText(item, batchFileMap)}</div>
                        <div className="asset-tags">
                          <span>{Math.round(item.size / 1024)} KB</span>
                          <span>{item.status}</span>
                          <span>{maskMap[item.id]?.touched ? '已画掩码' : '整图处理'}</span>
                        </div>
                        <time>{formatTime(item.updatedAt)}</time>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            </section>

            <section className="panel action-dock">
              <div className="action-stack">
                <div className="output-start-errors" role="status">{serviceMeta && outputValidationError ? `请调整输出参数：${outputValidationError}` : ''}</div>
                <button className="primary-btn" disabled={!canRun} onClick={()=>handleRun()} type="button">
                  {isRunning
                    ? isMultiSubjectScope && subjectProgress
                      ? `处理中 ${subjectProgress.completed + subjectProgress.failed}/${subjectProgress.total}`
                      : '处理中...'
                    : mode === 'generate'
                      ? '开始文生图'
                      : isMultiSubjectScope
                        ? `处理 ${selectedSubjectRegions.length} 个主体`
                        : '开始处理图片'}
                </button>
              </div>
            </section>
          </aside>

          {workflowDialog==='clear-history' && <WorkflowModal label="清空历史确认" onClose={()=>setWorkflowDialog(null)}><section className="workflow-dialog rename-dialog"><header><h2>清空历史？</h2></header><p>将 {history.length} 张结果移入最近删除，项目素材和参数不受影响。之后可以在版本面板恢复。</p><div className="workflow-toolbar"><button onClick={()=>setWorkflowDialog(null)}>保留历史</button><button disabled={historyBusy || isRunning} onClick={()=>{handleClearHistory();setWorkflowDialog(null)}}>确认移入最近删除</button></div></section></WorkflowModal>}
          {workflowDialog==='inspect' && <InspectionViewer before={compareBeforeUrl} after={resultSource(activeBatchResult)} onClose={()=>setWorkflowDialog(null)}/>}
          {workflowDialog==='export' && <ExportDialog history={history} active={activeHistory} projectName={projectName} preset={delivery} preferences={exportPreferences} onPreferencesChange={setExportPreferences} onBusyChange={setExportBusy} onClose={()=>setWorkflowDialog(null)}/>}
          {workflowDialog==='versions' && <VersionPanel history={history} trash={trash} activeId={activeResultId} busy={isRunning} onClose={()=>setWorkflowDialog(null)} onSelect={item=>{viewResult(item);setWorkflowDialog(null)}} onBranch={branchResult} onTrash={trashResult} onRestore={restoreResult} onRename={(id,name)=>setHistory(current=>current.map(item=>item.id===id?{...item,versionName:name}:item))}/>}

          <section className="mainstage">
            <section className="panel stage-panel">
              <div className="stage-head-stack">
                <div className="studio-workbar">
                  <div className="stage-tabs" role="tablist" aria-label="workspace tabs">{[['compare','对比'],['refine','精修'],['history','历史']].map(([key,label])=><button key={key} className={activeWorkspaceTab===key?'stage-tab active':'stage-tab'} onClick={()=>setActiveWorkspaceTab(key)} type="button">{label}</button>)}</div>
                  <div className="workbar-actions">
                    <div className="canvas-actions" aria-label="画布编辑"><button title="撤销本地画布编辑（⌘Z），不撤销已提交的生成请求" aria-label="撤销" disabled={!canvasUndo.canUndo || isRunning} onClick={canvasUndo.undo}>↶</button><button title="重做本地画布编辑（⌘⇧Z）" aria-label="重做" disabled={!canvasUndo.canRedo || isRunning} onClick={canvasUndo.redo}>↷</button></div>
                    <button disabled={!activeBatchResult?.afterUrl} onClick={()=>setWorkflowDialog('inspect')}>验收查看</button>
                    <ToolbarMenu label="导出 ⌄" className="export-menu" disabled={!history.length}>
                      {close=><><span className="popover-heading">导出结果</span><button disabled={!currentDownloadItem?.afterUrl || downloadBusy} onClick={()=>{close();handleDownloadSelected()}}>下载原始结果</button><button disabled={!currentDownloadItem?.afterUrl || zipBusy} onClick={()=>{close();handleZipDownload()}}>打包当前原图+结果</button><div className="popover-divider"/><button disabled={!history.length || isRunning} onClick={()=>{close();setWorkflowDialog('export')}}>交付导出</button><small>批量选择、统一留白与自定义命名</small></>}
                    </ToolbarMenu>
                    <ToolbarMenu label="更多操作" className="workbar-more" title="版本、最近删除与历史管理">
                      {close=><><button onClick={()=>{close();setWorkflowDialog('versions')}}>版本 / 最近删除</button><div className="popover-divider"/><button className="danger" disabled={!history.length || historyBusy || isRunning} onClick={()=>{close();setWorkflowDialog('clear-history')}}>清空历史</button></>}
                    </ToolbarMenu>
                  </div>
                </div>
                {completionNotice && <div className="completion-notice" role="status">{completionNotice}<button onClick={()=>setCompletionNotice('')}>知道了</button></div>}
              </div>

              {activeWorkspaceTab === 'compare' ? (
                <div className="compare-layout">
                  <div className="compare-grid compact">
                    <article className="compare-pane">
                      <div className="compare-pane-head">
                        <strong>原始图片</strong>
                        <span title={compareOriginal.name || '未选择'}>
                          {getCompactFilenameLabel(compareOriginal.name || '未选择', 8) || '未选择'}
                          {activeOriginalCompareItem?.count > 1 ? ` · ${activeOriginalCompareItem.index}/${activeOriginalCompareItem.count}` : ''}
                          {activeOriginalCompareItem?.role === 'reference'
                            ? ' · 参考图'
                            : compareOriginalItems.length > 1
                              ? ' · 主图'
                              : ''}
                        </span>
                      </div>
                      <div className="compare-surface">
                        {compareBeforeUrl ? (
                          <div className="compare-carousel">
                            {compareOriginalItems.length > 1 ? (
                              <button
                                aria-label="查看上一张输入图"
                                className="carousel-nav left"
                                onClick={() => handleOriginalCompareStep('prev')}
                                type="button"
                              >
                                ‹
                              </button>
                            ) : null}
                            <button
                              className="compare-zoom-btn"
                              onClick={() =>
                                setLightboxState({
                                  src: compareBeforeUrl,
                                  title: compareOriginal.name || '原始图片',
                                  subtitle:
                                    activeOriginalCompareItem?.role === 'reference'
                                      ? '参考图放大查看'
                                      : '点击遮罩层关闭',
                                })
                              }
                              type="button"
                            >
                              <img alt="原图" className="compare-fit" src={compareBeforeUrl} />
                              <span className="zoom-hint">点击放大</span>
                            </button>
                            {compareOriginalItems.length > 1 ? (
                              <button
                                aria-label="查看下一张输入图"
                                className="carousel-nav right"
                                onClick={() => handleOriginalCompareStep('next')}
                                type="button"
                              >
                                ›
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <div className="empty inside">
                            <strong>等待上传原图</strong>
                            <span>这里会显示当前选择的输入图。</span>
                          </div>
                        )}
                      </div>
                      <ImageDimensions source={compareBeforeUrl} label="输入原图"/>
                    </article>

                    <article className="compare-pane">
                      <div className="compare-pane-head">
                        <strong>{activeBatchResult?.parameters?.localProcessing?'本地裁切结果':'生成结果'}</strong>
                        <span>
                          {activeHistory ? formatTime(activeHistory.createdAt) : '等待生成'}
                          {activeDisplayResults.length > 1 ? ` · ${activeBatchIndex + 1}/${activeDisplayResults.length}` : ''}
                        </span>
                      </div>
                      <div className="compare-result-stack">
                        <div className="compare-surface">
                          {activeBatchResult?.afterUrl ? (
                            <div className="compare-carousel">
                              {activeDisplayResults.length > 1 ? (
                                <button
                                  aria-label="查看上一张结果"
                                  className="carousel-nav left"
                                  onClick={() => handleHistoryResultStep('prev')}
                                  type="button"
                                >
                                  ‹
                                </button>
                              ) : null}
                              <button
                                className="compare-zoom-btn"
                                onClick={() =>
                                  setLightboxState({
                                    src: resultSource(activeBatchResult),
                                    title: activeBatchResult.filename,
                                    subtitle: activeBatchResult.revisedPrompt || '原始结果',
                                  })
                                }
                                type="button"
                              >
                                <img alt="结果图" className="compare-fit" src={resultSource(activeBatchResult)} />
                                <span className="zoom-hint">点击放大</span>
                              </button>
                              {activeDisplayResults.length > 1 ? (
                                <button
                                  aria-label="查看下一张结果"
                                  className="carousel-nav right"
                                  onClick={() => handleHistoryResultStep('next')}
                                  type="button"
                                >
                                  ›
                                </button>
                              ) : null}
                            </div>
                          ) : (
                            <div className="empty inside">
                              <strong>等待生成结果</strong>
                              <span>处理完成后，这里会显示结果图。</span>
                            </div>
                          )}
                        </div>
                      </div>
                      <ImageDimensions source={resultSource(activeBatchResult)} label={activeBatchResult?.parameters?.localProcessing?'本地裁切 · 未调用模型':'生成原图'}/>
                    </article>
                  </div>

                  {activeHistory ? (
                    <div className="result-card compact-result">
                      <div className="result-top">
                        <strong>{getWorkflowMeta(activeHistory.workflow || workflow).label}</strong>
                        <span>{formatTime(activeHistory.createdAt)}</span>
                      </div>
                      <div className="result-file-row">
                        <span className="mini-chip">当前结果</span>
                        {activeBatchResult?.subjectLabel ? <span className="mini-chip">{activeBatchResult.subjectLabel}</span> : activeBatchResult?.batchCount > 1 ? (
                          <span className="mini-chip">
                            {activeBatchResult.batchIndex || 1}/{activeBatchResult.batchCount}
                          </span>
                        ) : null}
                        <code title={activeBatchResult?.filename || activeHistory.filename}>
                          {getCompactFilenameLabel(activeBatchResult?.filename || activeHistory.filename, 18)}
                        </code>
                      </div>
                      <div className="result-prompt-block">
                        <p className={isResultPromptExpanded ? 'expanded' : 'clamped'}>
                          {activeHistory.prompt}
                        </p>
                        {activeHistory.prompt?.length > 220 ? (
                          <button
                            className="toolbar-link result-prompt-toggle"
                            onClick={() => setIsResultPromptExpanded((current) => !current)}
                            type="button"
                          >
                            {isResultPromptExpanded ? '收起' : '显示更多'}
                          </button>
                        ) : null}
                      </div>
                      <div className="result-tags">
                        <span>{activeHistory.usedMask ? '局部修复' : '标准处理'}</span>
                        <span>{activeHistory.background || 'auto'}</span>
                        {activeHistory.usedOriginalReference ? <span>带原图参照</span> : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeWorkspaceTab === 'refine' ? (
                activeHistory?.afterUrl ? (
                  <div className="feedback-layout">
                    <CircleFeedbackEditor
                      imageName={activeHistory.filename}
                      imageUrl={activeHistory.afterUrl}
                      onChange={(next) => handleFeedbackChange(activeHistory.id, next)}
                      onSelectCircle={(nextIndex) =>
                        handleFeedbackSelectCircle(activeHistory.id, nextIndex)
                      }
                      selectedIndex={selectedCircleIndex}
                      value={currentFeedback}
                    />

                    <div className="feedback-side">
                      <div className="feedback-summary">
                        <strong>{currentFeedback?.regions?.length || 0}</strong>
                        <span>已标注问题区域</span>
                      </div>

                      {currentFeedback?.regions?.length ? (
                        <div className="circle-chip-list">
                          {currentFeedback.regions.map((region, index) => (
                            <button
                              key={region.id || `${index}`}
                              className={index === selectedCircleIndex ? 'circle-chip active' : 'circle-chip'}
                              onClick={() => handleFeedbackSelectCircle(activeHistory.id, index)}
                              type="button"
                            >
                              区域 {index + 1}
                            </button>
                          ))}
                          <button
                            className="toolbar-link danger"
                            onClick={() => handleRemoveSelectedCircle(activeHistory.id)}
                            type="button"
                          >
                            删除当前标注
                          </button>
                        </div>
                      ) : null}

                      {compareBeforeUrl ? (
                        <div className="region-compare">
                          <div className="region-compare-head">
                            <strong>对应区域对照</strong>
                            <span>结果圈用于生成掩码，原图圈用于给模型提供更准确的局部参考。</span>
                          </div>
                          <div className="region-compare-grid">
                            <div className="region-card reference-card">
                              <div className="region-card-head">
                                <strong>原图参考定位</strong>
                                <button
                                  className="toolbar-link"
                                  onClick={() =>
                                    setLightboxState({
                                      src: compareBeforeUrl,
                                      title: compareOriginal.name || '原图',
                                      subtitle: '原始图片放大查看',
                                    })
                                  }
                                  type="button"
                                >
                                  放大查看
                                </button>
                              </div>
                              <OriginalReferenceEditor
                                disabled={!selectedRegion}
                                imageName={compareOriginal.name || '原图参考'}
                                imageUrl={compareBeforeUrl}
                                onChange={(nextCircle) =>
                                  handleFeedbackReferenceCircleChange(activeHistory.id, nextCircle)
                                }
                                resultCircle={selectedCircle}
                                selectedCircle={selectedOriginalCircle}
                              />
                            </div>

                            <div className="region-card region-result-card">
                              <button
                                className="region-preview-button"
                                onClick={() =>
                                  setLightboxState({
                                    src: activeBatchResult.afterUrl,
                                    title: `${activeBatchResult.filename} · 区域 ${selectedCircleIndex + 1}`,
                                    subtitle: '结果图片放大查看',
                                  })
                                }
                                type="button"
                              >
                                <div className="region-card-head">
                                  <strong>结果当前区域</strong>
                                </div>
                                <RegionPreview
                                  alt="结果图局部"
                                  emptyText="先在左侧结果图圈出一个问题区域"
                                  imageUrl={activeBatchResult.afterUrl}
                                  previewMode="tight"
                                  region={selectedCircle}
                                />
                              </button>

                              <button
                                className="region-preview-button secondary-preview"
                                onClick={() =>
                                  setLightboxState({
                                    src: compareBeforeUrl,
                                    title: `${compareOriginal.name || '原图'} · 参考裁片`,
                                    subtitle: '原图参考区域放大查看',
                                  })
                                }
                                type="button"
                              >
                                <div className="region-card-head">
                                  <strong>原图参考裁片</strong>
                                </div>
                                <RegionPreview
                                  alt="原图参考裁片"
                                  compact
                                  emptyText="在左侧原图参考定位里框选后，这里会显示对应裁片"
                                  imageUrl={compareBeforeUrl}
                                  region={selectedOriginalCircle}
                                />
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : null}

                      <div className="refine-prompt-card">
                        <strong>默认精修策略</strong>
                        <span>会同时提交当前结果图、原图整图与原图参考区域。精修更偏向整张一致性修正，不再做前端局部拼接；涉及文字、logo、人物方向时建议一次只修一个问题。</span>
                      </div>

                      <label className="field">
                        <span>补充提示词</span>
                        <textarea
                          rows="5"
                          value={currentFeedback?.note || ''}
                          onChange={(event) =>
                            handleFeedbackNoteChange(activeHistory.id, event.target.value)
                          }
                          placeholder="例如：1 号区域 logo 与标签有些脱离，请参考原图位置，让 logo 更贴近标签顶部；2 号区域字样太糊，请恢复清晰边缘。"
                        />
                      </label>

                      <div className="action-stack single-action">
                        <button
                          className="primary-btn"
                          disabled={!activeHistory?.afterUrl || !currentFeedback?.regions?.length || isRunning}
                          onClick={handleRefineFromResult}
                          type="button"
                        >
                          {isRunning ? '精修处理中...' : '提交开始精修'}
                        </button>
                      </div>

                      <p className="hint-copy">
                        精修使用当前连接、质量和输出背景，尺寸按结果图适配。这里填写的是补充提示词，会叠加在默认精修策略之后；如果是标签、文字、logo、人物方向这类高精度问题，建议单点逐个修，不要一次塞多个局部目标。
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="empty large">
                    <strong>先生成一张结果图</strong>
                    <span>生成完成后，再切到精修标签页圈选问题区域。</span>
                  </div>
                )
              ) : null}

              {activeWorkspaceTab === 'history' ? (
                history.length ? (
                  <div className="history-panel">
                    <div className="history-toolbar">
                      <div className="history-toolbar-meta">
                        <strong>历史版本</strong>
                        <span>共 {historyGroups.length} 条</span>
                      </div>
                      <div className="history-toolbar-actions">
                        <label className="history-page-size">
                          <span>每页</span>
                          <select
                            value={historyPageSize}
                            onChange={(event) => {
                              setHistoryPageSize(Number(event.target.value))
                              setHistoryPage(1)
                            }}
                          >
                            {[8, 12, 16, 24].map((item) => (
                              <option key={item} value={item}>
                                {item}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="history-pagination">
                          <button
                            className="toolbar-link"
                            disabled={historyPage <= 1}
                            onClick={() => setHistoryPage((current) => Math.max(1, current - 1))}
                            type="button"
                          >
                            上一页
                          </button>
                          <span>
                            {historyPage} / {historyPageCount}
                          </span>
                          <button
                            className="toolbar-link"
                            disabled={historyPage >= historyPageCount}
                            onClick={() =>
                              setHistoryPage((current) => Math.min(historyPageCount, current + 1))
                            }
                            type="button"
                          >
                            下一页
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="history-grid">
                      {pagedHistory.map((group) => {
                        const leadItem = group.entries[0]
                        const isActiveGroup = getHistoryGroupKey(activeHistory) === group.id
                        const preview = buildHistoryPreviewCells(group.entries)
                        return (
                        <article
                          key={group.id}
                          className={isActiveGroup ? 'history-tile active' : 'history-tile'}
                        >
                          <button
                            className="history-open-btn"
                            onClick={() => {
                              if(!isRunning)setWorkflow(leadItem.workflow || (leadItem.type === 'generate' ? 'generate' : 'redesign'))
                              setActiveResultId(leadItem.id)
                              setActiveWorkspaceTab('compare')
                              if (!isRunning) {
                                const source=batchFiles.find(item=>item.id===group.sourceId || item.preview===leadItem.rootOriginalUrl)
                                if(source)setActiveImageId(source.id)
                              }
                            }}
                            type="button"
                          >
                            {group.entries.length > 1 ? (
                              <div className={`history-thumb-grid grid-${preview.slotCount}`}>
                                {preview.cells.map((cell) => (
                                  <div
                                    key={cell.id}
                                    className={
                                      cell.placeholder
                                        ? 'history-thumb-cell placeholder'
                                        : 'history-thumb-cell'
                                    }
                                  >
                                    {cell.entry?.afterUrl ? (
                                      <>
                                        <img alt={cell.entry.filename} src={cell.entry.afterUrl} />
                                        {cell.overflow ? (
                                          <span className="history-thumb-overflow">
                                            +{cell.overflow}
                                          </span>
                                        ) : null}
                                      </>
                                    ) : null}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="history-thumb">
                                <img alt={leadItem.filename} src={leadItem.afterUrl} />
                              </div>
                            )}
                            <div className="history-meta">
                              <strong>{getWorkflowMeta(leadItem.workflow || 'redesign').label}</strong>
                              <span>{group.entries.length > 1 ? `${group.entries.length} 张结果` : leadItem.filename}</span>
                              <span>{formatTime(leadItem.createdAt)}</span>
                            </div>
                          </button>
                          <button
                            className="toolbar-link danger history-delete-btn"
                            disabled={historyBusy || isRunning}
                            onClick={() => handleRemoveHistoryGroup(group.id)}
                            type="button"
                          >
                            删除
                          </button>
                        </article>
                      )})}
                    </div>
                  </div>
                ) : (
                  <div className="empty large">
                    <strong>还没有历史版本</strong>
                    <span>处理完成的结果会集中显示在这里，点击即可切回对比查看。</span>
                  </div>
                )
              ) : null}
            </section>
          </section>
        </main>

        {lightboxState ? (
          <div className="lightbox" onClick={() => setLightboxState(null)} role="presentation">
            <div className="lightbox-dialog" onClick={(event) => event.stopPropagation()} role="dialog">
              <div className="lightbox-head">
                <div>
                  <strong>{lightboxState.title}</strong>
                  {lightboxState.subtitle ? <span>{lightboxState.subtitle}</span> : null}
                </div>
                <button className="toolbar-link" onClick={() => setLightboxState(null)} type="button">
                  关闭
                </button>
              </div>
              <div className="lightbox-stage">
                <img alt={lightboxState.title} src={lightboxState.src} />
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {settingsOpen ? (
        <div
          className="dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !configBusy) {
              setSettingsOpen(false)
            }
          }}
        >
          <section aria-label="连接设置" className="settings-dialog panel">
            <div className="settings-hero">
              <div className="settings-hero-copy">
                <h2>配置 Azure / 模型连接</h2>
                <p>在当前设备保存连接，或切换为仅当前会话生效的内存模式，支持无密钥模板导入导出。</p>
              </div>
              <button
                aria-label="关闭连接设置"
                className="toolbar-link settings-close-link"
                disabled={configBusy}
                onClick={() => setSettingsOpen(false)}
                type="button"
              >
                关闭
              </button>
            </div>

            <div className="settings-layout">
              <aside className="settings-profiles">
                <div className="settings-profiles-head">
                  <strong>环境列表</strong>
                  <div className="toolbar-actions">
                    <button className="toolbar-link" onClick={handleCreateProfileDraft} type="button">
                      新建
                    </button>
                    <button
                      className="toolbar-link"
                      disabled={configBusy}
                      onClick={() => handleExportProfiles('all')}
                      type="button"
                    >
                      导出全部
                    </button>
                  </div>
                </div>

                <div className="settings-profile-list">
                  {(serviceMeta?.profiles || []).map((profile) => (
                    <button
                      key={profile.id}
                      className={
                        profile.id === settingsProfileId
                          ? 'settings-profile-item active'
                          : 'settings-profile-item'
                      }
                      onClick={() => handleProfilePick(profile.id)}
                      type="button"
                    >
                      <strong>{profile.name}</strong>
                      <span>{profile.model}</span>
                      <small>{profile.baseUrl}</small>
                    </button>
                  ))}
                </div>
              </aside>

              <div className="settings-form settings-form-card">
                {(isWebBrowserMode || serverServiceMeta?.canEdit === false || sessionByokMeta) && serverServiceMeta?.allowSessionByok !== false ? (
                  <div className="session-byok-bar" role="group" aria-label="密钥保存方式">
                    {serverServiceMeta?.canEdit === false ? (
                      <small className="workflow-muted">服务端全局配置已锁定 · 当前为仅本会话内存生效模式</small>
                    ) : (
                      <div className="shape-toggle">
                        <button
                          type="button"
                          className={!sessionByokMode ? 'shape-chip active' : 'shape-chip'}
                          onClick={() => setSessionByokMode(false)}
                        >
                          保存在当前服务端
                        </button>
                        <button
                          type="button"
                          className={sessionByokMode ? 'shape-chip active' : 'shape-chip'}
                          onClick={() => setSessionByokMode(true)}
                        >
                          仅当前会话生效（不落盘）
                        </button>
                      </div>
                    )}
                    {sessionByokMeta ? (
                      <button type="button" className="toolbar-link" onClick={handleClearSessionByok}>
                        恢复默认环境
                      </button>
                    ) : null}
                  </div>
                ) : null}

                <div className="settings-grid">
                  <label className="field compact-field">
                    <span>环境名称</span>
                    <input
                      autoCapitalize="off"
                      autoComplete="off"
                      autoCorrect="off"
                      className="text-input"
                      name="image-tools-profile-name"
                      onChange={(event) => handleConfigFieldChange('profileName', event.target.value)}
                      placeholder="例如：我的 Azure 生产环境"
                      spellCheck={false}
                      type="text"
                      value={configDraft.profileName}
                    />
                  </label>

                  <label className="field compact-field">
                    <span>模型 / Azure 部署名称</span>
                    <input
                      autoCapitalize="off"
                      autoComplete="off"
                      autoCorrect="off"
                      className="text-input"
                      name="image-tools-model"
                      onChange={(event) => handleConfigFieldChange('model', event.target.value)}
                      placeholder="gpt-image-2.5-flare"
                      list="image-model-options"
                      spellCheck={false}
                      type="text"
                      value={configDraft.model}
                    />
                    <datalist id="image-model-options">
                      {MODEL_IDS.map((id) => <option key={id} value={id} />)}
                    </datalist>
                  </label>
                  {configDraft.model.trim() && !canonicalModel(configDraft.model) ? (
                    <label className="field compact-field settings-span-2">
                      <span>实际模型</span>
                      <select aria-label="实际模型" value={configDraft.capabilityModel || ''}
                        onChange={(event) => handleConfigFieldChange('capabilityModel', event.target.value)}>
                        <option value="">请选择实际模型</option>
                        {MODEL_IDS.map((id) => <option key={id} value={id}>{id}</option>)}
                      </select>
                      <small>这是自定义部署名，请选择它对应的模型，以显示正确的输出选项。</small>
                    </label>
                  ) : null}

                  <label className="field compact-field settings-span-2">
                    <span>Endpoint</span>
                    <input
                      autoCapitalize="off"
                      autoComplete="off"
                      autoCorrect="off"
                      className="text-input"
                      name="image-tools-endpoint"
                      onChange={(event) => handleConfigFieldChange('baseUrl', event.target.value)}
                      placeholder="https://your-resource.openai.azure.com/openai/v1"
                      spellCheck={false}
                      type="text"
                      value={configDraft.baseUrl}
                    />
                  </label>

                  <label className="field compact-field">
                    <span>API Version</span>
                    <input
                      autoCapitalize="off"
                      autoComplete="off"
                      autoCorrect="off"
                      className="text-input"
                      name="image-tools-api-version"
                      onChange={(event) => handleConfigFieldChange('apiVersion', event.target.value)}
                      placeholder="旧版 Azure 端点可填写，例如 2025-04-01-preview"
                      spellCheck={false}
                      type="text"
                      value={configDraft.apiVersion}
                    />
                  </label>

                  <label className="field compact-field">
                    <span>
                      API Key
                      {(sessionByokMode ? sessionByokMeta?.maskedApiKey : selectedSettingsProfile?.maskedApiKey)
                        ? ` · 当前 ${sessionByokMode ? sessionByokMeta?.maskedApiKey : selectedSettingsProfile?.maskedApiKey}`
                        : ''}
                    </span>
                    <input
                      autoCapitalize="off"
                      autoComplete="off"
                      autoCorrect="off"
                      data-1p-ignore="true"
                      data-lpignore="true"
                      className="text-input masked-secret-input"
                      name="image-tools-api-key"
                      onChange={(event) => handleConfigFieldChange('apiKey', event.target.value)}
                      placeholder={
                        sessionByokMode
                          ? '请输入仅当前浏览器会话使用的 API Key'
                          : selectedSettingsProfile?.maskedApiKey
                            ? `留空则沿用当前环境已有 Key（${selectedSettingsProfile.maskedApiKey}）`
                            : '请输入当前环境的 API Key'
                      }
                      spellCheck={false}
                      type="text"
                      value={configDraft.apiKey}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="settings-note">
              <span>
                {sessionByokMode || serverServiceMeta?.canEdit === false
                  ? '当前为浏览器会话级自定义密钥（BYOK）：API Key 仅保存在本标签页内存，不写入服务器磁盘或项目文件，关闭页面即销毁。'
                  : '配置仅保存在当前设备/服务端本机，不会写入安装包或导出模板。首次启动若未配置 Key，会自动弹出此面板引导填写。'}
              </span>
            </div>

            <div className="settings-template-bar">
              <button
                className="secondary-btn slim"
                disabled={configBusy}
                onClick={() => handleExportProfiles('current')}
                type="button"
              >
                导出当前模板
              </button>
              <button
                className="secondary-btn slim"
                disabled={configBusy}
                onClick={() => configImportRef.current?.click()}
                type="button"
              >
                导入模板
              </button>
              <input
                accept="application/json,.json"
                className="uploader-native-input sr-only-input"
                id={configImportInputId}
                onChange={handleImportProfiles}
                ref={configImportRef}
                type="file"
              />
            </div>

            {configNotice ? <div className="info-box">{configNotice}</div> : null}

            <div className="toolbar-actions settings-actions">
              <button className="secondary-btn" disabled={configBusy} onClick={() => setSettingsOpen(false)} type="button">
                取消
              </button>
              <button
                className="secondary-btn"
                disabled={
                  configBusy ||
                  !settingsProfileId ||
                  settingsProfileId === 'env-default' ||
                  (serviceMeta?.profiles?.length || 0) <= 1
                }
                onClick={handleProfileDelete}
                type="button"
              >
                删除环境
              </button>
              <button
                className="secondary-btn"
                disabled={
                  configBusy ||
                  !settingsProfileId ||
                  settingsProfileId === serviceMeta?.activeProfileId
                }
                onClick={handleProfileActivate}
                type="button"
              >
                使用所选环境
              </button>
              <button
                className="secondary-btn"
                disabled={configBusy}
                onClick={() => handleConfigSave({ saveAsNew: true })}
                type="button"
              >
                另存为新环境
              </button>
              <button className="primary-btn" disabled={configBusy} onClick={() => handleConfigSave()} type="button">
                {configBusy ? '保存中...' : '保存并设为当前'}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {statusDetailOpen && hasStatusDetail ? (
        <div
          className="dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setStatusDetailOpen(false)
            }
          }}
        >
          <section aria-label="执行详情" className="status-detail-dialog panel">
            <div className="status-detail-head">
              <div>
                <span className="panel-tag">执行详情</span>
                <h2>{globalStatus}</h2>
              </div>
              <button
                aria-label="关闭执行详情"
                className="toolbar-link settings-close-link"
                onClick={() => setStatusDetailOpen(false)}
                type="button"
              >
                关闭
              </button>
            </div>
            <div className="status-detail-body">
              <p>{requestError}</p>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  )
}

export default App
