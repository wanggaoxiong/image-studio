import { deflateKnownServerBlobs } from '../assetIdentity.mjs'
import CloudJobs from './workflow/CloudJobs.jsx'
import { mergeCloudJob } from '../jobRecovery.mjs'
import {countInterrupted} from '../recoverySummary.mjs'
import { isLocalOnly } from '../api.js'
import ServiceCenter from './workflow/ServiceCenter.jsx'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import App from '../App.jsx'
import ToolbarMenu from './workflow/ToolbarMenu.jsx'
import WorkflowModal from './workflow/WorkflowModal.jsx'
import ProjectManager from './workflow/ProjectManager.jsx'
import BuildVersionDialog from './workflow/BuildVersionDialog.jsx'
import PrivateMembers from './workflow/PrivateMembers.jsx'
import AppearanceDialog from './workflow/AppearanceDialog.jsx'
import BrandLogoModal from './workflow/BrandLogoModal.jsx'
import AppDownloadModal, { writePwaInstallMeta } from './workflow/AppDownloadModal.jsx'
import EditionCenter from './workflow/EditionCenter.jsx'
import WorkspaceSettingsModal from './workflow/WorkspaceSettingsModal.jsx'
import PersonalAccountModal from './workflow/PersonalAccountModal.jsx'
import MobileLiteStudio from './workflow/MobileLiteStudio.jsx'
import WebAuthGate from './workflow/WebAuthGate.jsx'
import { RateCardModal, TodayStatusBadge } from './workflow/TodayStatusStrip.jsx'
import { apiFetch, unlockStudioAccess } from '../api.js'
import { projectStore, libraryStore, embedProjectImages } from '../projectStore.js'
import { loadHistoryEntries } from '../historyStore.js'
import { recoverWorkspace } from '../../shared/project-schema.mjs'
import { deriveBrandAccentCssVars, resolveEffectiveBrandAssets } from '../../shared/brand-logo.mjs'
import { detectBrowserEnvironment } from '../../shared/browser-install-guide.mjs'
import { formatCreditsFromMicros } from '../../shared/finops-estimator.mjs'

function detectUrlInviteToken() {
  if (typeof window === 'undefined') return ''
  const m = /^\/invite\/([1-9A-HJ-NP-Za-km-z]{14,36})\/?$/.exec(window.location.pathname)
  return m ? m[1] : ''
}

function detectUrlFirstLoginToken() {
  if (typeof window === 'undefined') return ''
  const m = /^\/first-login\/([1-9A-HJ-NP-Za-km-z]{16,36})\/?$/.exec(window.location.pathname)
  return m ? m[1] : ''
}

function detectInitialOrgView() {
  if (typeof window === 'undefined') return false
  return /^\/org\/?$/.test(window.location.pathname)
}

