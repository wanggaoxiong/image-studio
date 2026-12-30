import { artworkLayers, assertDeliverable, editableLayers, toggleApproval, visibleLayers } from './artwork.mjs'
import {createPortal} from 'react-dom'
import { endpointIdentity, groupConnections } from '../shared/connection-groups.mjs'
import EndpointGroup, { ModelRow } from './components/EndpointGroup.jsx'
import ToolbarMenu from './components/workflow/ToolbarMenu.jsx'
import WorkflowHost from './industry/WorkflowHost.jsx'
import VisionSettings from './components/VisionSettings.jsx'
import { FlowIcon } from './industry/WorkflowMenu.jsx'
import WorkflowModal from './components/workflow/WorkflowModal.jsx'
import {industrySceneOptions} from '../shared/industry-scenes.mjs'
import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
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
import StudioMaskCanvas, { synthesizeMaskPngDataUrl } from './components/workflow/StudioMaskCanvas.jsx'
import LayeredPosterOverlay from './components/workflow/LayeredPosterOverlay.jsx'
import CompareArenaModal from './components/workflow/CompareArenaModal.jsx'
import ShareDialog from './components/workflow/ShareDialog.jsx'
import { PeakApprovalModal } from './components/workflow/TodayStatusStrip.jsx'
import useCanvasUndo from './components/workflow/useCanvasUndo.js'
import {createQueueControl,defaultDelivery,latestSubjectResults,recipeSettings,resultSource,baseSource,exportName} from './workflow.mjs'
import { copyImageBlobSafely, renderDelivery } from './imageDelivery.js'
import ImageDimensions from './components/workflow/ImageDimensions.jsx'
import {exportSettings} from '../shared/export-settings.mjs'
import { connectionMatches } from '../shared/project-schema.mjs'
import OutputSettings from './components/OutputSettings.jsx'
import { apiFetch, executeCloudflareSafeImageJob, getSessionToken, setSessionByokConnection, clearSessionByokConnection, getSessionByokSummary } from './api.js'
import { BASE_SIZES, MODEL_IDS, canonicalModel, getModelCapabilities, fitDimensions, validateSize, outputCompatibilityErrors } from '../shared/model-capabilities.mjs'
import { PROVIDERS, imageApiBaseUrl } from '../shared/provider-registry.mjs'
import { confirmedCharges, describeDelivery, estimateGeneration, prepareHistoryResults, requestQuote } from './generationReceipt.mjs'
import {
  buildCleanPlateErasePrompt,
  buildInSceneTextPrompt,
  evaluateInSceneTextGuardrail,
  IN_SCENE_FONT_STYLES,
  IN_SCENE_INK_COLORS,
  IN_SCENE_TEXT_MATERIALS,
  parseSmartImprintInput,
} from '../shared/layered-canvas.mjs'
import { unarchiveVersion, archiveIntermediateVersions, getEntryLifecycleState, splitClearableHistory } from '../shared/version-lifecycle.mjs'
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
      '精准分离主体并输出干净的透明背景 PNG，完整保留发丝、半透明材质与商品标识细节，四周保留适度安全留白。',
    systemGuardrail:
      '【底层保真红线】：严禁改变原始主体的材质、几何结构、文字、Logo、人物朝向、数量、颜色与比例；完整呈现主体轮廓，禁止擅自裁切或放大成局部特写。',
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
      '保持原图主体外观与品牌文字不变，置于高质感商业展台并匹配柔和自然主辅光影与真实接触投影，预留清爽排版留白区。',
    systemGuardrail:
      '【底层保真红线】：严格锁定原图主体的真实外形、包装结构、文字标识、配件数量与标准色值；完整显示主体，禁止无意裁切或杜撰虚假标识。',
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
      '自然清理标注选区内的瑕疵或杂物，顺延周围真实材质纹理与光影柔和过渡。',
    systemGuardrail:
      '【底层保真红线】：未选区域必须保持像素级稳定，严禁改变主体结构、品牌文字、Logo、色彩关系与整图取景构图。',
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
      '现代极简磨砂陶瓷香薰器皿与天然亚麻布陈设于温润洞石台面，午后柔和侧逆窗光，85mm 浅景深商业静物摄影，右侧预留干净负空间。',
    prompt:
      '现代极简磨砂陶瓷香薰器皿与天然亚麻布陈设于温润洞石台面，午后柔和侧逆窗光，85mm 浅景深商业静物摄影，右侧预留干净负空间。',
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