function readInitialTheme() {
  try { return localStorage.getItem('image-studio-theme') === 'dark' ? 'dark' : 'light' } catch { return 'light' }
}
export default function ProjectWorkspace() {
  const [arenaDraft, setArenaDraft] = useState(null)
  const [remotePending, setRemotePending] = useState(false)
  const [jobFocus, setJobFocus] = useState(null)
  const [jobsOpen, setJobsOpen] = useState(false)
  const [editorEpoch, setEditorEpoch] = useState(0)
  const [headerTarget,setHeaderTarget]=useState(null)
  const [theme,setTheme]=useState(readInitialTheme)
  const [privateMembersOpen, setPrivateMembersOpen] = useState(false)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const [personalAccent, setPersonalAccent] = useState('')
  const [logoModalOpen,setLogoModalOpen]=useState(false)
  const [downloadHubOpen,setDownloadHubOpen]=useState(false)
  const [rateModalOpen,setRateModalOpen]=useState(false)
  const [serviceOpen,setServiceOpen]=useState(false)
  const [editionOpen, setEditionOpen] = useState(false)
  const [workspaceSettingsOpen,setWorkspaceSettingsOpen]=useState(detectInitialOrgView)
  const [personalAccountOpen,setPersonalAccountOpen]=useState(false)
  const [isPhoneViewport,setIsPhoneViewport]=useState(()=>typeof window!=='undefined' && !window.desktopBridge && window.innerWidth<=767)
  const [mobileProOverride,setMobileProOverride]=useState(false)
  const [pendingInviteToken,setPendingInviteToken]=useState(detectUrlInviteToken)
  const [pendingFirstLoginToken,setPendingFirstLoginToken]=useState(detectUrlFirstLoginToken)
  const [authInfo,setAuthInfo]=useState(null)
  const [todaySummary,setTodaySummary]=useState(null)
  const summaryRequest = useRef(0)
  const [pwaPrompt,setPwaPrompt]=useState(null)
  const [isStandalonePwa,setIsStandalonePwa]=useState(()=>typeof window!=='undefined' && Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone === true))
  const [otaUpdateReady,setOtaUpdateReady]=useState(null)
  const [nativeReleaseUpdate,setNativeReleaseUpdate]=useState(null)
  const brandHashRef = useRef()
  brandHashRef.current = authInfo?.brandHash
  const initialBuildIdRef=useRef('')
  const ratesRevisionRef=useRef(0)
  const configRevisionRef=useRef(0)
  const syncChannelRef=useRef(null)
  const tabIdRef=useRef(()=>crypto.randomUUID())
  const [renaming,setRenaming]=useState(false)
  const [renameDraft,setRenameDraft]=useState('')
  const [interrupted,setInterrupted]=useState(0)
  const [recoveryDetails,setRecoveryDetails]=useState(false)
  const [library,setLibrary]=useState(null)
  const [managerOpen,setManagerOpen]=useState(false)
  const [versionOpen,setVersionOpen]=useState(false)
  const [accessPrompt,setAccessPrompt]=useState('')
  const [accessDraft,setAccessDraft]=useState('')
  const [accessBusy,setAccessBusy]=useState(false)
  const [accessError,setAccessError]=useState('')
  const [ready,setReady]=useState(false)
  const operationLock=useRef(false)
  const suspendedProject=useRef(null)
  const [project, setProject] = useState(null)
  const [projects, setProjects] = useState([])
  const [name, setName] = useState('')
  const [status, setStatus] = useState('正在读取项目…')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [restored, setRestored] = useState(false)
  const latest = useRef(null)
  const writer = useRef(Promise.resolve())
  const timer = useRef(null)
  const imageCache = useRef(new Map())
  const serverBlobMapRef = useRef(new Map())
  const busyRef = useRef(false)
  // Take the latest draft exactly once when changing shells, never the original load record.
  const [lite, setLite] = useState(isPhoneViewport)
  useEffect(() => {
    if (!busy && !switching && !busyRef.current) setLite(isPhoneViewport && !mobileProOverride)
  }, [busy, switching, isPhoneViewport, mobileProOverride])
  const editorWorkspace = useMemo(() => latest.current?.id === project?.id ? latest.current?.workspace : project?.workspace,
    [lite, editorEpoch, project?.id])
  const isWebTeamMode = authInfo?.studioMode === 'web' || authInfo?.studioMode === 'saas'
  const isSaasMode = authInfo?.studioMode === 'saas'
  const activeWs = isSaasMode ? authInfo?.activeWorkspace : null
  const effectiveMemberRole = activeWs?.memberRole || authInfo?.user?.role || 'owner'
  const expired = isSaasMode && activeWs?.id === authInfo?.period?.workspaceId && authInfo?.period?.status === 'read_only'
  const isViewerOnly = isWebTeamMode && (effectiveMemberRole === 'viewer' || expired)
  const product = authInfo?.product
  const isPlatformSuperadmin = product?.platform === true
  const canCustomBrand = product?.brand === true
  useEffect(() => {
    if (product?.licenseStatus !== 'active' || !product.expiresAt) return
    let wake
    const schedule = () => {
      const left = Date.parse(product.expiresAt) - Date.now()
      if (left > 0) { wake = setTimeout(schedule, Math.min(left, 86400000)); return }
      window.dispatchEvent(new Event('studio:license-expired'))
    }
    schedule()
    return () => clearTimeout(wake)
  }, [product?.licenseStatus, product?.expiresAt])
  const appearanceKey = `studio-accent:${authInfo?.user?.id || 'guest'}`
  useEffect(() => {
    let active = true
    setPersonalAccent('')
    async function load() {
      const color = window.desktopBridge?.accent ? await window.desktopBridge.accent() : localStorage.getItem(appearanceKey)
      if (active && /^#[a-f0-9]{6}$/i.test(color)) setPersonalAccent(color)
    }
    load().catch(() => {})
    return () => { active = false }
  }, [appearanceKey])
  const brandLogo = useMemo(() => authInfo?.brandSettings || (personalAccent ? { accentColor: personalAccent } : null),
    [authInfo?.brandSettings, personalAccent])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem('image-studio-theme', theme) } catch {}
    const colorVal = theme === 'dark' ? '#141416' : '#F7F7F8'
    document.querySelectorAll("meta[name='theme-color']").forEach((el) => el.setAttribute('content', colorVal))
    const accentVars = deriveBrandAccentCssVars(personalAccent || brandLogo?.accentColor || '#4B7BF5', theme)
    for (const [k, v] of Object.entries(accentVars)) {
      document.documentElement.style.setProperty(k, v)
    }
  }, [brandLogo?.accentColor, personalAccent, theme])

  // Cross-sandbox installed-device auto-registration + root `data-standalone` flag for iOS Standalone top-blur & bottom-dock clearance!
  useEffect(() => {
    document.documentElement.dataset.standalone = isStandalonePwa ? 'true' : 'false'
    if (!isStandalonePwa || !authInfo?.authenticated) return
    const env = detectBrowserEnvironment(
      typeof navigator !== 'undefined' ? navigator.userAgent : '',
      typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
    )
    if (!env.os || authInfo?.installedDevices?.includes(env.os)) return
    apiFetch('/api/user/installed-device', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ os: env.os }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.installedDevices)) {
          setAuthInfo((prev) => (prev ? { ...prev, installedDevices: d.installedDevices } : prev))
        }
      })
      .catch(() => {})
  }, [authInfo?.authenticated, authInfo?.installedDevices, isStandalonePwa])

  const resolvedBrand = useMemo(
    () => resolveEffectiveBrandAssets(brandLogo, theme),
    [brandLogo, theme],
  )

  useEffect(() => {
    const activeBrandName = resolvedBrand.brandName
    document.title = name ? `${name} · ${activeBrandName}` : activeBrandName
    const iconHref = resolvedBrand.faviconUrl
    let link = document.querySelector("link[rel='icon']")
    if (!link) {
      link = document.createElement('link')
      link.rel = 'icon'
      document.head.appendChild(link)
    }
    link.type = iconHref.startsWith('data:image/svg+xml') || iconHref.endsWith('.svg')
      ? 'image/svg+xml'
      : 'image/png'
    link.sizes = 'any'
    if (link.getAttribute('href') !== iconHref) {
      link.setAttribute('href', iconHref)
    }

    const touchHref = brandLogo?.icon192DataUrl || `/apple-touch-icon.png?v=${encodeURIComponent(activeBrandName)}`
    const touchLink = document.querySelector("link[rel='apple-touch-icon']")
    if (touchLink) touchLink.href = touchHref
  }, [brandLogo?.icon192DataUrl, name, resolvedBrand])

  useEffect(() => {
    const onBeforeInstall = (e) => { e.preventDefault(); setPwaPrompt(e) }
    const onAppInstalled = () => { setPwaPrompt(null); setIsStandalonePwa(true) }
    const onViewportResize = () => {
      if (!window.desktopBridge) setIsPhoneViewport(window.innerWidth <= 767)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onAppInstalled)
    window.addEventListener('resize', onViewportResize)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onAppInstalled)
      window.removeEventListener('resize', onViewportResize)
    }
  }, [])

  const refreshTodaySummary = useCallback(() => {
    const requestId = ++summaryRequest.current
    apiFetch('/api/finops/today').then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (d && requestId === summaryRequest.current) {
        setTodaySummary(d)
        if (d.ratesRevision) ratesRevisionRef.current = d.ratesRevision
      }
    }).catch(() => {})
  }, [])

  useEffect(() => {
    const recovered = () => {
      setError('本地服务已恢复。请在任务列表核对中断结果，不会自动重复提交。')
      refreshTodaySummary()
    }
    window.addEventListener('studio:recovered', recovered)
    window.addEventListener('studio:model-changed', refreshTodaySummary)
    return () => {
      window.removeEventListener('studio:recovered', recovered)
      window.removeEventListener('studio:model-changed', refreshTodaySummary)
    }
  }, [refreshTodaySummary])

  const recordBlobPointers = useCallback((pointers) => {
    if (!Array.isArray(pointers)) return
    for (const item of pointers) {
      if (item?.fp && typeof item.blobUri === 'string' && item.blobUri.startsWith('blob://')) {
        serverBlobMapRef.current.set(item.fp, item.blobUri)
      }
    }
  }, [])

  const activeStore = useCallback(() => {
    if (!isWebTeamMode) return projectStore
    return {
      async catalog() {
        const res = await apiFetch('/api/web-projects')
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || '项目列表读取失败')
        const lib = await libraryStore.read()
        return { projects: data.projects || [], library: lib }
      },
      async list(options) {
        const res = await apiFetch(`/api/web-projects${options?.includeBytes ? '?includeBytes=1' : ''}`)
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || '读取项目失败')
        return data.projects || []
      },
      async load(id) {
        const res = await apiFetch(`/api/web-projects/${encodeURIComponent(id)}`)
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || '加载项目失败')
        recordBlobPointers(data.blobPointers)
        return data
      },
      async save(input) {
        const leanInput = {
          ...input,
          workspace: await deflateKnownServerBlobs(input.workspace, serverBlobMapRef.current),
        }
        const postOnce = async () => {
          const res = await apiFetch('/api/web-projects', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(leanInput),
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok) {
            throw Object.assign(new Error(data.error || '保存项目失败'), { status: res.status })
          }
          recordBlobPointers(data.blobPointers)
          return data
        }
        try {
          return await postOnce()
        } catch (err) {
          // Bounded 1x retry on mobile Wi-Fi ECONNRESET / transient socket drop (never retry 4xx auth/conflict)
          if (!err.status || err.status >= 500) {
            await new Promise((r) => setTimeout(r, 350))
            return postOnce()
          }
          throw err
        }
      },
      async mutate(input) {
        const res = await apiFetch('/api/web-projects/mutate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || '项目操作失败')
        return data
      },
    }
  }, [isWebTeamMode, recordBlobPointers])

  const save = useCallback(() => {
    clearTimeout(timer.current)
    const task = writer.current.catch(() => {}).then(async () => {
      if (isViewerOnly) return
      const state = latest.current
      if (!state || suspendedProject.current===state.id || state.savedSequence === state.sequence) return
      const sequence = state.sequence
      const id = state.id
      setStatus('保存中…')
      const workspace = await embedProjectImages(state.workspace, imageCache.current)
      const result = await activeStore().save({ id, name: state.name, revision: state.revision, workspace })
      if (latest.current?.id !== id) return
      latest.current.revision = result.revision
      latest.current.savedSequence = sequence
      setStatus(latest.current.sequence === sequence ? (isWebTeamMode ? '已保存到云端' : '已保存到本机') : '有更改，等待保存')
      setError('')
      setProjects((items) => [result, ...items.filter((item) => item.id !== id)])
      try {
        syncChannelRef.current?.postMessage({
          tabId: typeof tabIdRef.current === 'function' ? (tabIdRef.current = tabIdRef.current()) : tabIdRef.current,
          projectId: id,
          revision: result.revision,
        })
      } catch {}
    }).catch((cause) => {
      setError(`项目未保存：${cause.message}`)
      setStatus('保存失败')
      throw cause
    })
    writer.current = task
    return task
  }, [activeStore, isViewerOnly, isWebTeamMode])
  const apply = useCallback((record, isRestored) => {
    setRemotePending(false)
    setArenaDraft(draft => draft?.projectId === record.id ? draft : null)
    const workspace = recoverWorkspace(record.workspace)
    latest.current = { ...record, workspace, sequence: 0, savedSequence: record.revision ? 0 : -1 }
    imageCache.current.clear()
    setName(record.name)
    setEditorEpoch(n => n + 1)
    setProject({ ...record, workspace })
    setRestored(isRestored);setRecoveryDetails(false)
    setInterrupted(countInterrupted(workspace))
    setStatus(record.revision ? '已恢复' : '已恢复，等待保存')
    setError('')
  }, [])

  const bootWorkspace = useCallback(async (currentAuth) => {
    serverBlobMapRef.current.clear()
    ++summaryRequest.current
    setTodaySummary(null)
    const isRemoteAuth = currentAuth?.studioMode === 'web' || currentAuth?.studioMode === 'saas'
    const store = isRemoteAuth
      ? {
          catalog: async () => {
            const res = await apiFetch('/api/web-projects')
            const data = await res.json()
            if (!res.ok) throw new Error(data.error || '项目读取失败')
            return { projects: data.projects || [], library: await libraryStore.read() }
          },
          load: async (id) => {
            const res = await apiFetch(`/api/web-projects/${encodeURIComponent(id)}`)
            const data = await res.json()
            if (!res.ok) throw new Error(data.error || '加载失败')
            recordBlobPointers(data.blobPointers)
            return data
          },
          save: projectStore.save,
        }
      : projectStore

    const catalog = await store.catalog()
    let state = catalog.library
    setProjects(catalog.projects)
    setLibrary(state)
    const active = catalog.projects.filter((item) => !item.deletedAt)
    if (active.length) {
      try {
        const record = await store.load(active[0].id)
        apply(record, true)
      } catch (cause) {
        setError(`上次项目未能恢复：${cause.message} 可从列表打开其他项目；原文件未覆盖。`)
      }
    } else if (isRemoteAuth) {
      // SaaS / Web mode: 0-click direct entry into a clean in-memory draft canvas (no intermediate empty box!)
      const freshDraft = { id: crypto.randomUUID(), name: '未命名项目', revision: 0, workspace: { schemaVersion: 1 } }
      apply(freshDraft, false)
      setStatus('就绪')
    } else {
      latest.current = null
      setProject(null)
      setName('')
      if (!isRemoteAuth && !state.initialized && !catalog.projects.length) {
        const history = await loadHistoryEntries()
        if (history.length) {
          const record = { id: crypto.randomUUID(), name: '原有历史', revision: 0, workspace: { schemaVersion: 1, history } }
          const saved = await store.save(record)
          apply({ ...record, revision: saved.revision }, true)
          setProjects([saved])
        }
      }
    }
    if (!state.initialized) state = await libraryStore.update({ type: 'initialize' })
    if (isRemoteAuth) {
      const tplRes = await apiFetch('/api/user/templates').catch(() => null)
      if (tplRes?.ok) {
        const tplData = await tplRes.json().catch(() => ({}))
        const cloudList = Array.isArray(tplData.templates) ? tplData.templates : []
        if (cloudList.length > 0) {
          const seenIds = new Set((state.templates || []).map((t) => t.id))
          const merged = [...(state.templates || [])]
          for (const ct of cloudList) {
            if (ct?.id && ct?.settings && !seenIds.has(ct.id)) {
              seenIds.add(ct.id)
              merged.push({ id: ct.id, name: ct.name, category: ct.category || 'general', settings: ct.settings })
            }
          }
          state = { ...state, templates: merged }
        }
      }
    }
    setLibrary(state)
    setReady(true)
    if (!active.length) setStatus('请选择或新建项目')
    refreshTodaySummary()
  }, [apply, refreshTodaySummary])

  useEffect(() => {
    let ignore = false
    async function init() {
      try {
        const authRes = await apiFetch('/api/auth/status').catch(() => null)
        let authData = authRes && authRes.ok ? await authRes.json() : { studioMode: 'desktop', initialized: true, authenticated: true }
        if (ignore) return

        const isRemoteAuth = authData.studioMode === 'web' || authData.studioMode === 'saas'
        const invToken = detectUrlInviteToken()
        if (isRemoteAuth && authData.authenticated && !authData.requiresPasswordChange && invToken) {
          const joinRes = await apiFetch('/api/workspaces/current/accept-invite', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: invToken }),
          }).catch(() => null)
          if (joinRes?.ok) {
            authData = await (await apiFetch('/api/auth/status')).json()
          }
          setPendingInviteToken('')
          try { window.history.replaceState(null, '', '/') } catch {}
        }

        setAuthInfo(authData)
        if (isRemoteAuth && (!authData.authenticated || authData.requiresPasswordChange)) {
          setStatus(authData.requiresPasswordChange ? '请设置新口令' : '请登录工作台')
          return
        }
        await bootWorkspace(authData)
      } catch (cause) {
        if (!ignore) {
          setError(`无法恢复项目：${cause.message}`)
          setStatus('恢复失败，未覆盖原文件')
        }
      }
    }
    init()
    const onUnlocked = () => { init() }
    window.addEventListener('studio:access-unlocked', onUnlocked)
    return () => {
      ignore = true
      clearTimeout(timer.current)
      window.removeEventListener('studio:access-unlocked', onUnlocked)
    }
  }, [bootWorkspace])

  const changed = useCallback((workspace, options = {}) => {
    if (!latest.current || suspendedProject.current===latest.current.id) return
    if (options.silent) {
      // Ephemeral UI tab/pagination state: keep memory snapshot current without triggering background disk I/O!
      latest.current = { ...latest.current, workspace }
      return
    }
    latest.current = { ...latest.current, workspace, sequence: latest.current.sequence + 1 }
    setInterrupted(countInterrupted(workspace))
    clearTimeout(timer.current)
    // 2.5s idle-coalesced background save + requestIdleCallback prevents main-thread jank during strokes/typing!
    timer.current = setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => { save().catch(() => {}) }, { timeout: 1200 })
      } else {
        save().catch(() => {})
      }
    }, 2500)
  }, [save])
  const checkpoint = useCallback(async (workspace) => {
    changed(workspace)
    await save()
  }, [changed, save])
  const onBusy = useCallback((value) => { busyRef.current = value; setBusy(value);window.desktopBridge?.projects?.setBusy(value).catch(cause=>setError(cause.message)) }, [])

  async function exportCloudSnapshot() {
    try {
      const response = await apiFetch(`/api/web-projects/${encodeURIComponent(project.id)}`)
      if (!response.ok) throw new Error('无法读取已保存的项目')
      const record = await response.json()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([JSON.stringify({ name: record.name, workspace: record.workspace })], { type: 'application/json' }))
      link.download = `studio-${project.id}.json`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch (e) { setError(e.message) }
  }

  async function restoreCloudJob(job, options) {
    const current = latest.current
    if (busyRef.current || operationLock.current || isViewerOnly || !current) throw new Error('工作台忙，请稍候。')
    operationLock.current = true
    try {
      const workspace = await mergeCloudJob(current.workspace, current.id, job, options)
      if (workspace === current.workspace) return false
      if (current !== latest.current) throw new Error('项目已变更，请重新找回。')
      changed(workspace)
      const pending = latest.current
      try { await save() }
      catch (cause) {
        // Never autosave an invisible, failed recovery over the current editor.
        if (latest.current === pending) latest.current = current
        throw cause
      }
      setProject(prev => ({ ...prev, workspace }))
      setEditorEpoch(n => n + 1)
      return true
    } finally { operationLock.current = false }
  }

  async function switchProject(id) {
    if (busyRef.current || operationLock.current) return
    operationLock.current=true
    setSwitching(true)
    try {
      await save()
      const record = id ? await activeStore().load(id) : { id: crypto.randomUUID(), name: '未命名项目', revision: 0, workspace: { schemaVersion: 1 } }
      if(record.deletedAt)throw new Error('项目已删除，请先在管理项目中恢复。')
      apply(record, Boolean(id));setManagerOpen(false)
    } catch (cause) { setError(`未切换项目：${cause.message}`) }
    finally { operationLock.current=false;setSwitching(false) }
  }
  const updateTemplates=useCallback(async command=>{
    const state=await libraryStore.update(command);setLibrary(state)
    if (isWebTeamMode) {
      if (command?.type === 'add' && Array.isArray(command.templates)) {
        for (const tpl of command.templates) {
          apiFetch('/api/user/templates', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(tpl),
          }).catch(() => {})
        }
      } else if (command?.type === 'remove' && command.id) {
        apiFetch('/api/user/templates', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: command.id }),
        }).catch(() => {})
      }
    }
    return state.templates
  },[isWebTeamMode])
  async function refreshProjects(){
    try{setProjects(await activeStore().list({includeBytes:true}));setError('')}catch(cause){setError(cause.message)}
  }
  async function openManager(){
    if(busyRef.current || operationLock.current)return
    operationLock.current=true;setSwitching(true)
    try{await save();setProjects(await activeStore().list({includeBytes:true}));setManagerOpen(true);setError('')}
    catch(cause){setError(cause.message)}finally{operationLock.current=false;setSwitching(false)}
  }
  async function manageProject(item,action,fields={}){
    if(busyRef.current || operationLock.current)return false
    operationLock.current=true;setSwitching(true);setError('')
    try{
      clearTimeout(timer.current);await save();await save()
      const current=latest.current?.id===item.id
      const revision=current?latest.current.revision:item.revision
      if(current)suspendedProject.current=item.id
      const result=await activeStore().mutate({id:item.id,revision,action,...fields})
      if(current && action==='trash'){
        // Detach autosave before publishing the empty workspace. No new project is created.
        clearTimeout(timer.current);latest.current=null;setProject(null);setName('');setRestored(false);imageCache.current.clear();setStatus('项目已移入最近删除')
      }else if(current && action==='rename'){
        latest.current={...latest.current,name:result.name,revision:result.revision};setName(result.name);setProject(value=>({...value,name:result.name,revision:result.revision}))
      }else if(current && action==='set-visibility'){
        latest.current={...latest.current,visibility:result.visibility,revision:result.revision};setProject(value=>({...value,visibility:result.visibility,revision:result.revision}))
      }
      setProjects(await activeStore().list({includeBytes:true}));setLibrary(await libraryStore.read());return true
    }catch(cause){setError(`项目操作失败：${cause.message}`);return false}
    finally{suspendedProject.current=null;operationLock.current=false;setSwitching(false)}
  }
  const prepareClose = useCallback(async () => {
    if (busyRef.current && !window.confirm('任务仍在处理中。退出会中断本地等待，云端可能继续处理或计费。保存项目并退出？')) return false
    try {
      await save()
      // Capture changes that arrived while the first write was awaiting disk.
      await save()
      return true
    } catch { return false }
  }, [save])
  useEffect(() => {
    const off = window.desktopBridge?.projects?.onBeforeClose(prepareClose)
    const beforeUnload = (event) => {
      if (busyRef.current || (latest.current && latest.current.sequence !== latest.current.savedSequence)) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    const onBeforeUnloadFlush = () => {
      if (latest.current && latest.current.sequence !== latest.current.savedSequence) {
        save().catch(() => {})
      }
    }
    window.addEventListener('pagehide', onBeforeUnloadFlush)
    if (!off) window.addEventListener('beforeunload', beforeUnload)
    const shortcut = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault(); save().catch(() => {})
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => { off?.(); window.removeEventListener('pagehide', onBeforeUnloadFlush); window.removeEventListener('beforeunload', beforeUnload); window.removeEventListener('keydown', shortcut) }
  }, [prepareClose, save])

  useEffect(()=>{
    const onRequired=event=>{setAccessPrompt(event.detail?.message || '请输入访问口令以解锁 Web 工作台');setAccessError('')}
    const onUnlocked=()=>{setAccessPrompt('');setAccessDraft('');setAccessError('')}
    window.addEventListener('studio:access-required',onRequired)
    window.addEventListener('studio:access-unlocked',onUnlocked)
    return()=>{window.removeEventListener('studio:access-required',onRequired);window.removeEventListener('studio:access-unlocked',onUnlocked)}
  },[])
  async function submitAccess(event){
    event.preventDefault();if(!accessDraft.trim() || accessBusy)return
    setAccessBusy(true);setAccessError('')
    try{await unlockStudioAccess(accessDraft)}
    catch(cause){setAccessError(cause.message || '访问口令验证失败')}
    finally{setAccessBusy(false)}
  }
  useEffect(()=>{
    if(!restored || interrupted)return
    const timer=setTimeout(()=>setRestored(false),4500)
    return()=>clearTimeout(timer)
  },[restored,interrupted,project?.id])
  async function renameCurrent(){
    const value=renameDraft.trim();if(!value || !latest.current)return
    latest.current.name=value;setName(value);changed(latest.current.workspace)
    try{await save();setRenaming(false)}catch{/* Preserve the draft and persistent save error. */}
  }
  const applyCustomLogo = async (logoSpec) => {
    if (!canCustomBrand) throw new Error('当前版本或角色不支持修改品牌')
    const res = await apiFetch('/api/brand', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brandSettings: logoSpec, workspaceId: activeWs?.id }),
    })
    const data = await res.json()
    if (!res.ok || !data.ok || !data.brandSettings) throw new Error(data.error || '未收到保存确认')
    setAuthInfo(prev => !isSaasMode || prev?.activeWorkspace?.id === activeWs?.id ? { ...prev, brandSettings: data.brandSettings, brandHash: data.brandHash } : prev)
    const manifest = document.querySelector("link[rel='manifest']")
    if (manifest && !isSaasMode) manifest.href = `/manifest.webmanifest?v=${encodeURIComponent(data.brandHash)}`
  }

  const handleSwitchTenantWorkspace = async (targetWorkspaceId) => {
    if (!targetWorkspaceId || busyRef.current || operationLock.current) return
    setSwitching(true)
    try {
      await save()
      const res = await apiFetch('/api/workspaces/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: targetWorkspaceId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '切换空间失败')
      const statusRes = await apiFetch('/api/auth/status')
      if (!statusRes.ok) throw new Error('请刷新以重新读取空间权限')
      const nextAuth = await statusRes.json()
      if (nextAuth.activeWorkspace?.id !== targetWorkspaceId) throw new Error('空间已变更，请刷新工作台')
      setAuthInfo(nextAuth)
      await bootWorkspace(nextAuth)
    } catch (err) {
      setError(`切换空间未成功：${err.message}`)
    } finally {
      setSwitching(false)
    }
  }

  const refreshAuthAndWorkspaces = useCallback(async () => {
    const res = await apiFetch('/api/auth/status').catch(() => null)
    if (res?.ok) {
      const next = await res.json()
      setAuthInfo(next)
      await bootWorkspace(next)
    }
  }, [bootWorkspace])

  const purgeServiceWorkerAndReload = useCallback(async () => {
    try { await save() } catch { return }
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        await new Promise((resolve) => {
          const ch = new MessageChannel()
          const timerId = setTimeout(resolve, 600)
          ch.port1.onmessage = () => { clearTimeout(timerId); resolve() }
          navigator.serviceWorker.controller.postMessage({ type: 'PURGE_AND_ACTIVATE' }, [ch.port2])
        })
      }
    } catch {}
    if (busyRef.current || operationLock.current || latest.current?.sequence !== latest.current?.savedSequence || document.querySelector('[role="dialog"],dialog[open]')) return
    window.location.reload()
  }, [save])

  // Three-Layer Lossless OTA Engine:
  // Layer 1: `<1s` zero-reload price & config sync on foreground wake (`visibilitychange` / `focus`) + 3min heartbeat
  // Layer 2: Lossless Web/PWA code hot-reload when completely idle, or gentle top-bar update pill when busy/editing
  // Layer 3: Native Electron desktop GitHub Release update check
  useEffect(() => {
    let disposed = false
    const checkSystemPulse = async () => {
      const res = await apiFetch('/api/system/pulse').catch(() => null)
      if (!res?.ok || disposed) return
      const pulse = await res.json().catch(() => null)
      if (!pulse || disposed) return
      if (pulse.product) setAuthInfo(prev => prev?.authenticated && (prev.activeWorkspace?.id || '') === pulse.product.workspaceId
        ? { ...prev, period: pulse.period, product: pulse.product,
          ...(pulse.product.planTier && prev.activeWorkspace?.planTier !== pulse.product.planTier ? {
            activeWorkspace: { ...prev.activeWorkspace, planTier: pulse.product.planTier },
            workspaces: prev.workspaces?.map(ws => ws.id === pulse.product.workspaceId ? { ...ws, planTier: pulse.product.planTier } : ws),
          } : {}) } : prev)

      if (!initialBuildIdRef.current && pulse.appBuildId) {
        initialBuildIdRef.current = pulse.appBuildId
      }
      if (!ratesRevisionRef.current && pulse.ratesRevision) {
        ratesRevisionRef.current = pulse.ratesRevision
      }
      if (!configRevisionRef.current && pulse.configRevision) {
        configRevisionRef.current = pulse.configRevision
      }

      // Layer 1: Zero-reload Credit Pricing & Config hot sync
      const ratesChanged = pulse.ratesRevision && pulse.ratesRevision !== ratesRevisionRef.current
      const configChanged = pulse.configRevision && pulse.configRevision !== configRevisionRef.current
      const brandChanged = brandHashRef.current && pulse.brandHash && pulse.brandHash !== brandHashRef.current
      if (ratesChanged || configChanged || brandChanged) {
        ratesRevisionRef.current = pulse.ratesRevision || ratesRevisionRef.current
        configRevisionRef.current = pulse.configRevision || configRevisionRef.current
        refreshTodaySummary()
        window.dispatchEvent(new CustomEvent('studio:rates-updated', { detail: pulse }))
        if (configChanged || brandChanged) {
          apiFetch('/api/auth/status').then((r) => (r.ok ? r.json() : null)).then((next) => {
            if (next && !disposed) {
              setAuthInfo(prev => prev?.user?.id === next.user?.id && prev?.activeWorkspace?.id === next.activeWorkspace?.id ? next : prev)
            }
          }).catch(() => {})
        }
      }

      // Layer 2: Installed PWA / Web App UI bundle OTA
      if (
        !window.desktopBridge &&
        initialBuildIdRef.current &&
        pulse.appBuildId &&
        pulse.appBuildId !== initialBuildIdRef.current
      ) {
        const activeTag = typeof document !== 'undefined' ? document.activeElement?.tagName : ''
        const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag)
        const hasOpenModal = typeof document !== 'undefined' && Boolean(document.querySelector('[role="dialog"],dialog[open]'))
        const isCompletelyIdle = !busyRef.current && !operationLock.current && !isTyping && !hasOpenModal && latest.current?.sequence === latest.current?.savedSequence
        if (isCompletelyIdle) {
          purgeServiceWorkerAndReload()
        } else {
          setOtaUpdateReady(pulse)
        }
      }
    }

    checkSystemPulse()
    const onWake = () => {
      if (document.visibilityState === 'visible') checkSystemPulse()
    }
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', checkSystemPulse)
    window.addEventListener('studio:license-expired', checkSystemPulse)
    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible') checkSystemPulse()
    }, 180_000)

    // Layer 3: Native Electron Desktop Release Check (0 code-signing cert required)
    if (typeof window !== 'undefined' && window.desktopBridge) {
      isLocalOnly().then(local => local ? null : apiFetch('/api/admin/releases')).then((r) => (r?.ok ? r.json() : null)).then(async (relData) => {
        if (disposed || !relData?.releases?.length) return
        const vRes = await apiFetch('/api/system/version').catch(() => null)
        const vJson = vRes?.ok ? await vRes.json() : null
        const currVer = String(vJson?.version || '').replace(/^v/, '')
        const latestRel = relData.releases.find((r) => !r.prerelease) || relData.releases[0]
        const latestVer = String(latestRel?.tag || '').replace(/^v/, '')
        if (currVer && latestVer && latestVer !== currVer && latestVer.localeCompare(currVer, undefined, { numeric: true }) > 0) {
          setNativeReleaseUpdate({ version: latestVer, url: latestRel.htmlUrl })
        }
      }).catch(() => {})
    }

    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', checkSystemPulse)
      window.removeEventListener('studio:license-expired', checkSystemPulse)
      clearInterval(intervalId)
    }
  }, [purgeServiceWorkerAndReload, refreshTodaySummary])

  const triggerPwaInstallWithMeta = async (installMeta) => {
    if (!pwaPrompt) return false
    pwaPrompt.prompt()
    const choice = await pwaPrompt.userChoice?.catch(() => null)
    if (!choice || choice.outcome === 'accepted') {
      writePwaInstallMeta(installMeta)
      setPwaPrompt(null)
      return true
    }
    return false
  }

  const handleWebLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {})
    setProject(null)
    setArenaDraft(null)
    setProjects([])
    setReady(false)
    setAuthInfo((curr) => (curr ? { ...curr, authenticated: false, user: null, activeWorkspace: null, product: null, brandSettings: null } : curr))
  }

  // apply() remounts the editor. Never discard dialog-local drafts (e.g. the arena
  // prompt) on a background save, including when a dialog opens during a read.
  useEffect(() => {
    if (!project?.id) return
    let disposed = false, observer, deferredRevision = 0, retry
    const myId = typeof tabIdRef.current === 'function' ? (tabIdRef.current = tabIdRef.current()) : tabIdRef.current
    const ch = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('image-studio-project-sync') : null
    syncChannelRef.current = ch
    const modalOpen = () => document.querySelector('[role="dialog"],dialog[open]')
    function defer(revision) {
      if (!modalOpen()) return false
      if (revision) setRemotePending(true)
      deferredRevision = Math.max(deferredRevision, revision)
      if (!observer) {
        observer = new MutationObserver(() => {
          if (modalOpen()) return
          observer.disconnect()
          observer = null
          setRemotePending(false)
          const pending = deferredRevision
          deferredRevision = 0
          retry = setTimeout(() => checkRevision(pending), 0)
        })
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] })
      }
      return true
    }
    async function checkRevision(revision = 0) {
      const cur = latest.current
      if (disposed || !cur?.revision || cur.id !== project.id || (revision && revision <= cur.revision)) return
      const blocked = () => disposed || latest.current !== cur || defer(revision) || operationLock.current || busyRef.current
      if (revision && blocked()) return
      try {
        const store = activeStore()
        if (!revision) {
          const remote = (await store.list()).find(x => x.id === cur.id)
          if (!remote || remote.deletedAt || remote.revision <= cur.revision) return
          revision = remote.revision
          if (blocked()) return
        }
        if (cur.savedSequence !== cur.sequence) { setError('项目已被更新，本机修改尚未合并。'); return }
        const fresh = await store.load(cur.id)
        if (!blocked() && !fresh.deletedAt && fresh.revision > cur.revision && cur.savedSequence === cur.sequence) apply(fresh, false)
      } catch { /* The next foreground or reconnect check will retry the read. */ }
    }
    if (ch) ch.onmessage = ({data}) => {
      if (data?.tabId !== myId && data?.projectId === project.id && Number.isSafeInteger(data.revision)) checkRevision(data.revision)
    }
    const onWake = () => { if (isWebTeamMode && !document.hidden) checkRevision() }
    window.addEventListener('focus', onWake)
    window.addEventListener('online', onWake)
    document.addEventListener('visibilitychange', onWake)
    return () => {
      disposed = true
      observer?.disconnect()
      clearTimeout(retry)
      syncChannelRef.current = null
      ch?.close()
      window.removeEventListener('focus', onWake)
      window.removeEventListener('online', onWake)
      document.removeEventListener('visibilitychange', onWake)
    }
  }, [isWebTeamMode, project?.id, activeStore, apply])

  async function reloadLatestFromDisk() {
    if (!latest.current?.id || busyRef.current) return
    setSwitching(true)
    try {
      const fresh = await activeStore().load(latest.current.id)
      apply(fresh, false)
      setError('')
    } catch (cause) {
      setError(`读取最新版本失败：${cause.message}`)
    } finally {
      setSwitching(false)
    }
  }

  async function forceOverwriteCurrentSave() {
    if (!latest.current?.id || busyRef.current || isViewerOnly) return
    try {
      const fresh = await activeStore().load(latest.current.id)
      latest.current.revision = fresh.revision
      latest.current.sequence += 1
      await save()
    } catch (cause) {
      setError(`覆盖保存未成功：${cause.message}`)
    }
  }

  const effectiveBrandName = resolvedBrand.brandName
  const effectiveLogoUrl = resolvedBrand.logoUrl
  const isRevisionConflict = /已被更新/.test(error)

  if ((pendingFirstLoginToken || (isWebTeamMode && (!authInfo.authenticated || authInfo.requiresPasswordChange))) && !accessPrompt) {
    return (
      <div className="project-workspace">
        <WebAuthGate
          initialized={authInfo?.initialized !== false}
          studioMode={authInfo?.studioMode || 'web'}
          otpChannels={authInfo?.otpChannels || null}
          forcePasswordChange={Boolean(!pendingFirstLoginToken && authInfo?.authenticated && authInfo?.requiresPasswordChange)}
          firstLoginToken={pendingFirstLoginToken}
          inviteToken={pendingInviteToken}
          brandLogo={brandLogo}
          onLogout={authInfo?.authenticated ? handleWebLogout : null}
          onAuthenticated={async (payload) => {
            if (pendingFirstLoginToken || pendingInviteToken) {
              setPendingFirstLoginToken('')
              setPendingInviteToken('')
              try { window.history.replaceState(null, '', '/') } catch {}
            }
            const statusRes = await apiFetch('/api/auth/status').catch(() => null)
            const freshAuth = statusRes?.ok
              ? await statusRes.json()
              : {
                  ...authInfo,
                  initialized: true,
                  authenticated: true,
                  requiresPasswordChange: Boolean(payload?.requiresPasswordChange || payload?.user?.mustChangePassword),
                  user: payload?.user || payload,
                  activeWorkspace: payload?.activeWorkspace || authInfo?.activeWorkspace,
                  workspaces: payload?.workspaces || authInfo?.workspaces || [],
                }
            setAuthInfo(freshAuth)
            if (!freshAuth.requiresPasswordChange) {
              await bootWorkspace(freshAuth)
            }
          }}
        />
      </div>
    )
  }

  return (
    <div className={`project-workspace${isStandalonePwa ? ' is-standalone-pwa' : ''}`}>
      <header className="project-bar studio-appbar" aria-label="项目管理">
        <button
          type="button"
          className="compact-brand"
          aria-label={effectiveBrandName}
          title={canCustomBrand ? '点击定制品牌 Logo 与全站换肤' : effectiveBrandName}
          onClick={() => { if (canCustomBrand) setLogoModalOpen(true) }}
        >
          <img src={effectiveLogoUrl} alt="" className={`compact-brand-img ${!brandLogo?.customUploadedUrl && resolvedBrand.badgeStyle === 'pure-symbol' ? 'is-pure-symbol' : ''}`} aria-hidden="true" />
          <span>{effectiveBrandName}</span>
        </button>

        {isSaasMode && activeWs && (
          <ToolbarMenu
            ariaLabel="切换工作空间"
            align="left"
            className="workspace-switcher-trigger"
            label={
              <>
                <span className="workspace-current-name">{activeWs.name}</span>
                <kbd>{activeWs.planTier}</kbd>
                <span aria-hidden="true">⌄</span>
              </>
            }
          >
            {(close) => (
              <>
                <span className="popover-heading">
                  切换空间（当前可用 ⚡ {formatCreditsFromMicros(activeWs.creditBalanceMicros)}）
                </span>
                {(authInfo?.workspaces || []).map((ws) => (
                  <button
                    key={ws.id}
                    disabled={switching || ws.id === activeWs.id}
                    onClick={() => { close(); handleSwitchTenantWorkspace(ws.id) }}
                  >
                    <span>{ws.name}</span>
                    <kbd>{ws.id === activeWs.id ? '当前' : ws.planTier}</kbd>
                  </button>
                ))}
                <div className="popover-divider" />
                <button onClick={() => { close(); setWorkspaceSettingsOpen(true) }}>
                  空间成员、密钥与新建空间…
                </button>
              </>
            )}
          </ToolbarMenu>
        )}

        <ToolbarMenu ariaLabel="项目菜单" align="left" className="project-switcher" disabled={!ready || switching} label={<><span className="project-current-name" title={name || '选择项目'}>{project?name || '未命名项目':'选择项目'}</span><span aria-hidden="true">⌄</span></>}>
          {close=><><span className="popover-heading">当前工作项目</span>
          <label className="popover-field">快速切换项目<select aria-label="打开项目" value={project?.id || ''} disabled={!ready || busy || switching} onChange={event=>{close();switchProject(event.target.value)}}><option value="" disabled>打开项目…</option>{project && !projects.some(item=>item.id===project.id) && <option value={project.id}>{name || '未命名项目'}</option>}{projects.filter(item=>!item.deletedAt).map(item=><option key={item.id} value={item.id}>{item.name} · {item.assetCount || 0} 素材 / {item.resultCount || 0} 结果</option>)}</select></label>
          <button aria-label="保存项目" disabled={!project || switching || isViewerOnly} onClick={()=>{close();save().catch(()=>{})}}>立即保存 <kbd>⌘S</kbd></button>
          <button disabled={!project || switching || isViewerOnly} onClick={()=>{close();setRenameDraft(name);setRenaming(true)}}>重命名项目</button>
          {isSaasMode && activeWs?.kind === 'team' && project && (
            <button
              disabled={switching || isViewerOnly}
              onClick={() => {
                close()
                manageProject(project, 'set-visibility', { visibility: project.visibility === 'workspace' ? 'private' : 'workspace' })
              }}
            >
              <span>{project.visibility === 'workspace' ? '已共享至企业项目库' : '设为企业共享项目'}</span>
              <kbd>{project.visibility === 'workspace' ? '企业资产' : '个人草稿'}</kbd>
            </button>
          )}
          <div className="popover-divider"/>
          <button disabled={!ready || busy || switching || isViewerOnly} onClick={()=>{close();switchProject('')}}>新建项目</button>
          <button disabled={!ready || busy || switching} onClick={()=>{close();openManager()}}>管理项目</button>
          {isPhoneViewport && isSaasMode && activeWs && (authInfo?.workspaces?.length || 0) > 0 && (
            <>
              <div className="popover-divider"/>
              <span className="popover-heading">所属空间（{activeWs.name}）</span>
              {(authInfo?.workspaces || []).map((ws) => (
                <button
                  key={ws.id}
                  disabled={switching || ws.id === activeWs.id}
                  onClick={() => { close(); handleSwitchTenantWorkspace(ws.id) }}
                >
                  <span>{ws.name}</span>
                  <kbd>{ws.id === activeWs.id ? '当前' : ws.planTier}</kbd>
                </button>
              ))}
            </>
          )}
          </>}
        </ToolbarMenu>

        {!error && (
          <span className="project-save-status compact-save" role="status" title={status}>
            {expired ? '订阅到期 · 可导出' : isViewerOnly ? '只读审阅' : status === '保存中…' ? '同步中' : ''}
          </span>
        )}
        {interrupted>0?<button className="recovery-chip" aria-expanded={recoveryDetails} onClick={()=>setRecoveryDetails(value=>!value)}>有 {interrupted} 个中断任务 · 查看</button>:restored?<span className="recovery-toast" role="status">已恢复上次工作</span>:null}

        <div className="appbar-right">
          {otaUpdateReady && (
            <button
              type="button"
              className="ota-update-pill"
              onClick={purgeServiceWorkerAndReload}
              title={`检测到新版本 ${otaUpdateReady.version || ''}，点击自动保存当前进度并无损热更新`}
            >
              ✦ 新版就绪 · 更新
            </button>
          )}
          {nativeReleaseUpdate && !otaUpdateReady && (
            <button
              type="button"
              className="ota-update-pill"
              onClick={() => setDownloadHubOpen(true)}
              title={`桌面客户端 v${nativeReleaseUpdate.version} 已发布，点击下载更新`}
            >
              ✦ 客户端 v{nativeReleaseUpdate.version}
            </button>
          )}
          <TodayStatusBadge
            summary={todaySummary}
            canEditRateCard={isPlatformSuperadmin}
            onOpenRateCard={() => setRateModalOpen(true)}
            onOpenBilling={
              isSaasMode && activeWs
                ? () => (activeWs.kind === 'personal' ? setPersonalAccountOpen(true) : setWorkspaceSettingsOpen(true))
                : null
            }
          />
          <div className="appbar-portal-slot" ref={setHeaderTarget}/>
          <button
            type="button"
            className="appbar-icon-btn"
            aria-label={theme === 'dark' ? '切换明亮主题' : '切换暗房主题'}
            title={theme === 'dark' ? '切换到瑞士中性灰白主题' : '切换到石墨暗房主题'}
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
            )}
          </button>

          <ToolbarMenu ariaLabel="系统与治理菜单" align="right" className="system-utility-menu" label="系统 ⌄">
            {close => {
              return (
                <>
                  <div className="popover-identity-card">
                    <div className="popover-identity-main">
                      <strong>{authInfo?.user?.displayName || authInfo?.user?.username || '本机工作台'}</strong>
                      <small>
                        {activeWs?.name || effectiveBrandName} · {product?.edition || '正在核对授权'}
                        {product?.licensePreview && '（验收版）'}{activeWs?.planTier === 'seed' && '（体验）'}{expired && '（只读）'}
                      </small>
                    </div>
                    <span className="popover-role-pill">
                      {isWebTeamMode ? effectiveMemberRole : '本机'}
                    </span>
                  </div>

                  {isWebTeamMode && project && <button onClick={() => { close(); exportCloudSnapshot() }}>导出已保存项目（JSON）</button>}
                  {project && (!isViewerOnly || expired) && (
                    <button onClick={() => { close(); setJobsOpen(true) }}><span>{isWebTeamMode ? '云端任务' : '本机任务'}</span><kbd>找回 / 停止</kbd></button>
                  )}
                  <button onClick={()=>{close();setDownloadHubOpen(true)}}>
                    <span>应用下载与多端安装</span>
                    <kbd>{(typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone === true)) ? '已安装' : '多端'}</kbd>
                  </button>
                  {isPhoneViewport && (
                    <button disabled={busy} onClick={()=>{close();setMobileProOverride((v)=>!v)}}>
                      <span>{mobileProOverride ? '切换移动极简视图' : '切换完整专业参数'}</span>
                      <kbd>{mobileProOverride ? '极简' : 'Pro'}</kbd>
                    </button>
                  )}
                  {isPhoneViewport && (
                    <button onClick={()=>{close();setTheme((t)=>(t==='dark'?'light':'dark'))}}>
                      <span>{theme === 'dark' ? '切换明亮主题' : '切换暗房主题'}</span>
                      <kbd>{theme === 'dark' ? '浅色' : '深色'}</kbd>
                    </button>
                  )}
                  {isSaasMode && activeWs?.kind === 'personal' && (
                    <button onClick={()=>{close();setPersonalAccountOpen(true)}}>
                      <span>我的会员与算力账单</span>
                      <kbd>{activeWs.planTier}</kbd>
                    </button>
                  )}
                  {isSaasMode && activeWs && activeWs.kind !== 'personal' && (
                    <button onClick={()=>{close();setWorkspaceSettingsOpen(true)}}>
                      <span>{product?.workspaceAdmin ? '空间与成员管理' : '我的空间用量'}</span>
                      <kbd>{activeWs.planTier}</kbd>
                    </button>
                  )}

                  <div className="popover-divider"/>
                  {product && <button onClick={()=>{close();setEditionOpen(true)}}>版本与授权</button>}
                  <button onClick={()=>{close();setAppearanceOpen(true)}}>个人外观</button>
                  {product?.privateMembers && <button onClick={()=>{close();setPrivateMembersOpen(true)}}>私有部署成员管理</button>}
                  {product?.service && <button onClick={()=>{close();setServiceOpen(true)}}>服务管理中心</button>}
                  {canCustomBrand && <button onClick={()=>{close();setLogoModalOpen(true)}}>企业品牌与换肤</button>}
                  <button onClick={()=>{close();setVersionOpen(true)}}>关于与更新</button>
                  {isPlatformSuperadmin && (
                    <button onClick={()=>{close();window.open('/ops/', '_blank', 'noopener')}}>
                      <span>创始人运营驾驶舱</span>
                      <kbd>/ops</kbd>
                    </button>
                  )}
                  {isWebTeamMode && (
                    <>
                      <div className="popover-divider"/>
                      <button className="danger" onClick={()=>{close();handleWebLogout()}}>
                        退出登录
                      </button>
                    </>
                  )}
                </>
              )
            }}
          </ToolbarMenu>
        </div>
      </header>

      {error && (
        <div className="project-error-banner" role="alert">
          <span>
            {isRevisionConflict
              ? '检测到该项目在另一窗口/标签页有新保存记录，请选择如何同步：'
              : error}
          </span>
          <div className="workflow-toolbar">
            {isRevisionConflict ? (
              <>
                <button type="button" onClick={reloadLatestFromDisk} disabled={switching}>
                  加载最新已存版
                </button>
                <button type="button" className="primary-btn" onClick={forceOverwriteCurrentSave} disabled={!project || switching}>
                  以当前画面覆盖保存
                </button>
              </>
            ) : (
              <button type="button" onClick={()=>save().catch(()=>{})} disabled={!project || switching}>
                重试保存
              </button>
            )}
          </div>
        </div>
      )}
      {interrupted>0 && recoveryDetails && <div className="project-recovery-details"><strong>上次任务未收到完整结果</strong><p>成功结果已保留，不会自动重新发起请求。请在主体清单或队列查看中断项，确认后手动继续。云端可能仍已处理或计费。</p><button onClick={()=>setRecoveryDetails(false)}>收起说明</button></div>}
      {renaming && <WorkflowModal label="重命名项目" onClose={()=>setRenaming(false)}><section className="workflow-dialog rename-dialog"><header><h2>重命名项目</h2><button onClick={()=>setRenaming(false)}>取消重命名</button></header><form onSubmit={event=>{event.preventDefault();renameCurrent()}}><label>项目名称<input aria-label="项目名称" autoFocus maxLength={80} value={renameDraft} onChange={event=>setRenameDraft(event.target.value)}/></label><button className="primary-btn" disabled={!renameDraft.trim()} type="submit">保存名称</button></form></section></WorkflowModal>}
      {jobsOpen && project && <CloudJobs local={!isWebTeamMode} workspace={latest.current?.workspace} readOnly={isViewerOnly}
        onView={lite ? null : id => { setJobFocus({ id, projectId: project.id }); setJobsOpen(false) }} key={project.id} projectId={project.id} busy={busy} onRestore={restoreCloudJob}
        onSettled={refreshTodaySummary} onClose={() => setJobsOpen(false)} />}
      {project ? <div className={switching ? 'project-content switching' : 'project-content'}>
        {lite ? (
          <MobileLiteStudio
            key={`mlite-${project.id}-${editorEpoch}`}
            onBusyChange={onBusy}
            onCheckpoint={checkpoint}
            pricing={isWebTeamMode || todaySummary?.localModelId ? todaySummary || {} : null}
            projectId={project.id}
            projectName={name}
            brandLogo={brandLogo}
            initialWorkspace={editorWorkspace}
            readOnly={isViewerOnly}
            onWorkspaceChange={changed}
            onGenerationSettled={refreshTodaySummary}
            onSwitchToProDesktop={() => setMobileProOverride(true)}
            onOpenAccount={
              isSaasMode && activeWs
                ? () => (activeWs.kind === 'personal' ? setPersonalAccountOpen(true) : setWorkspaceSettingsOpen(true))
                : null
            }
          />
        ) : (
          <App arenaDraft={arenaDraft?.projectId === project.id ? arenaDraft : null} onArenaDraft={setArenaDraft} jobFocus={jobFocus} onJobViewed={setJobFocus} remotePending={remotePending}
            product={product}
            headerTarget={headerTarget}
            pricing={isWebTeamMode || todaySummary?.localModelId ? todaySummary || {} : null}
            brandLogo={brandLogo}
            rateOverrides={todaySummary?.canViewUsd ? (todaySummary?.rateOverrides || {}) : (todaySummary?.retailRates || todaySummary?.rateOverrides || {})}
            templates={library?.templates || []}
            onTemplateCommand={updateTemplates}
            projectId={project.id}
            projectName={name}
            readOnly={isViewerOnly}
            onGenerationSettled={refreshTodaySummary}
            key={`pro-${project.id}-${editorEpoch}`}
            initialWorkspace={editorWorkspace}
            onWorkspaceChange={changed}
            onCheckpoint={checkpoint}
            onBusyChange={onBusy}
          />
        )}
      </div> : (
        <div className="project-home">
          <div className="project-home-brand">
            <img src={effectiveLogoUrl} alt="" className="project-home-logo" />
            <h1>{effectiveBrandName}</h1>
          </div>
          <p>{ready ? '新建项目开始创作' : '正在加载工作台…'}</p>
          {error && <p className="project-save-error">{error}</p>}
          {ready ? (
            <>
              <div className="workflow-toolbar project-home-actions">
                <button className="primary-btn" onClick={() => switchProject('')} disabled={switching || isViewerOnly}>
                  新建项目开始
                </button>
                <button className="secondary-btn" onClick={openManager} disabled={switching}>
                  项目管理
                </button>
                {isPlatformSuperadmin && (
                  <button
                    className="secondary-btn"
                    onClick={() => {
                      window.open('/ops/', '_blank', 'noopener')
                    }}
                  >
                    运营驾驶舱 (/ops)
                  </button>
                )}
              </div>
              {projects.some((item) => !item.deletedAt) && (
                <div className="project-list">
                  {projects.filter((item) => !item.deletedAt).map((item) => (
                    <article key={item.id}>
                      <strong>{item.name}</strong>
                      <button className="secondary-btn slim" disabled={switching} onClick={() => switchProject(item.id)}>打开</button>
                    </article>
                  ))}
                </div>
              )}
            </>
          ) : error && <button className="secondary-btn" onClick={() => location.reload()}>重新加载</button>}
        </div>
      )}
      {managerOpen && <ProjectManager items={projects} currentId={project?.id} busy={busy || switching} error={error} onOpen={switchProject} onAction={manageProject} onRefresh={refreshProjects} onClose={()=>{if(!switching)setManagerOpen(false)}}/>}
      {versionOpen && <BuildVersionDialog onClose={()=>setVersionOpen(false)}/>}
      {editionOpen && product && <EditionCenter auth={authInfo} onClose={() => setEditionOpen(false)}
        onProduct={next => setAuthInfo(prev => ({ ...prev, product: next }))}
        onManage={() => {
          setEditionOpen(false)
          if (activeWs?.kind === 'personal') setPersonalAccountOpen(true)
          else if (activeWs) setWorkspaceSettingsOpen(true)
          else if (product.service) setServiceOpen(true)
        }} />}
      {privateMembersOpen && product?.privateMembers && <PrivateMembers user={authInfo.user} onClose={() => setPrivateMembersOpen(false)} />}
      {appearanceOpen && <AppearanceDialog value={personalAccent} fallback={authInfo?.brandSettings?.accentColor || '#4B7BF5'}
        onClose={() => setAppearanceOpen(false)} onSave={async color => {
          if (window.desktopBridge?.accent) await window.desktopBridge.accent(color)
          else localStorage.setItem(appearanceKey, color)
          setPersonalAccent(color)
        }} />}
      {logoModalOpen && canCustomBrand && <BrandLogoModal key={activeWs?.id || 'local'} currentLogo={authInfo?.brandSettings} onApplyLogo={applyCustomLogo} onClose={()=>setLogoModalOpen(false)}/>}
      {downloadHubOpen && (
        <AppDownloadModal
          brandLogo={brandLogo}
          pwaPrompt={pwaPrompt}
          isStandalonePwa={isStandalonePwa}
          installedDevices={authInfo?.installedDevices || []}
          onMarkDeviceInstalled={(list) => setAuthInfo((prev) => (prev ? { ...prev, installedDevices: list } : prev))}
          onTriggerPwaInstall={triggerPwaInstallWithMeta}
          onOpenBrandStudio={canCustomBrand ? () => setLogoModalOpen(true) : null}
          onClose={() => setDownloadHubOpen(false)}
        />
      )}
      {rateModalOpen && isPlatformSuperadmin && <RateCardModal onClose={()=>setRateModalOpen(false)} onSaved={()=>refreshTodaySummary()}/>}
      {personalAccountOpen && activeWs && (
        <PersonalAccountModal
          workspace={activeWs}
          user={authInfo?.user}
          onUpdated={() => { refreshAuthAndWorkspaces(); refreshTodaySummary() }}
          onClose={() => setPersonalAccountOpen(false)}
        />
      )}
      {workspaceSettingsOpen && isSaasMode && activeWs && (
        <WorkspaceSettingsModal key={activeWs.id} product={product}
          workspace={activeWs}
          user={authInfo?.user}
          onWorkspaceChanged={refreshAuthAndWorkspaces}
          onClose={() => {
            setWorkspaceSettingsOpen(false)
            try { if (window.location.pathname === '/org') window.history.pushState(null, '', '/') } catch {}
          }}
        />
      )}
      {serviceOpen && product?.service && <ServiceCenter onProduct={next => setAuthInfo(prev => ({ ...prev, product: next }))} onClose={()=>setServiceOpen(false)}/>}
      {accessPrompt && <WorkflowModal label="解锁 Web 工作台" busy={accessBusy} onClose={()=>{}}><section className="workflow-dialog rename-dialog"><header><div><h2>解锁 Image Studio</h2><p>{accessPrompt}</p></div></header><form onSubmit={submitAccess}><label>访问口令<input aria-label="访问口令" autoFocus autoComplete="off" data-1p-ignore="true" data-lpignore="true" className="masked-secret-input" value={accessDraft} onChange={event=>setAccessDraft(event.target.value)} placeholder="输入访问口令"/></label>{accessError && <p className="project-save-error" role="alert">{accessError}</p>}<button className="primary-btn" disabled={!accessDraft.trim() || accessBusy} type="submit">{accessBusy?'正在验证…':'验证并进入工作台'}</button></form></section></WorkflowModal>}

    </div>
  )
}