function refineSizeForImage(dimensions, model) {
  const next = getSuggestedSizeStateForImage(dimensions, model)
  if (next.value !== customSizeOptionValue) return next.value
  const { width, height } = normalizeCustomSizeDraft(next.customDraft, dimensions)
  return formatSizeValue(width, height)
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
    authHeader: profile?.authHeader || '',
    provider: profile?.provider || meta?.provider || 'azure-openai',
    baseUrl: profile?.baseUrl || meta?.baseUrl || '',
    apiKey: '',
    model: profile?.model || meta?.model || 'gpt-image-2.5-flare',
    capabilityModel: canonicalModel(profile?.model || meta?.model || 'gpt-image-2.5-flare') || (profile ? profile.capabilityModel : meta?.capabilityModel) || '',
    apiVersion:
      (profile?.apiVersion || meta?.apiVersion) &&
      (profile?.apiVersion || meta?.apiVersion) !== 'v1'
        ? profile?.apiVersion || meta?.apiVersion
        : '',
    extraParamsText:
      profile?.extraParams && Object.keys(profile.extraParams).length
        ? JSON.stringify(profile.extraParams, null, 2)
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
  const baseText = trimmedPrompt || getWorkflowDefaultPrompt(workflow, model, scene)
  if (meta.systemGuardrail && !baseText.includes('底层保真红线')) {
    return `${baseText}\n${meta.systemGuardrail}`
  }
  return baseText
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

function App({ resources, commerceAccess, industryRoute, openIndustry, product, headerTarget, renderAccountMenu, studioActions, usageControl, brandLogo = null, rateOverrides = {}, pricing = null, initialWorkspace = {}, templates = [], onTemplateCommand, projectId = '', projectName = '未命名项目', readOnly = false, onGenerationSettled, onWorkspaceChange, onCheckpoint, onBusyChange }) {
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
  const [visionOpen, setVisionOpen] = useState(false)
  const isSaas = product?.deployment === 'SaaS' || serverServiceMeta?.studioMode === 'saas'
  const canManageModels = !readOnly && serverServiceMeta?.canEdit === true && (!isSaas || product?.platform === true)
  const canSetVision = canManageModels && !serverServiceMeta.offline
  const personalConnection = !readOnly && serverServiceMeta?.canEdit === false && serverServiceMeta.allowSessionByok === true
  const showQuickModel = !isSaas && Boolean(canManageModels || personalConnection || serverServiceMeta?.localModelId || serverServiceMeta?.offline)
  const setupMessage = isSaas
    ? canManageModels ? '生成服务未配置，请在头像菜单中打开「生图模型设置」。' : '生成服务暂不可用，请联系管理员。'
    : '请先完成当前连接设置。'
  const [configDraft, setConfigDraft] = useState(createConfigDraft(null))
  const [settingsProfileId, setSettingsProfileId] = useState('')
  const [configBusy, setConfigBusy] = useState(false)
  const [probeBusy, setProbeBusy] = useState(false)
  const [configNotice, setConfigNotice] = useState('')
  const [didAutoOpenSettings, setDidAutoOpenSettings] = useState(false)
  const initialWorkflowValue = initialWorkspace.workflow ?? (initialWorkspace.batchFiles?.length ? 'redesign' : 'generate')
  const [workflow, setWorkflow] = useState(initialWorkflowValue)
  const [layeredPosterMode, setLayeredPosterMode] = useState(false)
  const [inSceneTextMode, setInSceneTextMode] = useState(false)
  const [inSceneTextDraft, setInSceneTextDraft] = useState({
    text: '',
    useLiteralRaw: false,
    materialId: 'silkscreen',
    fontStyleId: 'sans_minimal',
    inkColorId: 'auto_contrast',
  })
  const [refineDefaultIntent, setRefineDefaultIntent] = useState('inpaint')
  const [layersMap, setLayersMap] = useState(() => initialWorkspace.layersMap ?? {})
  const [spatialPinsMap, setSpatialPinsMap] = useState(() => initialWorkspace.spatialPinsMap ?? {})
  const [refineInstruction, setRefineInstruction] = useState('')
  const [peakConfirmState, setPeakConfirmState] = useState(null)
  const [mobilePane, setMobilePane] = useState('create')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth >= 768 && window.innerWidth <= 1080,
  )
  const [sidebarUserPinned, setSidebarUserPinned] = useState(false)
  const [lastGeneralRunKey, setLastGeneralRunKey] = useState(() => Object.keys(initialWorkspace.subjectRuns || {}).filter(key => key.startsWith('__run_')).at(-1) || '__general__')
  const [industryScene, setIndustryScene] = useState(() => initialWorkspace.industryScene ?? 'general')
  const [selectedPromptReference, setSelectedPromptReference] = useState(() => initialWorkspace.selectedPromptReference ?? '')
  const [processingScope, setProcessingScope] = useState(() => initialWorkspace.processingScope ?? 'whole')
  const [subjectRegionMap, setSubjectRegionMap] = useState(() => initialWorkspace.subjectRegionMap ?? {})
  const [subjectDetectionBusy, setSubjectDetectionBusy] = useState(false)
  const [subjectRuns, setSubjectRuns] = useState(() => initialWorkspace.subjectRuns ?? {})
  const [prompt, setPrompt] = useState(
    initialWorkspace.prompt ?? getWorkflowDefaultPrompt(initialWorkflowValue, null, initialWorkspace.industryScene ?? 'general'),
  )
  const [promptMode, setPromptMode] = useState(() => initialWorkspace.promptMode ?? 'standard')
  const [size, setSize] = useState(() => initialWorkspace.size ?? baseSizeOptions[0])
  const [customSizeDraft, setCustomSizeDraft] = useState(() => initialWorkspace.customSizeDraft ?? createCustomSizeDraft())
  const [quality, setQuality] = useState(() => initialWorkspace.quality ?? 'high')
  const [preferredCount, setResultCount] = useState(() => initialWorkspace.resultCount ?? 1)
  const resultCount = product?.batch ? preferredCount : 1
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
  const [approving, setApproving] = useState(false)
  const [exportBusy,setExportBusy] = useState(false)
  const [boards,setBoards]=useState(initialWorkspace.boards)
  const [assetLibrary,setAssetLibrary] = useState(initialWorkspace.assetLibrary)
  const [commerce,setCommerce] = useState(initialWorkspace.commerce)
  const [workflowPresets, setWorkflowPresets] = useState(initialWorkspace.workflowPresets)
  const [commerceBusy,setCommerceBusy] = useState(false)
  const [workflowDialog,setWorkflowDialog] = useState(null)
  const [focusedSubject,setFocusedSubject] = useState(null)
  const [queueState,setQueueState] = useState({paused:false,stopped:false})
  const queueControl = useRef(null)
  const runLock = useRef(false)
  const [completionNotice,setCompletionNotice] = useState(null)

  useEffect(() => {
    if (!completionNotice || completionNotice.tone !== 'ok') return undefined
    const t = setTimeout(() => setCompletionNotice(null), 4800)
    return () => clearTimeout(t)
  }, [completionNotice])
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
  const activePricing = serviceMeta?.localModelId ? { localModelId: serviceMeta.localModelId, billingSource: 'byom', retailRates: {}, ratesRevision: 0 }
    : pricing && sessionByokMeta ? { ...pricing, billingSource: 'byok' } : pricing
  const priceModel = { model: serviceMeta?.model, capabilityModel }
  const workflowMeta = getWorkflowMeta(workflow)
  const mode = workflowMeta.mode
  const sizeOptions = useMemo(() => getSizeOptionsForModel(capabilityModel), [capabilityModel])
  const connectionGroups = useMemo(() => groupConnections(serverServiceMeta?.canEdit ? serverServiceMeta.profiles : []), [serverServiceMeta])
  const selectedSettingsProfile = useMemo(
    () => serviceMeta?.profiles?.find(p => p.id === settingsProfileId),
    [serviceMeta, settingsProfileId],
  )
  const reuseSavedKey = Boolean(selectedSettingsProfile?.hasApiKey && endpointIdentity(configDraft)?.key &&
    endpointIdentity(configDraft).key === endpointIdentity(selectedSettingsProfile)?.key)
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
    schemaVersion: 1, boards, assetLibrary, commerce, workflowPresets, trash, delivery, exportPreferences,
    workflow, industryScene, selectedPromptReference, processingScope, subjectRegionMap, subjectRuns, promptMode, size, customSizeDraft, quality, resultCount: preferredCount, background, activeWorkspaceTab, batchFiles, selectedMap, referenceMap, maskMap, feedbackMap, layersMap, spatialPinsMap, activeImageId, activeResultId, activeOriginalInputId, maskEnabled, brushSize, historyPage, historyPageSize, prompt, history, connection, taskStatus
  }), [boards, assetLibrary, commerce, workflowPresets, trash, delivery, exportPreferences, workflow, industryScene, selectedPromptReference, processingScope, subjectRegionMap, subjectRuns, promptMode, size, customSizeDraft, quality, preferredCount, background, activeWorkspaceTab, batchFiles, selectedMap, referenceMap, maskMap, feedbackMap, layersMap, spatialPinsMap, activeImageId, activeResultId, activeOriginalInputId, maskEnabled, brushSize, historyPage, historyPageSize, prompt, history, connection, taskStatus])
  const durableWorkspaceDeps = useMemo(() => ({
    boards, assetLibrary, commerce, workflowPresets, trash, delivery, exportPreferences, workflow, industryScene, selectedPromptReference, processingScope,
    subjectRegionMap, subjectRuns, promptMode, size, customSizeDraft, quality, resultCount, background,
    batchFiles, selectedMap, referenceMap, maskMap, feedbackMap, layersMap, spatialPinsMap,
    activeImageId, activeResultId, maskEnabled, prompt, history, connection, taskStatus,
  }), [boards, assetLibrary, commerce, workflowPresets, trash, delivery, exportPreferences, workflow, industryScene, selectedPromptReference, processingScope, subjectRegionMap, subjectRuns, promptMode, size, customSizeDraft, quality, resultCount, background, batchFiles, selectedMap, referenceMap, maskMap, feedbackMap, layersMap, spatialPinsMap, activeImageId, activeResultId, maskEnabled, prompt, history, connection, taskStatus])
  const prevDurableRef = useRef(durableWorkspaceDeps)
  snapshotRef.current = workspaceSnapshot
  useEffect(() => {
    const isDurableChange = prevDurableRef.current !== durableWorkspaceDeps
    prevDurableRef.current = durableWorkspaceDeps
    onWorkspaceChange?.(workspaceSnapshot, { silent: !isDurableChange })
  }, [workspaceSnapshot, durableWorkspaceDeps, onWorkspaceChange])
  const arenaOpen = Boolean(product?.compare && workflowDialog === 'arena')
  useEffect(() => { onBusyChange?.(arenaOpen || commerceBusy || isRunning || subjectDetectionBusy || assetBusy || exportBusy || approving) }, [arenaOpen, commerceBusy, isRunning, subjectDetectionBusy, assetBusy, exportBusy, approving, onBusyChange])

  const taskPanel = useRef(null)
  useImperativeHandle(studioActions, () => ({
    home() {
      setActiveWorkspaceTab('compare')
      setMobilePane('create')
      if (sidebarCollapsed) {
        setSidebarUserPinned(true)
        setSidebarCollapsed(false)
      }
      requestAnimationFrame(() => taskPanel.current?.querySelector('.prompt-field textarea')?.focus())
    },
  }), [sidebarCollapsed])

  // Adaptive Web App layout: auto-collapse left sidebar in Refine/History mode or compact desktop windows,
  // auto-expand when returning to Compare mode on standard wide screens, plus Cmd/Ctrl+B manual toggle.
  useEffect(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1440
    if (w < 768) {
      setSidebarCollapsed(false)
      return
    }
    if (sidebarUserPinned) return
    if (activeWorkspaceTab === 'refine' || w <= 1080) {
      setSidebarCollapsed(true)
    } else if (activeWorkspaceTab === 'compare') {
      setSidebarCollapsed(false)
    }
  }, [activeWorkspaceTab, sidebarUserPinned])

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth
      if (w < 768) {
        setSidebarCollapsed(false)
        return
      }
      if (sidebarUserPinned) return
      if (w <= 1080) setSidebarCollapsed(true)
      else if (w > 1140 && activeWorkspaceTab === 'compare') setSidebarCollapsed(false)
    }
    const onKey = (e) => {
      if (window.innerWidth < 768) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setSidebarUserPinned(true)
        setSidebarCollapsed((v) => !v)
      }
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('keydown', onKey)
    }
  }, [activeWorkspaceTab, sidebarUserPinned])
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
    const onModelChanged = () => {
      clearSessionByokConnection()
      setSessionByokMeta(null)
      loadMeta()
    }
    window.addEventListener('studio:model-changed', onModelChanged)
    const onUnlocked = () => {
      setRequestError('')
      loadMeta()
    }
    window.addEventListener('studio:access-unlocked', onUnlocked)
    return () => {
      ignore = true
      window.removeEventListener('studio:model-changed', onModelChanged)
      window.removeEventListener('studio:access-unlocked', onUnlocked)
    }
  }, [])

  useEffect(() => {
    if (isSaas || !canManageModels || industryRoute || serviceMeta?.offline || !serviceMeta?.requiresSetup || didAutoOpenSettings) {
      return
    }
    setConfigNotice('可配置云端模型，也可关闭此窗口，前往右上角头像 → 服务管理中心设置本机模型。')
    setSettingsProfileId(serviceMeta.activeProfileId || '')
    setConfigDraft(createConfigDraft(serviceMeta, serviceMeta.activeProfileId))
    setSettingsOpen(true)
    setDidAutoOpenSettings(true)
  }, [didAutoOpenSettings, serviceMeta, isSaas, canManageModels, industryRoute])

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
    if (workflow === 'generate') {
      setWorkflow('redesign')
      setBackground(getWorkflowDefaultBackground('redesign', capabilityModel))
    }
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
    if (workflow === 'generate') {
      setWorkflow('redesign')
      setBackground(getWorkflowDefaultBackground('redesign', capabilityModel))
    }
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

  const addDeployment = source => {
    setSessionByokMode(false)
    setSettingsProfileId(source.id)
    setConfigDraft({ ...createConfigDraft(serverServiceMeta, source.id), addDeployment:true,
      profileName: '', model:'', capabilityModel:'', extraParamsText:'' })
    setConfigNotice('添加同端点模型：沿用当前连接的地址和密钥，不覆盖原模型。请填写已部署的名称。')
    setSettingsOpen(true)
  }

  const handleCreateProfileDraft = () => {
    setSessionByokMode(serverServiceMeta?.canEdit === false)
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
    setConfigNotice('正在创建新的连接环境。新端点请单独填写密钥。')
  }

  const handleConfigTest = async () => {
    setProbeBusy(true)
    setConfigNotice('')
    try {
      const parsedExtra = configDraft.extraParamsText?.trim()
        ? JSON.parse(configDraft.extraParamsText)
        : {}
      const response = await apiFetch('/api/config/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...configDraft, extraParams: parsedExtra }),
      })
      const payload = await response.json()
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || '连接探测未通过')
      }
      setConfigNotice(`✓ 端点连接成功（${payload.latencyMs} ms）。仅检查服务连通性，未验证所选模型能否出图。`)
    } catch (error) {
      setConfigNotice(error.message || '连接探测失败')
    } finally {
      setProbeBusy(false)
    }
  }

  const handleConfigSave = async (options = {}) => {
    setConfigBusy(true)
    setConfigNotice('')
    setRequestError('')
    try {
      if (!configDraft.model.trim()) throw new Error('请填写模型或部署名称')
      const parsedExtraParams = configDraft.extraParamsText?.trim()
        ? JSON.parse(configDraft.extraParamsText)
        : {}
      if (sessionByokMode || serverServiceMeta?.canEdit === false) {
        const summary = setSessionByokConnection({ ...configDraft, extraParams: parsedExtraParams })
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
          extraParams: parsedExtraParams,
          profileName: configDraft.profileName.trim() || configDraft.model.trim(),
          saveAsNew: Boolean(configDraft.addDeployment || options.saveAsNew),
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
      setConfigNotice('连接设置已保存。')
      onGenerationSettled?.()
      setSettingsOpen(false)
      setGlobalStatus('连接设置已更新')
    } catch (error) {
      setConfigNotice(error.message || '连接设置保存失败')
    } finally {
      setConfigBusy(false)
    }
  }

  const handleProfileActivate = async (profileId = settingsProfileId) => {
    if (isRunning || configBusy || !profileId || (profileId === serverServiceMeta?.activeProfileId && !sessionByokMeta)) {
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
          profileId,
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
      setGlobalStatus(`已切换至 ${payload.model}`)
      onGenerationSettled?.()
    } catch (error) {
      if (settingsOpen) setConfigNotice(error.message || '环境切换失败')
      else setRequestError(error.message || '模型切换失败，仍使用原连接')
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
    const attemptId = options.attemptId || crypto.randomUUID()
    const fusionMode = options.fusionMode || (shouldUseMask ? 'pixel-lock' : 'model-full')
    await options.onStage?.('请求处理中')
    let payload
    try {
      if (serviceMeta?.localModelId) throw new Error('自有推理当前仅支持文生图。')
      payload = await executeCloudflareSafeImageJob('edit', {
        projectId, idempotencyKey: attemptId,
        ...requestQuote(activePricing, { ...priceModel, size: chosenSize, quality, n: requestedCount }),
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
      }, { onStage: options.onStage })
    } catch (editErr) {
      if (!options.skipBatchFileUpdate) updateItemStatus(item.id, '失败')
      throw editErr
    } finally {
      onGenerationSettled?.()
    }

    try { await options.onStage?.('保存结果') } catch { /* Keep the delivered pixels for the final checkpoint. */ }
    const resultCreatedAt = new Date()
    const batchId = options.batchId || crypto.randomUUID()
    const response = await prepareHistoryResults(payload, requestedCount, async (generated, index) => {
      const generatedSource = generated?.dataUrl || generated?.url
      if (!generatedSource) {
        throw new Error('服务返回中未包含图片结果')
      }

      const outputDataUrl =
        fusionMode === 'pixel-lock' && shouldUseMask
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
        attemptId, subjectNumber: options.subjectNumber || null, subjectName: options.subjectName || '',
        parameters: {connection:connectionFromService(serviceMeta),model:serviceMeta?.model,capabilityModel,size:chosenSize,quality,n:requestedCount,background:backgroundValue,promptMode:promptModeValue,fusionMode,industryScene},
        batchId,
        taskGroupId,
        batchIndex: options.subjectIndex || index + 1,
        batchCount: options.subjectCount || 1,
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
    }).catch(error => {
      if (!options.skipBatchFileUpdate) updateItemStatus(item.id, '失败')
      throw error
    })
    const { results, receipt } = response

    setHistory((current) => limitHistoryEntries([...results, ...current]))
    setActiveResultId(results[0]?.id ?? null)
    if (!options.skipBatchFileUpdate) {
      setBatchFiles((current) =>
        current.map((entry) =>
          entry.id === item.id
            ? {
                ...entry,
                status: receipt.partial ? '部分完成' : '已完成',
                updatedAt: resultCreatedAt,
              }
            : entry,
        ),
      )
    }
    if (options.initialLayers?.length && results[0]?.id) {
      setLayersMap((curr) => ({ ...curr, [results[0].id]: options.initialLayers }))
    }
    return response
  }

  const runGenerate = async (onStage, attemptId = crypto.randomUUID()) => {
    let effectivePrompt = composePrompt(workflow, prompt, promptMode, capabilityModel, industryScene)
    let plannedLayers = null
    if (layeredPosterMode) {
      const planRes = await apiFetch('/api/layers/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, size: resolvedSizeValue, industryScene, brandName: brandLogo?.brandName || projectName }),
      }).catch(() => null)
      if (planRes?.ok) {
        const planData = await planRes.json()
        if (planData.cleanBackgroundPrompt) effectivePrompt = planData.cleanBackgroundPrompt
        if (Array.isArray(planData.layers)) plannedLayers = planData.layers
      }
    } else if (inSceneTextMode && inSceneTextDraft.text.trim()) {
      effectivePrompt = buildInSceneTextPrompt({
        basePrompt: effectivePrompt,
        targetText: inSceneTextDraft.text.trim(),
        useLiteralRaw: inSceneTextDraft.useLiteralRaw,
        materialId: inSceneTextDraft.materialId,
        fontStyleId: inSceneTextDraft.fontStyleId,
        inkColorId: inSceneTextDraft.inkColorId,
        mode: 'generate',
      })
    }

    await onStage?.('请求处理中')
    const payload = await executeCloudflareSafeImageJob('generate', {
      localModelId: serviceMeta?.localModelId,
      projectId, idempotencyKey: attemptId,
      ...requestQuote(activePricing, { ...priceModel, size: resolvedSizeValue, quality, n: resultCount }),
      prompt: effectivePrompt,
      size: resolvedSizeValue,
      quality,
      n: resultCount,
      background: normalizedBackground,
    }, { onStage }).finally(() => onGenerationSettled?.())

    try { await onStage?.('保存结果') } catch { /* Keep the delivered pixels for the final checkpoint. */ }
    const createdAt = new Date()
    const batchId = crypto.randomUUID()
    const response = await prepareHistoryResults(payload, resultCount, async (image, index) => {
      const afterUrl = await sourceToDataUrl(image.dataUrl || image.url)
      const dimensions = await getImageDimensions(afterUrl)
      return {
        id: crypto.randomUUID(), attemptId, batchId, taskGroupId: batchId,
        type: 'generate', workflow, prompt: effectivePrompt, createdAt, afterUrl, ...dimensions,
        parameters: {connection:connectionFromService(serviceMeta),model:serviceMeta?.model,capabilityModel,size:resolvedSizeValue,quality,n:resultCount,background:normalizedBackground,promptMode,layeredPosterMode,industryScene},
        filename: buildHistoryFilename('text-to-image', workflow, createdAt, index + 1),
        revisedPrompt: image.revisedPrompt || '',
        background: normalizedBackground || 'auto',
      }
    })
    const created = response.results

    if (plannedLayers?.length) {
      setLayersMap((curr) => {
        const next = { ...curr }
        created.forEach((entry) => { next[entry.id] = plannedLayers.map((l) => ({ ...l, id: `${l.id}_${entry.id.slice(0, 4)}` })) })
        return next
      })
    }

    addHistoryEntries(created)
    setActiveResultId(created[0]?.id ?? null)
    return response
  }

  const usesLocalCrop = (region) => workflow === 'cutout' && activeSubjectState.hasAlpha &&
    normalizedBackground === 'transparent' && supportsTransparentBackground(capabilityModel) && !region.instruction?.trim()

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
        if (usesLocalCrop(region)) {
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
          return response
        }
      },
    })
    const failures = Object.values(outcomes).filter((result) => ['failed', 'interrupted'].includes(result.status))
    const completed = Object.values(outcomes).filter(result=>result.status==='succeeded').length
    const stopped = Object.values(outcomes).filter(result=>result.status==='stopped').length
    const finalRuns={...subjectRunsRef.current,[runKey]:{...subjectRunsRef.current[runKey],finishedAt:Date.now()}}
    subjectRunsRef.current=finalRuns;setSubjectRuns(finalRuns)
    await checkpoint({subjectRuns:finalRuns})
    if (failures.length) {
      setRequestError(failures.some(x => x.status === 'interrupted') ? '请先在「系统 → 云端任务」核对中断项，不要重复提交。' : `主体 ${failures.map((result) => result.label).join('、')} 处理失败。可点击“仅选择失败主体”后再次开始；展开“查看失败原因”了解详情。`)
    }
    return { completed, failed: failures.length, stopped, charges: confirmedCharges(outcomes) }
  }

  const makeRunQueueUpdater = (runKey) => async ({outcomes,...progress}) => {
    const next={...subjectRunsRef.current,[runKey]:{outcomes,progress,finishedAt:progress.running===0 && progress.completed+progress.failed+progress.stopped===progress.total?Date.now():null}}
    subjectRunsRef.current=next;setSubjectRuns(next)
    await checkpoint({subjectRuns:next,taskStatus:'running'})
  }
  const updateGeneralQueue = makeRunQueueUpdater('__general__')

  const preservedSizes = useMemo(() => shouldUsePerItemPreservedCutoutSize
    ? new Map(runnableItems.map(item => [item.id, getPreservedSizeValueForItem(item)]))
    : null, [shouldUsePerItemPreservedCutoutSize, runnableItems])
  const estimateRun = regions => {
    const base = { ...priceModel, size: resolvedSizeValue, quality }
    const requests = mode === 'generate'
      ? [{ ...base, n: resultCount }]
      : isMultiSubjectScope
        ? regions.filter(region => !usesLocalCrop(region)).map(() => ({ ...base, n: 1 }))
        : runnableItems.map(item => ({
            ...base, size: preservedSizes?.get(item.id) || resolvedSizeValue, n: workflow === 'redesign' ? resultCount : 1,
          }))
    return estimateGeneration(activePricing, requests, rateOverrides)
  }
  const visibleEstimate = estimateRun(selectedSubjectRegions)
  const handleRun = async (subjectIds = null, approved = null) => {
    if(runLock.current || isRunning || readOnly)return
    const regionsToRun=Array.isArray(subjectIds)?activeSubjectState.regions.filter(region=>subjectIds.includes(region.id)):selectedSubjectRegions
    if (configBusy || !serviceMeta || serviceMeta.requiresSetup) { setRequestError(setupMessage); return }
    if (outputValidationError) { setRequestError(outputValidationError); return }

    const runCount = mode === 'generate' ? resultCount : isMultiSubjectScope ? regionsToRun.length : runnableItems.length * (workflow === 'redesign' ? resultCount : 1)
    if (!product?.batch && runCount > 1) {
      setRequestError('当前版本一次可处理一张图片，请只选一项，或在服务管理中心导入专业授权。')
      return
    }
    const estimate = estimateRun(regionsToRun)
    if (!estimate) {
      onGenerationSettled?.()
      setRequestError('尚未获取报价，已刷新。请核对算力后再提交。')
      return
    }
    // A pending confirmation cannot silently authorize a rate increase.
    if (approved && (estimate.max > approved.max || estimate.singlePeakMicros > approved.singlePeakMicros)) {
      setRequestError('算力报价已变更，请核对最新价格后重新提交。')
      return
    }
    if (!approved && activePricing?.billingSource !== 'byok' && estimate.singlePeakMicros >= 450_000) {
      setPeakConfirmState({ estimate, subjectIds })
      return
    }

    const currentRunKey = `__run_${Date.now().toString(36)}`
    setLastGeneralRunKey(currentRunKey)
    const updateCurrentRunQueue = makeRunQueueUpdater(currentRunKey)

    runLock.current=true
    setQueueState({paused:false,stopped:false});queueControl.current=createQueueControl(setQueueState)
    setCompletionNotice(null)
    onBusyChange?.(true)
    setTaskStatus('running')
    setIsRunning(true)
    setRequestError('')
    let finalNotice = null
    try {
      await checkpoint({ taskStatus: 'running' })
      if (mode === 'generate') {
        setGlobalStatus('正在生成新图')
        const results = await runSubjectTasks({
          regions: [{ id: crypto.randomUUID(), label: '文生图' }],
          control: queueControl.current, onUpdate: updateCurrentRunQueue,
          processSubject: (_, index, onStage, attemptId) => runGenerate(onStage, attemptId),
        })
        const [task] = Object.values(results)
        if (['failed', 'interrupted'].includes(task.status)) throw new Error(task.error)
        if (task.status === 'stopped') {
          finalNotice = { tone: 'warn', text: '已停止本次生成任务' }
          setGlobalStatus('已停止')
          return
        }
        const { receipt } = task
        const text = `${receipt.partial ? '部分完成' : '✓ 生成成功'} · ${describeDelivery(receipt)}`
        setGlobalStatus(text)
        finalNotice = { tone: receipt.partial ? 'warn' : 'ok', text }
        setMobilePane('stage')
        return
      }

      if (isMultiSubjectScope) {
        setGlobalStatus(`准备处理 ${selectedSubjectRegions.length} 个主体`)
        const { completed, failed, stopped, charges } = await runMultiSubjectTask(regionsToRun)
        setGlobalStatus(`多主体处理完成 ${completed}/${regionsToRun.length}${failed ? ` · 失败 ${failed}` : ''}${stopped ? ` · 已停止 ${stopped}` : ''}`)
        if (failed === 0 && stopped === 0) {
          finalNotice = { tone: 'ok', text: `✓ 全部 ${completed} 个主体处理成功` }
        } else if (completed > 0) {
          finalNotice = { tone: 'warn', text: `部分完成：成功 ${completed} 个${failed ? ` · 失败 ${failed} 个` : ''}${stopped ? ` · 已停止 ${stopped} 个` : ''}` }
        } else if (failed > 0) {
          finalNotice = { tone: 'error', text: `处理失败：共 ${failed} 个主体未成功` }
        } else {
          finalNotice = { tone: 'warn', text: '已停止处理任务' }
        }
        finalNotice.text += charges
        setMobilePane('stage')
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
      const wholeOutcomes=await runSubjectTasks({
        regions:runnableItems.map(item=>({...item,label:item.name})),concurrency:2,control:queueControl.current,onUpdate:updateCurrentRunQueue,
        processSubject:(item,index,onStage,attemptId)=>runSingleEdit(item,{attemptId,taskGroupId,onStage,usePerItemPreservedSize:shouldUsePerItemPreservedCutoutSize,
          additionalReferenceImages:workflow==='redesign' && referenceItems.length?referenceItems.map(reference=>({url:reference.preview,name:reference.name,type:reference.type})):undefined})
      })
      const wholeFailures=Object.values(wholeOutcomes).filter(item=>['failed','interrupted'].includes(item.status))
      const wholeStopped=Object.values(wholeOutcomes).filter(item=>item.status==='stopped').length
      if(wholeFailures.length)setRequestError(wholeFailures.map(item=>`${item.label}：${item.error}`).join('\n'))
      const wholeCompleted=Object.values(wholeOutcomes).filter(item=>item.status==='succeeded').length
      const single = runnableItems.length === 1 ? Object.values(wholeOutcomes)[0]?.receipt : null
      setGlobalStatus(`已完成 ${wholeCompleted}/${runnableItems.length} 张图片${wholeFailures.length?` · 失败 ${wholeFailures.length}`:''}`)
      if (single) {
        const text = `${single.partial ? '部分完成' : '✓ 图片处理成功'} · ${describeDelivery(single)}`
        setGlobalStatus(text)
        finalNotice = { tone: single.partial ? 'warn' : 'ok', text }
      } else if (wholeFailures.length === 0 && wholeStopped === 0) {
        finalNotice = {
          tone: 'ok',
          text: wholeCompleted > 1 ? `✓ 处理成功（已完成 ${wholeCompleted} 张）` : '✓ 图片处理成功',
        }
      } else if (wholeCompleted > 0) {
        finalNotice = {
          tone: 'warn',
          text: `部分完成：成功 ${wholeCompleted} 张${wholeFailures.length ? ` · 失败 ${wholeFailures.length} 张` : ''}${wholeStopped ? ` · 已停止 ${wholeStopped} 张` : ''}`,
        }
      } else if (wholeFailures.length > 0) {
        finalNotice = {
          tone: 'error',
          text: `处理失败：${wholeFailures[0].error || '请检查连接配置后重试'}`,
        }
      } else {
        finalNotice = { tone: 'warn', text: '已停止本次任务' }
      }
      if (!single) finalNotice.text += confirmedCharges(wholeOutcomes)
    } catch (error) {
      setRequestError(error.message)
      setGlobalStatus('执行失败')
      finalNotice = { tone: 'error', text: `执行失败：${error.message || '请求未成功'}` }
    } finally {
      if (finalNotice) setCompletionNotice(finalNotice)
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

  const handleDownloadSelected = async ({ format = 'original', includeLayers = true, item } = {}) => {
    const current = item || getCurrentDownloadItem()
    if (!current?.afterUrl) {
      return
    }
    try {
      setDownloadBusy(true)
      assertDeliverable(current)
      const source = includeLayers ? resultSource(current) : baseSource(current)
      const activeLayers = includeLayers ? artworkLayers(current, layersMap) : []
      const hasVisibleLayers = activeLayers.some((l) => l && l.visible !== false && String(l.text || '').trim())
      if (!hasVisibleLayers && format === 'original' && source.startsWith('data:image/png;base64,')) {
        await downloadBinaryFile(source, `${(current.filename || 'studio').replace(/\.[^.]+$/, '')}.png`)
      } else {
        const rendered = await renderDelivery(
          source,
          { enabled: false },
          { overlayLayers: activeLayers, format: format === 'original' ? 'png' : format, quality: 92 },
        )
        const ext = format === 'webp' ? 'webp' : format === 'jpeg' ? 'jpg' : 'png'
        const baseName = String(current.filename || `studio-${Date.now()}.png`).replace(/\.[^.]+$/, '')
        await downloadBinaryFile(rendered.blob, `${baseName}${hasVisibleLayers ? '-排版成片' : ''}.${ext}`)
      }
    } catch (error) {
      setRequestError(error.message || '当前结果下载失败')
    } finally {
      window.setTimeout(() => setDownloadBusy(false), 250)
    }
  }

  const handleCopyCurrentArtwork = async () => {
    const current = getCurrentDownloadItem()
    if (!current?.afterUrl) return
    try {
      setDownloadBusy(true)
      assertDeliverable(current)
      const activeLayers = artworkLayers(current, layersMap)
      const rendered = await renderDelivery(
        resultSource(current),
        { enabled: false },
        { overlayLayers: activeLayers, format: 'png' },
      )
      const copied = await copyImageBlobSafely(rendered.blob)
      if (!copied.ok) {
        setCompletionNotice({ tone: 'error', text: copied.error })
        return
      }
      setCompletionNotice({ tone: 'ok', text: '✓ 已复制高清成片到剪贴板，可直接粘贴至微信、飞书、Figma 或 PPT' })
    } catch (error) {
      setCompletionNotice({ tone: 'error', text: error.message || '复制图片未成功' })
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
      const used = new Set()
      for (const [index, item] of list.entries()) {
        assertDeliverable(item)
        const filename = exportName('{名称}', item, projectName, index, used, 'png')
        const layers = artworkLayers(item, layersMap)
        const rendered = await renderDelivery(resultSource(item), {}, { overlayLayers: layers, format: item.finalSnapshot ? 'original' : 'png' })
        resultFolder.file(filename, rendered.blob)
        if (item.beforeUrl && sourceFolder) {
          sourceFolder.file(`source-${filename}`, (await renderDelivery(item.beforeUrl, {}, { format: 'png' })).blob)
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
          filename, approvedAt: item.finalSnapshot?.createdAt, compositedTextLayers: visibleLayers(item.finalSnapshot?.layers || layers).length,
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
    if(settings.background==='transparent' && !supportsTransparentBackground(capabilityModel)){setRequestError('暂不支持透明背景，请选择其他模板或修改模板背景。');return}
    const recipe=recipeSettings(settings)
    if(!getModelCapabilities(capabilityModel).qualities.includes(recipe.quality)){setRequestError('暂不支持此质量档位，请选择其他模板或调整模板质量。');return}
    const recipeSize=recipe.size==='__custom__'?`${recipe.customSizeDraft?.width}x${recipe.customSizeDraft?.height}`:recipe.size
    const error=validateSize(capabilityModel,recipeSize)
    if(error){setRequestError(`模板尺寸不可用：${error}`);return}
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

  const handleToggleStarResult = async (id) => {
    if (isRunning || readOnly || approving) return
    const item = historyRef.current.find(x => x.id === id)
    if (!item) return
    setApproving(true); onBusyChange?.(true)
    try {
      const approved = await toggleApproval(item, layersMap)
      if (historyRef.current.find(x => x.id === id) !== item) throw new Error('版本已变化，请重新定稿。')
      setHistory(curr => curr.map(x => x.id === id ? approved : x))
      await checkpoint({})
      setGlobalStatus(approved.starred ? '定稿已保存 · 按快照交付' : '已恢复可编辑版本')
    } catch (error) { setRequestError(error.message) }
    finally { setApproving(false) }
  }
  const handleArchiveIntermediates = () => {
    if (isRunning || readOnly) return
    const { entries: nextEntries, archivedCount } = archiveIntermediateVersions(historyRef.current, {}, [activeResultId])
    if (!archivedCount) {
      setGlobalStatus('没有需要归档的中间探索版本（星标与各组最新头版本已自动保留）')
      return
    }
    setHistory(nextEntries)
    setGlobalStatus(`已无损归档 ${archivedCount} 个中间过程版本`)
  }
  const handleSyncArenaBatch = async ({
    batchId,
    prompt: arenaPrompt,
    usedInputImage = false,
    results: arenaResults = [],
    scoresMap = {},
    winnerSlotId = '',
    primarySlotId = '',
    focusOnStage = false,
  }) => {
    const succeeded = arenaResults.filter((r) => r.status === 'succeeded' && r.image?.dataUrl)
    if (!succeeded.length || !batchId) return

    const computeSlotTotal = (sid) => {
      const s = scoresMap?.[sid]
      if (!s) return null
      return (s.adherence || 0) + (s.aesthetics || 0) + (s.details || 0)
    }

    const existingBatch = historyRef.current.filter((item) => item.batchId === batchId)
    if (!existingBatch.length) {
      const now = new Date()
      const prepared = await Promise.allSettled(
        succeeded.map(async (item, idx) => {
          const sid = item.slotId || `${item.profileId}_${idx}`
          const dims = item.image.width && item.image.height ? item.image : await getImageDimensions(item.image.dataUrl)
          const totalScore = computeSlotTotal(sid)
          const isWinner = Boolean(winnerSlotId && sid === winnerSlotId)
          return {
            id: crypto.randomUUID(),
            arenaSlotId: sid,
            jobId: item.jobId || '',
            batchId,
            taskGroupId: batchId,
            batchIndex: idx + 1,
            batchCount: succeeded.length,
            type: usedInputImage && activeItem ? 'edit' : 'generate',
            workflow,
            prompt: arenaPrompt,
            createdAt: now,
            beforeUrl: usedInputImage && activeItem?.preview ? activeItem.preview : '',
            afterUrl: item.image.dataUrl,
            starred: isWinner,
            finalSnapshot: isWinner ? { version: 1, afterUrl: item.image.dataUrl, layers: [], createdAt: now.toISOString() } : undefined,
            versionName: `${item.model}${totalScore !== null ? ` · ${totalScore}/15分` : ''}`,
            parameters: {
              model: item.model,
              profileName: item.profileName,
              size: item.size || '1024x1024',
              source: 'compare-arena',
              latencyMs: item.latencyMs || 0,
              costMicros: item.cost?.micros || 0,
              credits: item.cost?.credits || 0,
              rubricScores: scoresMap?.[sid] || null,
              totalScore,
              isArenaWinner: isWinner,
            },
            filename: buildHistoryFilename(item.model || 'arena-candidate', workflow, now, idx + 1),
            width: dims.width,
            height: dims.height,
          }
        }),
      )
      const createdEntries = prepared.filter(entry => entry.status === 'fulfilled').map(entry => entry.value)
      if (createdEntries.length) addHistoryEntries(createdEntries)
      if (createdEntries.length !== succeeded.length) {
        setRequestError(`对比结果已交付 ${succeeded.length} 张，本机仅保存 ${createdEntries.length} 张，请核对原任务。`)
      }
      if (focusOnStage) {
        const chosen = createdEntries.find((e) => e.arenaSlotId === (primarySlotId || winnerSlotId)) || createdEntries[0]
        if (chosen) {
          setActiveResultId(chosen.id)
          setActiveWorkspaceTab('compare')
          setGlobalStatus(`已选为主图（同组 ${createdEntries.length} 张对比方案均已保留在历史与左右切换中）`)
        }
      }
      return
    }

    // Update scores & starred winner in-place across the existing Arena batch without duplicating entries!
    let targetFocusId = ''
    setHistory((current) =>
      current.map((entry) => {
        if (entry.batchId !== batchId) return entry
        const sid = entry.arenaSlotId
        const totalScore = computeSlotTotal(sid)
        const isWinner = winnerSlotId ? sid === winnerSlotId : Boolean(entry.starred)
        if (primarySlotId && sid === primarySlotId) targetFocusId = entry.id
        else if (!primarySlotId && isWinner && !targetFocusId) targetFocusId = entry.id
        return {
          ...entry,
          starred: isWinner,
          finalSnapshot: isWinner ? entry.finalSnapshot || { version: 1, afterUrl: entry.afterUrl, layers: [], createdAt: new Date().toISOString() } : undefined,
          versionName: `${entry.parameters?.model || '对比候选'}${totalScore !== null ? ` · ${totalScore}/15分` : ''}`,
          parameters: {
            ...(entry.parameters || {}),
            rubricScores: scoresMap?.[sid] || entry.parameters?.rubricScores || null,
            totalScore: totalScore !== null ? totalScore : (entry.parameters?.totalScore ?? null),
            isArenaWinner: isWinner,
          },
        }
      }),
    )

    if (focusOnStage) {
      const resolvedId = targetFocusId || existingBatch.find((e) => e.arenaSlotId === primarySlotId)?.id || existingBatch[0]?.id
      if (resolvedId) {
        setActiveResultId(resolvedId)
        setActiveWorkspaceTab('compare')
        setGlobalStatus(`已选为主图（同组 ${existingBatch.length} 张对比方案均可在画布切换或历史中复用）`)
      }
    }
  }

  const handleAdoptArenaWinner = async ({ dataUrl, prompt: arenaPrompt, model: arenaModel, profileName: arenaProfile, size: arenaSize }) => {
    const dims = await getImageDimensions(dataUrl)
    const entry = {
      id: crypto.randomUUID(),
      batchId: crypto.randomUUID(),
      taskGroupId: crypto.randomUUID(),
      batchIndex: 1,
      batchCount: 1,
      type: activeItem ? 'edit' : 'generate',
      workflow,
      prompt: arenaPrompt,
      createdAt: new Date(),
      beforeUrl: activeItem?.preview || '',
      afterUrl: dataUrl,
      starred: true,
      parameters: { model: arenaModel, profileName: arenaProfile, size: arenaSize || '1024x1024', source: 'compare-arena', isArenaWinner: true },
      filename: buildHistoryFilename(arenaModel || 'arena-winner', workflow, new Date(), 1),
      width: dims.width,
      height: dims.height,
    }
    addHistoryEntries([entry])
    setActiveResultId(entry.id)
    setActiveWorkspaceTab('compare')
    setGlobalStatus(`已采用对比胜出方案（${arenaProfile} · ${arenaModel}）`)
  }
  const trashResult = (id) => {
    if(isRunning || readOnly)return
    const item=historyRef.current.find(entry=>entry.id===id)
    if(!item || getEntryLifecycleState(item)==='starred')return
    setTrash(current=>[{...item,deletedAt:new Date().toISOString()},...current])
    setHistory(current=>current.filter(entry=>entry.id!==id))
  }
  const restoreResult = (id) => {
    if(isRunning || readOnly)return
    const item=trash.find(entry=>entry.id===id)
    if(!item)return
    if(!historyRef.current.some(entry=>entry.id===id))setHistory(current=>[...current,{...item,deletedAt:undefined}].sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt)))
    setTrash(current=>current.filter(entry=>entry.id!==id))
  }
  const handleClearHistory = async () => {
    setHistoryBusy(true)
    try {
      const { starredKeep, movedToTrash } = splitClearableHistory(historyRef.current)
      setTrash(current=>[...movedToTrash,...current])
      setHistory(starredKeep)
      setActiveResultId(starredKeep[0]?.id ?? null)
      setGlobalStatus(starredKeep.length ? `普通历史已移入最近删除，已保护保留 ${starredKeep.length} 张星标定稿` : '历史已移入最近删除，可在版本面板恢复')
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
    if (isRunning || readOnly || approving) return
    setHistoryBusy(true)
    try {
      const {starredKeep,movedToTrash}=splitClearableHistory(historyRef.current.filter(item=>getHistoryGroupKey(item)===groupId))
      const removed=new Set(movedToTrash.map(item=>item.id))
      if(removed.size){
        const next=historyRef.current.filter(item=>!removed.has(item.id))
        setTrash(current=>[...movedToTrash,...current])
        setHistory(next)
        if(removed.has(activeResultId))setActiveResultId(next[0]?.id??null)
      }
      setGlobalStatus(`已移入最近删除 ${removed.size} 张${starredKeep.length?`，保留 ${starredKeep.length} 张星标定稿`:''}`)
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

  const refineInput = activeHistory?.afterUrl ? activeHistory : activeItem
  const refinePreviewSize = useMemo(() => activeWorkspaceTab === 'refine' && refineInput?.width && refineInput?.height
    ? refineSizeForImage({ width: refineInput.width, height: refineInput.height }, capabilityModel)
    : '', [activeWorkspaceTab, refineInput?.width, refineInput?.height, capabilityModel])
  const refineEstimate = size => estimateGeneration(activePricing, [{ ...priceModel, size, quality, n: 1 }], rateOverrides)

  const handleRefineFromResult = async (options = {}) => {
    if (runLock.current || isRunning || readOnly) return
    const targetSource = activeHistory?.afterUrl
      ? {
          id: activeHistory.id,
          url: resultSource(activeHistory),
          filename: activeHistory.filename,
          width: activeHistory.width,
          height: activeHistory.height,
          workflow: activeHistory.workflow || workflow,
          isAiGenerated: activeHistory.type === 'generate',
          rootUrl: activeHistory.rootOriginalUrl || activeHistory.beforeUrl || '',
          rootName: activeHistory.rootOriginalName || activeHistory.filename,
          rootType: activeHistory.rootOriginalType || 'image/png',
        }
      : activeItem?.preview
        ? {
            id: activeItem.id,
            url: activeItem.preview,
            filename: activeItem.name,
            width: activeItem.width,
            height: activeItem.height,
            workflow,
            isAiGenerated: false,
            rootUrl: activeItem.rootOriginalUrl || activeItem.preview,
            rootName: activeItem.rootOriginalName || activeItem.name,
            rootType: activeItem.rootOriginalType || activeItem.type || 'image/png',
          }
        : null

    if (!targetSource) return

    const refineKey = activeHistory?.id ? `refine:${activeHistory.id}` : targetSource.id
    const maskEntry = maskMap[refineKey] || feedbackMap[targetSource.id] || maskMap[targetSource.id] || {}
    const pinsForTarget = spatialPinsMap[refineKey] || spatialPinsMap[targetSource.id] || []
    const hasVectorSelection = Boolean(maskEntry?.touched || maskEntry?.vectorStack?.commands?.length || pinsForTarget.length || maskEntry?.maskDataUrl)
    if (!hasVectorSelection) {
      setRequestError('请先在画布上用画笔/框选/点选定位标出需要修改的区域')
      return
    }
    if (configBusy || !serviceMeta || serviceMeta.requiresSetup) {
      setRequestError(setupMessage)
      return
    }
    const refineErrors = outputCompatibilityErrors(capabilityModel, { size: 'auto', quality, background })
    if (refineErrors.length) {
      setRequestError(refineErrors.join('；'))
      return
    }

    const refineRunKey = `__refine_${Date.now().toString(36)}`
    setLastGeneralRunKey(refineRunKey)
    runLock.current = true
    setIsRunning(true)
    onBusyChange?.(true)
    setTaskStatus('running')
    setRequestError('')
    setGlobalStatus(options.eraseTextToLayer ? '正在无痕擦除原图旧字…' : '准备局部精修…')
    setQueueState({ paused: false, stopped: false })
    queueControl.current = createQueueControl(setQueueState)

    try {
      const dims = targetSource.width && targetSource.height
        ? { width: targetSource.width, height: targetSource.height }
        : await getImageDimensions(targetSource.url)

      // Lazy on-demand 1:1 PNG mask synthesis ONLY at submit time (expands @pins into horizontal label band in imprint_text mode)!
      const parsedTargetForMask = options.imprintText && options.targetText
        ? (options.useLiteralRaw ? String(options.targetText).trim() : parseSmartImprintInput(options.targetText).targetText)
        : ''
      const synthesizedMaskUrl = maskEntry.maskDataUrl || synthesizeMaskPngDataUrl(
        maskEntry.vectorStack,
        pinsForTarget,
        dims.width,
        dims.height,
        { imprintTextLength: parsedTargetForMask ? [...parsedTargetForMask].length : 0 },
      )
      if (!synthesizedMaskUrl) {
        throw new Error('选区为空，请先在图像上涂抹、框选或点选修改区域。')
      }

      const lockedRefineSize = refineSizeForImage(dims, capabilityModel)
      const estimate = refineEstimate(lockedRefineSize)
      if (!estimate) {
        onGenerationSettled?.()
        throw new Error('尚未获取报价，请核对算力后再提交。')
      }
      // Older history may lack dimensions: show the actual price before any paid request.
      if (activePricing && estimate.max > 0 && (!refinePreviewSize || estimate.singlePeakMicros >= 450_000) &&
          !window.confirm(`本次精修 ${lockedRefineSize}，${estimate.label}。继续提交？`)) {
        setGlobalStatus('未提交精修')
        return
      }

      const refineSizeError = validateSize(capabilityModel, lockedRefineSize)
      if (refineSizeError) throw new Error(refineSizeError)

      // ZERO batchFiles pollution: virtualRefineItem is NEVER added to batchFiles!
      const virtualRefineItem = {
        id: `virtual-refine-${targetSource.id}`,
        parentResultId: activeHistory?.id || '',
        name: targetSource.filename || 'refine.png',
        type: 'image/png',
        preview: targetSource.url,
        width: dims.width,
        height: dims.height,
        rootOriginalUrl: targetSource.rootUrl || targetSource.url,
        rootOriginalName: targetSource.rootName || targetSource.filename,
        rootOriginalType: targetSource.rootType || 'image/png',
      }

      const cleanUserNote = refineInstruction.trim() || maskEntry.note || ''
      const finalInstruction = options.eraseTextToLayer
        ? buildCleanPlateErasePrompt(cleanUserNote)
        : options.imprintText && options.targetText
          ? buildInSceneTextPrompt({
              targetText: options.targetText,
              useLiteralRaw: Boolean(options.useLiteralRaw),
              materialId: options.materialId || 'silkscreen',
              fontStyleId: options.fontStyleId || 'sans_minimal',
              inkColorId: options.inkColorId || 'auto_contrast',
              replaceExisting: options.replaceExisting !== false,
              mode: 'imprint',
              placementHint: cleanUserNote,
            })
          : buildRefinePrompt(
              getWorkflowMeta(targetSource.workflow).label,
              cleanUserNote || '请根据选区与周边光影材质自然修复并优化细节。',
              Math.max(1, pinsForTarget.length || 1),
              Boolean(targetSource.rootUrl && targetSource.rootUrl !== targetSource.url),
              lockedRefineSize,
            )

      const chosenFusion = maskEntry.fusionMode || (targetSource.isAiGenerated ? 'model-full' : 'pixel-lock')
      const initialLayers = artworkLayers(activeHistory, layersMap)

      const extraRefs = referenceItems.map((ref) => ({ url: ref.preview, name: ref.name, type: ref.type }))

      // Non-blocking pre-flight checkpoint in browser mode so transient Wi-Fi blips or dual-device tab conflicts NEVER abort image generation!
      try {
        await checkpoint({ taskStatus: 'running' })
      } catch {
        if (!isWebBrowserMode) throw new Error('本地项目预检保存失败，请检查磁盘剩余空间后重试。')
      }
      setGlobalStatus(options.imprintText ? '正在融合印字…' : '正在提交精修…')
      const refinement = await runSubjectTasks({
        regions: [{ ...virtualRefineItem, label: options.eraseTextToLayer ? '擦字换层' : options.imprintText ? '材质印字' : '局部精修' }],
        control: queueControl.current,
        onUpdate: makeRunQueueUpdater(refineRunKey),
        processSubject: async (item, _idx, onStage, attemptId) => {
          return runSingleEdit(item, {
            attemptId,
            skipBatchFileUpdate: true,
            fusionMode: chosenFusion,
            initialLayers,
            parentResultId: activeHistory?.id || '',
            sourceId: activeHistory?.sourceId || activeItem?.id || '',
            onStage,
            workflow: 'retouch',
            prompt: finalInstruction,
            promptMode: 'refine',
            sizeOverride: lockedRefineSize,
            background: normalizedBackground || 'auto',
            forceMaskEnabled: true,
            referenceImage: targetSource.rootUrl && targetSource.rootUrl !== targetSource.url
              ? { url: targetSource.rootUrl, name: targetSource.rootName, type: targetSource.rootType }
              : null,
            additionalReferenceImages: extraRefs,
            maskState: {
              touched: true,
              maskDataUrl: synthesizedMaskUrl,
              overlayDataUrl: '',
            },
          })
        },
      })
      const failed = Object.values(refinement).find((item) => ['failed', 'interrupted'].includes(item.status))
      if (failed) throw new Error(failed.error)
      if (Object.values(refinement).some(item => item.status === 'stopped')) {
        setGlobalStatus('精修已停止')
        return
      }
      setRefineInstruction('')
      setGlobalStatus(options.eraseTextToLayer ? '已无痕消除选区内容' : options.imprintText ? '材质融合印字完成' : '精修已完成')
      setCompletionNotice({
        tone: 'ok',
        text: (options.eraseTextToLayer
          ? '✓ 已无痕消除选区文字并还原底纹；如需压上高清矢量字，点左上「+ 文字」即可。'
          : options.imprintText
            ? `✓ 已在载体表面融合印制「${parsedTargetForMask}」，已存入版本历史。`
            : '✓ 局部精修完成，已记入版本演进链。') + confirmedCharges(refinement),
      })
      setActiveWorkspaceTab('compare')
    } catch (error) {
      setRequestError(error.message || '精修失败')
      setGlobalStatus('精修失败')
    } finally {
      setTaskStatus('idle')
      try { await checkpoint({ taskStatus: 'idle' }) } catch {}
      runLock.current = false
      setIsRunning(false)
      onBusyChange?.(false)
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
  const returnToCompare = activeWorkspaceTab === 'refine' && (activeHistory?.afterUrl || activeItem?.preview)
  const hasStatusDetail = Boolean(requestError)
  const isFailureStatus = Boolean(requestError) || /失败/.test(globalStatus)

  return (
    <div className="shell">
      <div className="board">
        {industryRoute && <WorkflowHost route={industryRoute} open={openIndustry} product={product}
          {...(industryRoute.id==='library'?{
            workspace:workspaceSnapshot, resources,
            showAsset:r=>{openIndustry(null);if(r.state==='trash')setWorkflowDialog('trash');else viewResult(r.editor)},
            saveLibrary:async next=>{await checkpoint({assetLibrary:next});setAssetLibrary(next)},
            openOrder:async ({oid,pid,kind,mode})=>{
              const {switchOrder,orderId}=await import('../shared/commerce-orders.mjs')
              const next=orderId(commerce)===oid?commerce:switchOrder(commerce,oid)
              if(next!==commerce){if(!readOnly)await checkpoint({commerce:next});setCommerce(next)}
              openIndustry({id:'commerce',position:{order:oid,active:pid,kind,mode}})
            },
          }:{})}
          boards={boards} saveBoards={async next=>{await checkpoint({boards:next});setBoards(next)}}
          artwork={{item:activeBatchResult, layersMap}} presets={workflowPresets}
          savePresets={async next=>{await checkpoint({workflowPresets:next});setWorkflowPresets(next)}}
          value={commerce} onChange={setCommerce} onBusy={setCommerceBusy} onSave={next=>checkpoint({commerce:next})}
          projectName={projectName} readOnly={readOnly}
          context={{actor:resources?.actor,brand:assetLibrary?.brand,remote:resources?.remote,desktop:resources?.desktop,access:commerceAccess,saas:isSaas,canSetVision,service:serviceMeta,model:priceModel,pricing:activePricing,rates:rateOverrides,projectId,refresh:onGenerationSettled}}/>}
        {headerTarget && createPortal(<>
          {(isRunning || hasStatusDetail) && <button aria-label={hasStatusDetail?'查看执行详情':'当前执行状态'} className={`compact-task-status ${isFailureStatus?'failed':''}`} disabled={!hasStatusDetail} onClick={()=>setStatusDetailOpen(true)} title={requestError || globalStatus}><span aria-hidden="true">{isFailureStatus?'!':'●'}</span>{isRunning?'正在处理':globalStatus}</button>}
          {renderAccountMenu(close => <>
            {(canManageModels || personalConnection) && (
              <button disabled={isRunning || configBusy} onClick={() => {close();openSettings()}}>
                {canManageModels ? '生图模型设置' : '自备密钥（仅当前会话）'}
              </button>
            )}
            {canSetVision && (
              <button disabled={isRunning || configBusy} onClick={() => {close();setVisionOpen(true)}}>
                多模态识别设置
              </button>
            )}
          </>)}
        </>,headerTarget)}

        <main className={`workspace mobile-pane-${mobilePane} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
          <aside className="sidebar">
            <section className="panel task-panel" ref={taskPanel}>
              <div className="mode-switch-bar" role="group" aria-label="创作模式">
                <button
                  type="button"
                  disabled={isRunning}
                  aria-label={`文生图：${workflowOptions.find((x) => x.value === 'generate')?.maskHint}`}
                  className={mode === 'generate' ? 'mode-pill active' : 'mode-pill'}
                  onClick={() => applyWorkflowSelection('generate')}
                >
                  文生图
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  aria-label="图生图与图像编辑"
                  className={mode === 'edit' ? 'mode-pill active' : 'mode-pill'}
                  onClick={() => applyWorkflowSelection(workflow === 'generate' ? 'redesign' : workflow)}
                >
                  图生图
                </button>
              </div>

              <div className="intent-chip-row" aria-label="快捷意图">
                {mode === 'generate' ? (
                  <>
                    <button
                      type="button"
                      disabled={isRunning}
                      aria-pressed={layeredPosterMode}
                      className={layeredPosterMode ? 'intent-chip active' : 'intent-chip'}
                      onClick={() => {
                        setLayeredPosterMode((v) => {
                          const next = !v
                          if (next) setInSceneTextMode(false)
                          return next
                        })
                      }}
                      title="留白底图 + 0算力可编辑矢量文字排版（适合海报主副标题与长句卖点）"
                    >
                      悬浮排版海报
                    </button>
                    <button
                      type="button"
                      disabled={isRunning}
                      aria-pressed={inSceneTextMode}
                      className={inSceneTextMode ? 'intent-chip active' : 'intent-chip'}
                      onClick={() => {
                        setInSceneTextMode((v) => {
                          const next = !v
                          if (next) setLayeredPosterMode(false)
                          return next
                        })
                      }}
                      title="让 AI 将品牌词/短标题按丝印、烫金、霓虹或雕刻质感自然融入物体表面"
                    >
                      AI 材质印字
                    </button>
                    {!isSaas && product?.compare && <button
                      type="button"
                      disabled={isRunning || readOnly}
                      className="intent-chip"
                      onClick={() => setWorkflowDialog('arena')}
                    >
                      多模型对比
                    </button>}
                  </>
                ) : (
                  workflowOptions.filter((item) => item.value !== 'generate').map((item) => (
                    <button
                      key={item.value}
                      disabled={isRunning}
                      aria-label={`${item.label}：${item.maskHint}`}
                      className={item.value === workflow ? 'intent-chip active' : 'intent-chip'}
                      onClick={() => applyWorkflowSelection(item.value)}
                      type="button"
                    >
                      {item.label}
                    </button>
                  ))
                )}
              </div>

              {mode === 'generate' && inSceneTextMode && (() => {
                const parsedGenText = parseSmartImprintInput(inSceneTextDraft.text)
                const effectiveGenText = inSceneTextDraft.useLiteralRaw ? inSceneTextDraft.text.trim() : parsedGenText.targetText
                const guard = evaluateInSceneTextGuardrail(effectiveGenText)
                return (
                  <div className="in-scene-text-panel" aria-label="AI 材质入画字设置">
                    <div className="in-scene-text-row">
                      <select
                        aria-label="入画文字材质工艺"
                        disabled={isRunning || readOnly}
                        value={inSceneTextDraft.materialId}
                        onChange={(e) => setInSceneTextDraft((d) => ({ ...d, materialId: e.target.value }))}
                      >
                        {IN_SCENE_TEXT_MATERIALS.map((m) => (
                          <option key={m.id} value={m.id}>{m.label}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        aria-label="AI 入画文字内容"
                        disabled={isRunning || readOnly}
                        value={inSceneTextDraft.text}
                        onChange={(e) => setInSceneTextDraft((d) => ({ ...d, text: e.target.value, useLiteralRaw: false }))}
                        placeholder="输入印入画面的文字（如 SLOW LIVING / 桂花乌龙）…"
                      />
                    </div>
                    <div className="imprint-pro-strip">
                      <select
                        aria-label="字形设计气质"
                        disabled={isRunning || readOnly}
                        value={inSceneTextDraft.fontStyleId}
                        onChange={(e) => setInSceneTextDraft((d) => ({ ...d, fontStyleId: e.target.value }))}
                      >
                        {IN_SCENE_FONT_STYLES.map((f) => (
                          <option key={f.id} value={f.id}>{f.label}</option>
                        ))}
                      </select>
                      <select
                        aria-label="油墨色泽匹配"
                        disabled={isRunning || readOnly}
                        value={inSceneTextDraft.inkColorId}
                        onChange={(e) => setInSceneTextDraft((d) => ({ ...d, inkColorId: e.target.value }))}
                      >
                        {IN_SCENE_INK_COLORS.map((c) => (
                          <option key={c.id} value={c.id}>{c.label}</option>
                        ))}
                      </select>
                    </div>
                    {parsedGenText.wasParsedCommand && (
                      <div className="imprint-parsed-hint" role="status">
                        <span>
                          识别印字内容：<strong>「{effectiveGenText}」</strong>
                          {!inSceneTextDraft.useLiteralRaw && parsedGenText.carrierHint ? `（载体：${parsedGenText.carrierHint}）` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => setInSceneTextDraft((d) => ({ ...d, useLiteralRaw: !d.useLiteralRaw }))}
                        >
                          {inSceneTextDraft.useLiteralRaw ? '恢复智能提取' : '按原句印制'}
                        </button>
                      </div>
                    )}
                    {guard.level === 'warn' && (
                      <div className="in-scene-guardrail-note" role="status">
                        <span>{guard.message}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setInSceneTextMode(false)
                            setLayeredPosterMode(true)
                          }}
                        >
                          切至悬浮排版字
                        </button>
                      </div>
                    )}
                  </div>
                )
              })()}

              <PromptComposer value={prompt} onChange={value=>{setPrompt(value);setSelectedPromptReference('')}}
                templates={templates} onTemplateCommand={onTemplateCommand} onApply={applyRecipe}
                current={{workflow,prompt,promptMode,size,customSizeDraft,quality,background,resultCount,delivery}}
                disabled={isRunning || readOnly} templatesDisabled={isRunning || configBusy || !serviceMeta || readOnly}/>

              {showQuickModel && <div className="model-controls" role="group" aria-label="模型连接">
                <ToolbarMenu ariaLabel={`生图模型：${serviceMeta?.model || '选择模型'}`} title={serviceMeta?.model || '选择模型'}
                  className="model-control connection-menu" popoverClassName="endpoint-menu" align="left"
                  disabled={isRunning || configBusy}
                  label={<><span>生图模型</span><strong>{serviceMeta?.model || '选择模型'}</strong><FlowIcon name="down" /></>}>
                  {close => (
                    serviceMeta?.canEdit === false ? (
                      <>
                        <span className="popover-heading">当前画图模型</span>
                        <div style={{ padding: '4px 10px 6px' }}>
                          <strong style={{ display: 'block', fontSize: 13 }}>{serviceMeta?.model || '平台高速模型池'}</strong>
                          <small>{serviceMeta?.offline ? '纯本地 · 请在头像 → 服务管理中心选择引擎' : serviceMeta?.localModelId ? '自有推理 · 文生图 · 不扣平台算力' : serviceMeta?.source === 'user-byok-vault' ? '已启用个人自备密钥 (免扣算力)' : serviceMeta?.source === 'tenant-byok-vault' ? '已启用企业共享密钥' : '平台智能高可用模型池'}</small>
                        </div>
                        {serviceMeta?.allowSessionByok !== false && (
                          <>
                            <div className="popover-divider" />
                            <button onClick={() => { close(); openSettings() }}>切换自备密钥 (BYOK)…</button>
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        {sessionByokMeta && <span className="popover-heading">正在使用会话密钥 · 切换将结束本次临时连接</span>}
                        {connectionGroups.map(group => (
                          <EndpointGroup key={group.key} group={group}>
                            {group.profiles.map(profile => {
                              const active = !sessionByokMeta && profile.isActive
                              return <ModelRow key={profile.id} profile={profile} current={active} selected={active}
                                disabled={active || !profile.hasApiKey || profile.source === 'env-default'}
                                onClick={() => { close(); handleProfileActivate(profile.id) }} />
                            })}
                          </EndpointGroup>
                        ))}
                        {serverServiceMeta?.profiles?.find(p => p.isActive && p.hasApiKey && p.source === 'saved-config') && !sessionByokMeta &&
                          <button onClick={() => { close(); addDeployment(getConfigProfile(serverServiceMeta, serverServiceMeta.activeProfileId)) }}>同端点添加模型</button>}
                        {connectionChanged && <div className="connection-history-note"><span>项目上次使用</span><strong>{savedConnection.activeProfileName || '原连接'} · {savedConnection.model}</strong><small>{savedConnection.baseUrl}</small><p>本次使用当前连接，历史结果保持不变。</p></div>}
                        <div className="popover-divider"/>
                        <button onClick={() => { close(); openSettings() }}>连接设置</button>
                      </>
                    )
                  )}
                </ToolbarMenu>
              </div>}

              {supportsMultiSubjectScope && activeItem ? (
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

              {isMultiSubjectScope && activeItem ? (
                <SubjectRegionEditor
                  detecting={subjectDetectionBusy}
                  busy={isRunning}
                  outcomes={subjectOutcomes}
                  imageUrl={activeItem.preview}
                  onChange={updateActiveSubjectRegions}
                  onDetect={detectActiveSubjects}
                  regions={activeSubjectState.regions}
                  focused={focusedSubject} onFocus={focusSubject} onEditStart={canvasUndo.begin} onEditEnd={canvasUndo.end}
                  inventory={<SubjectInventory regions={activeSubjectState.regions} outcomes={subjectOutcomes} imageUrl={activeItem.preview} onChange={updateActiveSubjectRegions} focused={focusedSubject} onFocus={focusSubject} busy={isRunning || subjectDetectionBusy} results={history.filter(item=>item.workflow===workflow)} onView={viewResult} onDownload={item=>handleDownloadSelected({ item })} onRetry={id=>handleRun([id])} quoteFor={region=>activePricing ? estimateRun([region])?.label || '刷新报价' : ''}/>}
                />
              ) : null}

              {!isMultiSubjectScope && <QueuePanel run={subjectRuns[lastGeneralRunKey] || subjectRuns.__general__} regions={[]} onRetry={!readOnly && !isRunning && (mode==='generate' || runnableItems.length === 1) ? () => {
                    if (window.confirm(`按当前工作台设置重新提交？这是新请求，${visibleEstimate?.label || '供应商可能计费'}。`)) handleRun()
                  } : null} running={isRunning} control={queueControl} state={queueState}/> }
              {isMultiSubjectScope && <QueuePanel run={activeSubjectRun} regions={activeSubjectState.regions} running={isRunning} control={queueControl} state={queueState}/>}
              {subjectProgress ? (
                <div className="subject-progress">
                  <strong>本轮主体任务 {subjectProgress.completed + subjectProgress.failed}/{subjectProgress.total}</strong>
                  <span>完成 {subjectProgress.completed} · 处理中 {subjectProgress.running} · 失败 {subjectProgress.failed}{subjectProgress.stopped ? ` · 已停止 ${subjectProgress.stopped}` : ''}{subjectProgress.interrupted ? ` · 中断 ${subjectProgress.interrupted}` : ''}</span>
                  <progress max={subjectProgress.total} value={subjectProgress.completed + subjectProgress.failed} />
                </div>
              ) : null}

              {workflow === 'cutout' && !supportsTransparentBackground(capabilityModel) ? (
                <div className="workflow-inline-note">{isSaas ? '当前服务不支持透明背景，请更换处理方式。' : '当前模型不支持透明背景。如需透明抠图，请选择支持透明通道的模型。'}</div>
              ) : null}
              <div className="task-config-strip">
                <OutputSettings showModelInfo={showQuickModel}
                  model={capabilityModel} size={size} quality={quality} background={background}
                  resultCount={resultCount} resolvedSize={resolvedSizeValue} customDraft={customSizeDraft}
                  multiResult={product?.batch && supportsMultiResult && !usesReferenceInputs && !isMultiSubjectScope}
                  disabled={isRunning || readOnly} perItemSize={shouldUsePerItemPreservedCutoutSize}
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
              </div>
            </section>

            <section className={`panel asset-panel ${mode === 'generate' && !batchFiles.length ? 'collapsed-dropbar' : ''}`}>
              {mode === 'generate' && !batchFiles.length ? (
                <div
                  className={isDraggingFiles ? 'mini-upload-bar dragging' : 'mini-upload-bar'}
                  onDragEnter={(e) => { e.preventDefault(); setIsDraggingFiles(true) }}
                  onDragLeave={(e) => { e.preventDefault(); if (e.currentTarget === e.target) setIsDraggingFiles(false) }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleUploaderDrop}
                >
                  <span>拖入垫图或参考图</span>
                  <button type="button" className="toolbar-link" onClick={() => uploaderInputRef.current?.click()}>
                    + 选图
                  </button>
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
              ) : !batchFiles.length ? (
                <div
                  role="button"
                  tabIndex={0}
                  className={isDraggingFiles ? 'uploader compact-uploader single-drop-card dragging' : 'uploader compact-uploader single-drop-card'}
                  onClick={() => uploaderInputRef.current?.click()}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); uploaderInputRef.current?.click() } }}
                  onDragEnter={(event) => { event.preventDefault(); setIsDraggingFiles(true) }}
                  onDragLeave={(event) => { event.preventDefault(); if (event.currentTarget === event.target) setIsDraggingFiles(false) }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={handleUploaderDrop}
                >
                  <div className="uploader-copy">
                    <strong>点击或拖入主图 / 参考图</strong>
                    <span>自动保留包装文字与结构比例，支持多图上传</span>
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
              ) : (
                <>
                  <div className="panel-header">
                    <span className="asset-section-label">素材 ({batchFiles.length})</span>
                    <div className="toolbar-actions">
                      <button className="toolbar-link" onClick={() => uploaderInputRef.current?.click()} type="button">
                        + 添加
                      </button>
                      <button className="toolbar-link" onClick={() => selectAll(true)} type="button">
                        全选
                      </button>
                      <button className="toolbar-link" onClick={() => selectAll(false)} type="button">
                        清空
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

                  <div className="asset-scroll-window"
                    onDragEnter={(event) => { event.preventDefault(); setIsDraggingFiles(true) }}
                    onDragLeave={(event) => { event.preventDefault(); if (event.currentTarget === event.target) setIsDraggingFiles(false) }}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={handleUploaderDrop}
                  >
                    <div className="asset-list">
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
                            {referenceMap[item.id] && (
                              <button
                                type="button"
                                className="asset-role-chip reference"
                                onClick={() => setPrompt((p) => `${p}${p && !/\s$/.test(p) ? ' ' : ''}@参考${referenceItems.findIndex((r) => r.id === item.id) + 1}`)}
                                title="点击在提示词中引用此参考图"
                              >
                                @参考{referenceItems.findIndex((r) => r.id === item.id) + 1}
                              </button>
                            )}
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
              </>
              )}
            </section>

            <section className="panel action-dock">
              <div className="action-stack">
                <div className="output-start-errors" role="status">
                  {isSaas && !readOnly && serviceMeta?.requiresSetup ? setupMessage
                    : serviceMeta && outputValidationError ? `请调整输出参数：${outputValidationError}` : ''}
                </div>
                <div className="generation-cost">
                  {usageControl}
                  {!returnToCompare && !isRunning && !readOnly && activePricing && canRun && (
                    <span>{visibleEstimate?.label || '刷新报价'}</span>
                  )}
                </div>
                {returnToCompare ? (
                  <button className="secondary-btn" disabled={isRunning} onClick={() => setActiveWorkspaceTab('compare')} type="button">
                    ← 返回对比
                  </button>
                ) : (
                  <button className="primary-btn" disabled={!canRun || readOnly} onClick={()=>handleRun()} type="button">
                    {readOnly
                      ? '只读审阅模式'
                      : isRunning
                        ? isMultiSubjectScope && subjectProgress
                          ? `处理中 ${subjectProgress.completed + subjectProgress.failed}/${subjectProgress.total}`
                          : '处理中...'
                        : mode === 'generate'
                          ? (layeredPosterMode ? '生成分层图文海报' : '开始文生图')
                          : isMultiSubjectScope
                            ? `处理 ${selectedSubjectRegions.length} 个主体`
                            : '开始处理图片'}
                  </button>
                )}
              </div>
            </section>
          </aside>

          {peakConfirmState && (
            <PeakApprovalModal
              estimate={peakConfirmState.estimate}
              showUsd={serviceMeta?.canViewUsd === true}
              onCancel={() => setPeakConfirmState(null)}
              onConfirm={() => {
                const pendingIds = peakConfirmState.subjectIds
                setPeakConfirmState(null)
                handleRun(pendingIds, peakConfirmState.estimate)
              }}
            />
          )}
          {workflowDialog==='clear-history' && <WorkflowModal label="清空历史确认" onClose={()=>setWorkflowDialog(null)}><section className="workflow-dialog rename-dialog"><header className="td-modal-header"><h2>清空历史？</h2><button type="button" className="td-close-btn" aria-label="关闭" onClick={()=>setWorkflowDialog(null)}>×</button></header><p>将非星标历史结果移入最近删除（★ 星标定稿自动保留），之后可在版本面板恢复。</p><div className="workflow-toolbar"><button onClick={()=>setWorkflowDialog(null)}>取消</button><button className="danger" disabled={historyBusy || isRunning} onClick={()=>{handleClearHistory();setWorkflowDialog(null)}}>确认移入最近删除</button></div></section></WorkflowModal>}
          {workflowDialog==='inspect' && (
            <InspectionViewer
              before={compareBeforeUrl}
              after={resultSource(activeBatchResult)}
              activeEntry={activeBatchResult}
              historyCandidates={history.filter((h) => h.id !== activeBatchResult?.id && h.afterUrl)}
              overlayLayers={artworkLayers(activeBatchResult, layersMap)}
              isStarred={Boolean(activeBatchResult && getEntryLifecycleState(activeBatchResult) === 'starred')}
              onToggleStar={!readOnly && activeBatchResult ? () => handleToggleStarResult(activeBatchResult.id) : null}
              onDownload={activeBatchResult ? () => handleDownloadSelected({ format: 'original', includeLayers: true }) : null}
              onCopyClipboard={activeBatchResult ? () => handleCopyCurrentArtwork() : null}
              onClose={() => setWorkflowDialog(null)}
            />
          )}
          {workflowDialog==='export' && <ExportDialog history={history} active={activeHistory} layersMap={layersMap} projectName={projectName} preset={delivery} preferences={exportPreferences} onPreferencesChange={setExportPreferences} onBusyChange={setExportBusy} onClose={()=>setWorkflowDialog(null)}/>}
          {['versions','trash'].includes(workflowDialog) && <VersionPanel initialTab={workflowDialog} history={history} trash={trash} activeId={activeResultId} busy={isRunning || readOnly || approving} onClose={()=>setWorkflowDialog(null)} onSelect={item=>{viewResult(item);setWorkflowDialog(null)}} onBranch={branchResult} onTrash={trashResult} onRestore={restoreResult} onToggleStar={handleToggleStarResult} onArchiveIntermediates={handleArchiveIntermediates} onUnarchive={id=>setHistory(rows=>rows.map(x=>x.id===id?unarchiveVersion(x):x))} onRename={(id,name)=>setHistory(current=>current.map(item=>item.id===id?{...item,versionName:name}:item))}/>}
          {arenaOpen && <CompareArenaModal projectId={projectId} pricing={activePricing} onGenerationSettled={onGenerationSettled} profiles={serviceMeta?.profiles || []} activeProfileId={serviceMeta?.activeProfileId || ''} initialPrompt={prompt} size={resolvedSizeValue} quality={quality} background={normalizedBackground} activeImage={activeItem} activeMask={activeItem ? maskMap[activeItem.id] : null} onSyncArenaBatch={handleSyncArenaBatch} onAdoptWinner={handleAdoptArenaWinner} onClose={()=>setWorkflowDialog(null)}/>}
          {workflowDialog==='share' && <ShareDialog projectId={projectId} projectName={projectName} brandName={brandLogo?.brandName || 'Image Studio'} accentColor={brandLogo?.accentColor || '#2563EB'} workflowLabel={getWorkflowMeta(activeHistory?.workflow || workflow).label} beforeUrl={compareBeforeUrl} afterUrl={resultSource(activeBatchResult)} promptExcerpt={activeHistory?.prompt || prompt} overlayLayers={artworkLayers(activeBatchResult, layersMap)} modelLabel={serviceMeta?.model || ''} width={activeBatchResult?.width || 1024} height={activeBatchResult?.height || 1024} onClose={()=>setWorkflowDialog(null)}/>}

          <section className="mainstage">
            <section className="panel stage-panel">
              <div className="stage-head-stack">
                <div className={`studio-workbar workbar-tab-${activeWorkspaceTab}`}>
                  <div className="workbar-left-cluster">
                    <button
                      type="button"
                      className="sidebar-toggle-btn"
                      aria-expanded={!sidebarCollapsed}
                      aria-label={sidebarCollapsed ? '展开左侧参数栏' : '收起左侧参数栏'}
                      title={`${sidebarCollapsed ? '展开' : '收起'}左侧参数栏 (⌘B)`}
                      onClick={() => {
                        setSidebarUserPinned(true)
                        setSidebarCollapsed((v) => !v)
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="3" width="18" height="18" rx="3" />
                        <line x1="9" y1="3" x2="9" y2="21" />
                      </svg>
                      {sidebarCollapsed && <span>参数栏</span>}
                    </button>
                    <div className="stage-tabs" role="tablist" aria-label="workspace tabs">{[['compare','对比'],['refine','精修'],['history','历史']].map(([key,label])=><button key={key} data-stage-tab={key} className={activeWorkspaceTab===key?'stage-tab active':'stage-tab'} onClick={()=>{setSidebarUserPinned(false);setActiveWorkspaceTab(key)}} type="button">{label}</button>)}</div>
                  </div>
                  <div className="workbar-actions">
                    {activeWorkspaceTab !== 'refine' && activeWorkspaceTab !== 'history' && (
                      <div className="canvas-actions" aria-label="画布编辑"><button title="撤销本地画布编辑（⌘Z），不撤销已提交的生成请求" aria-label="撤销" disabled={!canvasUndo.canUndo || isRunning} onClick={canvasUndo.undo}>↶</button><button title="重做本地画布编辑（⌘⇧Z）" aria-label="重做" disabled={!canvasUndo.canRedo || isRunning} onClick={canvasUndo.redo}>↷</button></div>
                    )}
                    <button className="workbar-inspect-btn" disabled={!activeBatchResult?.afterUrl} onClick={()=>setWorkflowDialog('inspect')}>验收查看</button>
                    {currentDownloadItem?.afterUrl && (
                      <button type="button" disabled={!!activeBatchResult?.archived} onClick={() => setWorkflowDialog('share')}>分享审稿</button>
                    )}
                    <ToolbarMenu label="导出 ⌄" className="export-menu" disabled={!history.length}>
                      {close => {
                        const activeLayers = editableLayers(currentDownloadItem, layersMap)
                        const hasTextLayers = activeLayers.some((l) => l && l.visible !== false && String(l.text || '').trim())
                        const hasBeforeSource = Boolean(compareBeforeUrl || currentDownloadItem?.beforeUrl)
                        return (
                          <>
                            <button disabled={!currentDownloadItem?.afterUrl || downloadBusy} onClick={()=>{close();handleCopyCurrentArtwork()}}>
                              <span>复制成片到剪贴板</span>
                              <kbd>粘贴</kbd>
                            </button>
                            <button disabled={!currentDownloadItem?.afterUrl || downloadBusy} onClick={()=>{close();handleDownloadSelected({ format: 'original', includeLayers: true })}}>
                              <span>下载高清成片 (PNG)</span>
                              <kbd>{hasTextLayers ? '含排版字' : '无损'}</kbd>
                            </button>
                            {hasTextLayers && (
                              <button disabled={!currentDownloadItem?.afterUrl || downloadBusy} onClick={()=>{close();handleDownloadSelected({ format: 'original', includeLayers: false })}}>
                                <span>下载无字纯底图 (PNG)</span>
                                <kbd>净底</kbd>
                              </button>
                            )}
                            <button disabled={!currentDownloadItem?.afterUrl || downloadBusy} onClick={()=>{close();handleDownloadSelected({ format: 'webp', includeLayers: true })}}>
                              <span>导出轻量网页图 (WebP)</span>
                              <kbd>省体积</kbd>
                            </button>
                            <button disabled={!currentDownloadItem?.afterUrl || downloadBusy} onClick={()=>{close();handleDownloadSelected({ format: 'jpeg', includeLayers: true })}}>
                              <span>导出电商通用图 (JPG)</span>
                              <kbd>JPG</kbd>
                            </button>
                            {hasBeforeSource && (
                              <button disabled={!currentDownloadItem?.afterUrl || zipBusy} onClick={()=>{close();handleZipDownload()}}>
                                <span>打包原图 + 成片对照</span>
                                <kbd>.zip</kbd>
                              </button>
                            )}
                            <div className="popover-divider"/>
                            <button disabled={!history.length || isRunning} onClick={()=>{close();setWorkflowDialog('export')}}>
                              <span>批量交付与规格排版…</span>
                              <kbd>{history.length} 张</kbd>
                            </button>
                          </>
                        )
                      }}
                    </ToolbarMenu>
                    <ToolbarMenu label="更多操作" className="workbar-more" title="对比竞技场、版本与历史管理">
                      {close=><>{product?.compare && <button disabled={isRunning || readOnly} onClick={()=>{close();setWorkflowDialog('arena')}}>多模型对比竞技场</button>}<button onClick={()=>{close();setWorkflowDialog('versions')}}>版本 / 最近删除</button><div className="popover-divider"/><button className="danger" disabled={!history.length || historyBusy || isRunning || readOnly} onClick={()=>{close();setWorkflowDialog('clear-history')}}>清空历史</button></>}
                    </ToolbarMenu>
                  </div>
                </div>
                {completionNotice?.text && (
                  <div
                    className={`completion-notice tone-${completionNotice.tone || 'ok'}`}
                    role={completionNotice.tone === 'error' ? 'alert' : 'status'}
                  >
                    <span>{completionNotice.text}</span>
                    <button type="button" onClick={() => setCompletionNotice(null)}>知道了</button>
                  </div>
                )}
              </div>

              {activeWorkspaceTab === 'compare' ? (
                <div className="compare-layout">
                  <div className={`compare-grid compact ${mode === 'generate' && !compareBeforeUrl ? 'single-stage' : ''}`}>
                    {(mode !== 'generate' || Boolean(compareBeforeUrl)) && (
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
                            <strong>请拖入或选择一张主图</strong>
                            <span>上传后可进行智能抠图、换景重绘或局部指哪改哪。</span>
                          </div>
                        )}
                      </div>
                      <ImageDimensions source={compareBeforeUrl} label="输入原图"/>
                    </article>
                    )}

                    <article className="compare-pane">
                      <div className="compare-pane-head">
                        <strong>
                          {activeBatchResult && getEntryLifecycleState(activeBatchResult) === 'starred' ? '★ ' : ''}
                          {activeBatchResult?.parameters?.localProcessing ? '本地裁切结果' : '生成作品'}
                        </strong>
                        <span>
                          {activeBatchResult && !readOnly && (
                            <button
                              type="button"
                              className="toolbar-link"
                              style={{ marginRight: 8 }}
                              onClick={() => handleToggleStarResult(activeBatchResult.id)}
                            >
                              {getEntryLifecycleState(activeBatchResult) === 'starred' ? '★ 取消定稿' : '☆ 设为定稿'}
                            </button>
                          )}
                          {activeHistory ? formatTime(activeHistory.createdAt) : '等待生成'}
                          {activeDisplayResults.length > 1 ? ` · ${activeBatchIndex + 1}/${activeDisplayResults.length}` : ''}
                        </span>
                      </div>
                      <div className="compare-result-stack">
                        <div className="compare-surface layered-host-surface">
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
                              <div className="layered-result-wrapper">
                                <img
                                  alt="结果图"
                                  className="compare-fit"
                                  src={resultSource(activeBatchResult)}
                                  onClick={() =>
                                    setLightboxState({
                                      src: resultSource(activeBatchResult),
                                      title: activeBatchResult.filename,
                                      subtitle: activeBatchResult.revisedPrompt || '原始结果',
                                    })
                                  }
                                />
                                {!readOnly && !activeBatchResult.finalSnapshot && (
                                  <LayeredPosterOverlay
                                    imageUrl={resultSource(activeBatchResult)}
                                    width={activeBatchResult.width || 1024}
                                    height={activeBatchResult.height || 1024}
                                    layers={layersMap[activeBatchResult.id] || []}
                                    promptHint={activeHistory?.prompt || prompt}
                                    brandName={brandLogo?.brandName || projectName}
                                    busy={isRunning || approving}
                                    onChange={(nextLayers) => setLayersMap((curr) => ({ ...curr, [activeBatchResult.id]: nextLayers }))}
                                    onOpenMaterialImprint={() => {
                                      setRefineDefaultIntent('imprint_text')
                                      setActiveWorkspaceTab('refine')
                                    }}
                                  />
                                )}
                              </div>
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
                              <strong>输入构想开始创作</strong>
                              <span>在左侧输入或语音口述画面细节，结果将全幅呈现在此舞台。</span>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="iw-artwork">
                        <ImageDimensions source={resultSource(activeBatchResult)} label={activeBatchResult?.parameters?.localProcessing?'本地裁切 · 未调用模型':'生成原图'}/>
                        {openIndustry && !readOnly && activeBatchResult?.afterUrl && !activeBatchResult.archived &&
                          <button type="button" disabled={isRunning || subjectDetectionBusy || assetBusy || exportBusy || approving}
                            onClick={()=>openIndustry({id:'catalog',transfer:true})}>转为电商套图 →</button>}
                      </div>
                      {activeDisplayResults.length > 1 && activeBatchResult?.parameters?.source === 'compare-arena' && (
                        <div className="arena-stage-switcher" aria-label="同组对比候选快速切换">
                          <div className="arena-stage-pills">
                            {activeDisplayResults.map((cand) => {
                              const isCurr = cand.id === activeBatchResult.id
                              const isStar = getEntryLifecycleState(cand) === 'starred' || cand.parameters?.isArenaWinner
                              const score = cand.parameters?.totalScore
                              return (
                                <button
                                  key={cand.id}
                                  type="button"
                                  aria-pressed={isCurr}
                                  className={`arena-stage-pill ${isCurr ? 'active' : ''}`}
                                  onClick={() => setActiveResultId(cand.id)}
                                >
                                  <span>{isStar ? '★ ' : ''}{cand.parameters?.model || '候选'}</span>
                                  {score !== null && score !== undefined && <small>{score}分</small>}
                                </button>
                              )
                            })}
                          </div>
                          {!readOnly && activeBatchResult && (
                            <button
                              type="button"
                              className="toolbar-link"
                              onClick={() => branchResult(activeBatchResult)}
                              title="将当前选中的候选图加入左侧输入素材库，便于后续图生图或组合参考"
                            >
                              + 存为输入素材
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  </div>

                  {activeHistory ? (
                    <div className="result-caption-bar">
                      <div className="result-caption-main">
                        <span className="mini-chip">{getWorkflowMeta(activeHistory.workflow || workflow).label}</span>
                        {!/^(text-to-image-|mobile-)/.test(activeBatchResult?.filename || activeHistory.filename || '') && (
                          <code title={activeBatchResult?.filename || activeHistory.filename}>
                            {getCompactFilenameLabel(activeBatchResult?.filename || activeHistory.filename, 18)}
                          </code>
                        )}
                        <span className="result-caption-prompt">
                          {isResultPromptExpanded ? activeHistory.prompt : (activeHistory.prompt || '').slice(0, 88)}
                          {!isResultPromptExpanded && (activeHistory.prompt?.length || 0) > 88 ? '…' : ''}
                        </span>
                      </div>
                      <div className="result-caption-actions">
                        {(activeHistory.prompt?.length || 0) > 88 && (
                          <button
                            className="toolbar-link"
                            onClick={() => setIsResultPromptExpanded((current) => !current)}
                            type="button"
                          >
                            {isResultPromptExpanded ? '收起提示词' : '完整提示词'}
                          </button>
                        )}
                        <button
                          className="toolbar-link"
                          onClick={() => setActiveWorkspaceTab('refine')}
                          type="button"
                        >
                          局部精修 →
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeWorkspaceTab === 'refine' ? (
                (activeHistory?.afterUrl || activeItem?.preview) ? (
                  <div className="refine-studio-wrap">
                    <StudioMaskCanvas
                      quoteLabel={activePricing && refinePreviewSize ? refineEstimate(refinePreviewSize)?.label || '刷新报价' : ''}
                      imageUrl={resultSource(activeHistory) || activeItem?.preview}
                      imageName={activeHistory?.filename || activeItem?.name || '精修画布'}
                      sourceKind={activeHistory?.type === 'generate' || !compareBeforeUrl ? 'ai' : 'photo'}
                      disabled={isRunning || readOnly}
                      busy={isRunning}
                      value={maskMap[activeHistory?.id ? `refine:${activeHistory.id}` : activeItem?.id]}
                      pins={spatialPinsMap[activeHistory?.id ? `refine:${activeHistory.id}` : activeItem?.id] || []}
                      onPinsChange={(nextPins) => {
                        const targetKey = activeHistory?.id ? `refine:${activeHistory.id}` : activeItem?.id
                        if (!targetKey) return
                        setSpatialPinsMap((curr) => ({ ...curr, [targetKey]: nextPins }))
                      }}
                      onChange={(nextMaskState) => {
                        const targetKey = activeHistory?.id ? `refine:${activeHistory.id}` : activeItem?.id
                        if (!targetKey) return
                        setMaskMap((curr) => ({ ...curr, [targetKey]: nextMaskState }))
                      }}
                      refineInstruction={refineInstruction}
                      onRefineInstructionChange={setRefineInstruction}
                      defaultIntentMode={refineDefaultIntent}
                      errorMessage={requestError}
                      onClearError={() => setRequestError('')}
                      onSubmitRefine={() => handleRefineFromResult()}
                      onEraseTextRefine={() => handleRefineFromResult({ eraseTextToLayer: true })}
                      onImprintTextRefine={(imprintOpts) => handleRefineFromResult({ imprintText: true, ...imprintOpts })}
                      onAddReferenceClick={() => uploaderInputRef.current?.click()}
                      referenceCount={referenceItems.length}
                    />
                  </div>
                ) : (
                  <div className="empty large">
                    <strong>先生成一张结果图或上传原图</strong>
                    <span>完成后切到精修标签页即可使用画笔/套索/反选或打空间锚点（@位置1）精准精修。</span>
                  </div>
                )
              ) : null}

              {activeWorkspaceTab === 'history' ? (
                history.length ? (
                  <div className="history-panel">
                    <div className="history-toolbar compact-history-head">
                      <div className="history-toolbar-meta">
                        <strong>历史记录</strong>
                        <span>共 {historyGroups.length} 条</span>
                      </div>
                      {historyPageCount > 1 && (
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
                      )}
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
                                        <img alt={cell.entry.filename} src={resultSource(cell.entry)} />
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
                                <img alt={leadItem.filename} src={resultSource(leadItem)} />
                              </div>
                            )}
                            <div className="history-meta compact-row">
                              <strong>
                                {leadItem.parameters?.source === 'compare-arena'
                                  ? '多模型对比'
                                  : getWorkflowMeta(leadItem.workflow || 'redesign').label}
                                {group.entries.length > 1 ? ` · ${group.entries.length} 张` : ''}
                              </strong>
                              <span>{formatTime(leadItem.createdAt)}</span>
                            </div>
                            {leadItem.requestReceipt?.partial && (
                              <small className="workflow-muted">{describeDelivery(leadItem.requestReceipt)}</small>
                            )}
                          </button>
                          <button
                            className="toolbar-link danger history-delete-btn"
                            disabled={historyBusy || isRunning || readOnly || approving}
                            title="将本组非星标结果移入最近删除"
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

          <nav className="mobile-bottom-nav" aria-label="手机工作区切换">
            <button
              type="button"
              className={mobilePane === 'create' ? 'active' : ''}
              onClick={() => setMobilePane('create')}
            >
              创作参数
            </button>
            <button
              type="button"
              className={mobilePane === 'stage' && activeWorkspaceTab !== 'history' ? 'active' : ''}
              onClick={() => {
                setMobilePane('stage')
                if (activeWorkspaceTab === 'history') setActiveWorkspaceTab('compare')
              }}
            >
              画布精修
            </button>
            <button
              type="button"
              className={mobilePane === 'stage' && activeWorkspaceTab === 'history' ? 'active' : ''}
              onClick={() => {
                setMobilePane('stage')
                setActiveWorkspaceTab('history')
              }}
            >
              版本历史
            </button>
          </nav>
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

      {visionOpen && <VisionSettings onClose={()=>setVisionOpen(false)} onSaved={v=>setGlobalStatus(v.available?'多模态识别连接已启用':'多模态识别连接已移除')} />}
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
                <h2>{personalConnection ? '自备密钥' : '模型连接'}</h2>
                {canSetVision && <p>在此配置生图模型。商品识别、策划与审图使用独立连接。</p>}
                {canSetVision && <button type="button" className="toolbar-link" disabled={configBusy || probeBusy} onClick={()=>setVisionOpen(true)}>多模态识别设置 →</button>}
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
              {canManageModels && <aside className="settings-profiles">
                <div className="settings-profiles-head">
                  <strong>端点与模型</strong>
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
                  {connectionGroups.map(group => (
                    <EndpointGroup key={group.key} group={group}
                      footer={serverServiceMeta?.canEdit && !sessionByokMode && selectedSettingsProfile?.source === 'saved-config' &&
                        group.profiles.some(profile => profile.id === settingsProfileId) &&
                        <button type="button" className="toolbar-link endpoint-add" onClick={() => addDeployment(selectedSettingsProfile)}>
                          <span aria-hidden="true">＋</span>同端点添加模型
                        </button>}>
                      {group.profiles.map(profile => (
                        <ModelRow key={profile.id} profile={profile} editing
                          current={!sessionByokMeta && profile.isActive} selected={profile.id === settingsProfileId}
                          onClick={() => handleProfilePick(profile.id)} />
                      ))}
                    </EndpointGroup>
                  ))}
                </div>
              </aside>}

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
                    <span>Provider 协议</span>
                    <select
                      aria-label="Provider 协议" disabled={configDraft.addDeployment}
                      value={configDraft.provider || 'azure-openai'}
                      onChange={(event) => handleConfigFieldChange('provider', event.target.value)}
                    >
                      {Object.values(PROVIDERS).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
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
                  {!configDraft.addDeployment && !sessionByokMode && selectedSettingsProfile?.source === 'saved-config' && selectedSettingsProfile.model !== configDraft.model &&
                    <small className="settings-span-2">「保存并设为当前」将替换 {selectedSettingsProfile.model}。如需保留两个模型，请选择「另存为新环境」。</small>}
                  {configDraft.addDeployment && <div className="settings-span-2 endpoint-presets">
                    <span>填写部署名</span>
                    {['gpt-image-2.6-flare','gpt-image-2.6-sunburst'].map(id => <button type="button" key={id}
                      onClick={() => handleConfigFieldChange('model', id)}>{id}</button>)}
                  </div>}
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
                      name="image-tools-endpoint" readOnly={configDraft.addDeployment}
                      onChange={(event) => handleConfigFieldChange('baseUrl', event.target.value)}
                      placeholder={PROVIDERS[configDraft.provider || 'azure-openai']?.defaultBaseUrlPlaceholder}
                      spellCheck={false}
                      type="text"
                      value={configDraft.baseUrl}
                    />
                  </label>
                  {imageApiBaseUrl(configDraft) !== configDraft.baseUrl.trim().replace(/\/+$/, '') &&
                    <small className="settings-span-2 endpoint-path-note">
                      请求时自动补全 <code>/openai/v1</code>。请确认此资源已部署上方填写的模型。
                    </small>}

                  <label className="field compact-field">
                    <span>API Version</span>
                    <input
                      autoCapitalize="off"
                      autoComplete="off"
                      autoCorrect="off"
                      className="text-input"
                      name="image-tools-api-version"
                      onChange={(event) => handleConfigFieldChange('apiVersion', event.target.value)}
                      placeholder="v1 留空，旧版填写版本日期"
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
                          : reuseSavedKey && selectedSettingsProfile?.maskedApiKey
                            ? '留空则沿用当前密钥'
                            : '请输入当前环境的 API Key'
                      }
                      spellCheck={false}
                      type="text"
                      value={configDraft.apiKey}
                    />
                  </label>

                  {configDraft.capabilityModel?.startsWith('gpt-image-2.6') && <small className="settings-span-2">
                    2.6 兼容预设 · 支持自定义尺寸、透明背景、蒙版与多图编辑。只填写此部署明确支持的扩展字段，留空不发送。
                  </small>}
                  <label className="field compact-field settings-span-2">
                    <span>扩展透传参数 JSON（可选 · 如 GPT-Image 2.6 / FLUX 自定义字段）</span>
                    <input
                      autoCapitalize="off"
                      autoComplete="off"
                      autoCorrect="off"
                      className="text-input"
                      name="image-tools-extra-params"
                      onChange={(event) => handleConfigFieldChange('extraParamsText', event.target.value)}
                      placeholder='例如 {"moderation":"low","output_compression":90}'
                      spellCheck={false}
                      type="text"
                      value={configDraft.extraParamsText || ''}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="settings-note">
              <span>
                {sessionByokMode || serverServiceMeta?.canEdit === false
                  ? '临时试用：密钥随请求发往服务端，不保存为平台配置。刷新或关闭标签页后失效。'
                  : isWebBrowserMode ? '保存并设为当前后，使用平台默认连接的用户也会切换。只想自己试用，请选「仅当前会话」。' : '配置仅保存在当前设备，不会写入安装包或导出模板。'}
              </span>
            </div>

            <div className="settings-footer-bar">
              <div className="settings-footer-left">
                <button
                  className="secondary-btn slim"
                  disabled={configBusy || probeBusy}
                  onClick={handleConfigTest}
                  type="button"
                >
                  {probeBusy ? '探测中…' : '测试连接'}
                </button>
                {canManageModels && !sessionByokMode && <>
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
                  <button
                    className="toolbar-link danger"
                    disabled={
                      configBusy ||
                      configDraft.addDeployment || !settingsProfileId ||
                      settingsProfileId === 'env-default' ||
                      (serviceMeta?.profiles?.length || 0) <= 1
                    }
                    onClick={handleProfileDelete}
                    type="button"
                  >
                    删除环境
                  </button>
                </>}
              </div>

              {configNotice ? <div className="info-box" style={{ width: '100%', margin: '4px 0' }}>{configNotice}</div> : null}

              <div className="settings-footer-right">
                <button className="secondary-btn slim" disabled={configBusy || probeBusy} onClick={() => setSettingsOpen(false)} type="button">
                  取消
                </button>
                {canManageModels && !sessionByokMode && <>
                  <button
                    className="secondary-btn slim"
                    disabled={
                      configBusy ||
                      configDraft.addDeployment || !settingsProfileId ||
                      settingsProfileId === serviceMeta?.activeProfileId
                    }
                    onClick={() => handleProfileActivate()}
                    type="button"
                  >
                    使用所选环境
                  </button>
                  <button
                    className="secondary-btn slim"
                    disabled={configBusy || configDraft.addDeployment}
                    onClick={() => handleConfigSave({ saveAsNew: true })}
                    type="button"
                  >
                    另存为新环境
                  </button>
                </>}
                <button className="primary-btn slim" disabled={configBusy} onClick={() => handleConfigSave()} type="button">
                  {configBusy ? '保存中…' : (personalConnection || sessionByokMode) ? '仅在本次会话启用' : configDraft.addDeployment ? '添加并设为当前' : '保存并设为当前'}
                </button>
              </div>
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
