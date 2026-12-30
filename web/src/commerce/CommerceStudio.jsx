import VersionCompare from '../library/VersionCompare.jsx'
import { keepFile, downloadFile } from '../library/attachments.js'
import { branchVersion, versionKey, pastVersions } from '../../shared/commerce-versions.mjs'
import { ConfirmProvider, useConfirm } from '../components/StudioDialog.jsx'
import VisionSettings from '../components/VisionSettings.jsx'
import ProofActions from './ProofActions.jsx'
import ShotReferences from './ShotReferences.jsx'
import ShotDesigns from './ShotDesigns.jsx'
import { effectivePurpose, hasWearDirection } from '../../shared/commerce-prompts.mjs'
import { plans, planPatch, shotPurpose } from '../../shared/commerce-plans.mjs'
import React, { useState, useRef, useEffect } from 'react'
import WorkflowModal from '../components/workflow/WorkflowModal.jsx'
import ToolbarMenu from '../components/workflow/ToolbarMenu.jsx'
import { serviceRequest } from '../components/workflow/ServiceCenter.jsx'
import { saveBlob } from '../imageDelivery.js'
import { formatCreditsFromMicros } from '../../shared/finops-estimator.mjs'
import {
  itemKinds,
  pendingSpecs,
  nextReview,
  returnVersion,
  isEdit,
  shotNote,
  productionModes,
  directUpgrade,
  processLabel,
  photoLabels,
  defaultRules,
  cleanRules,
  groupViews,
  categories,
  channels,
  deliverySpecs,
  emptyCommerce,
  newItem,
  photoFor,
  primaryRefsFor,
  reviewKey,
  ruleVersion,
  shots,
  skuProblem,
  tasks,
  updateResult,
  verdicts,
  views,
} from '../../shared/commerce.mjs'
import { importPhoto, packageApproved, packageMasters } from './imaging.js'
import { ReviewQueue, ReturnEditor } from './ReviewTools.jsx'
import Director from './Director.jsx'
import Storyboard from './Storyboard.jsx'
import Audit from './Audit.jsx'
import { currentAdvice, inFlight as pending } from '../../shared/commerce-direction.mjs'
import { reviewRows } from '../../shared/commerce-review.mjs'
import { remaining, orderId, orderName, switchOrder } from '../../shared/commerce-orders.mjs'
import { currentJob } from '../../shared/industry-workflows.mjs'
import Orders from './Orders.jsx'
import CommerceManager from './CommerceManager.jsx'
import { manageCommerce } from '../../shared/commerce-recycle.mjs'
import Deliveries from './Deliveries.jsx'
import ExportDialog, { PreflightReport } from './ExportDialog.jsx'
import Inspection from './Inspection.jsx'
import PhotoSettings from './PhotoSettings.jsx'
import { readJob } from '../api.js'
import { hostBatch, modelProblem, planCost, runProduction, recompose } from './production.js'
import { matrixView } from '../../shared/commerce-matrix.mjs'
import ProductionMatrix from './ProductionMatrix.jsx'
import ProductCatalog, { checkProducts } from './ProductCatalog.jsx'
import { productFields } from '../../shared/sku-catalog.mjs'
import './commerce.css'

const labels = {
  todo: '待生产',
  running: '生产中',
  uncertain: '待找回',
  failed: '失败',
  stale: '素材已变更',
  review: '待审核',
  approved: '已定稿',
  rejected: '需返工',
}
const names = (map) =>
  Object.entries(map).map(([key, title]) => (
    <option key={key} value={key}>
      {title}
    </option>
  ))
const changeChoice = (all, key) => (all.includes(key) ? all.filter((k) => k !== key) : [...all, key])
const isNew = (t) => ['todo', 'stale'].includes(t.state)
const ready = (t) => isNew(t) && !t.issue && !t.reuse && !t.paused
const imgAccept = 'image/png,image/jpeg,image/webp'

export default function CommerceStudio(props) {
  return (
    <ConfirmProvider>
      <StudioContent {...props} />
    </ConfirmProvider>
  )
}
function StudioContent({
  value,
  onChange,
  onSave,
  onBusy,
  onClose,
  readOnly,
  batch,
  projectName,
  context,
  open,
  route,
  access,
}) {
  const [published, setPublished] = useState(null)
  const [vision, setVision] = useState(null)
  const [originals, retainOriginals] = useState(false)
  const [exportOpen, setExportOpen] = useState(null)
  const [managerOpen, setManagerOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [visionOpen, setVisionOpen] = useState(false)
  const decide = useConfirm()
  const configureVision = !vision?.restricted && context.canSetVision ? () => setVisionOpen(true) : null
  useEffect(() => {
    if (readOnly || context.service?.offline) return
    let live = true
    serviceRequest('/api/commerce/director')
      .then((v) => {
        if (live) setVision(v)
      })
      .catch(() => {
        if (live) setVision({ error: true })
      })
    return () => {
      live = false
    }
  }, [readOnly, context.service?.offline])
  const draft = value || emptyCommerce()
  const c = { ...draft, rules: published || draft.rules || defaultRules() }
  const getRules = async () => cleanRules(await serviceRequest('/api/commerce/rules'))
  useEffect(() => {
    if (!context.saas) return
    let live = true
    getRules()
      .then((book) => {
        if (live) setPublished(book)
      })
      .catch(() => {
        if (live) setError('未能读取运营规则，审核与交付时将重新检查')
      })
    return () => {
      live = false
    }
  }, [context.saas])
  async function verifyRules() {
    if (!context.saas) return
    const latest = await getRules()
    setPublished(latest)
    if (JSON.stringify(c.rules) !== JSON.stringify(latest)) throw Error('运营规则已更新，请核对最新规格再操作')
  }
  const [resumeAt] = useState(() => (route.resume && access.reviewer && !readOnly ? currentJob(c).next : null))
  const previous = route.position?.order === orderId(c) ? route.position : null
  const [active, select] = useState(resumeAt?.id || previous?.active || c.items[0]?.id)
  const [kind, choose] = useState(resumeAt?.k || previous?.kind || plans[c.scheme]?.sample || c.kinds[0])
  const [mode, setMode] = useState(resumeAt ? 'review' : previous?.mode || 'gallery')
  const [notice, tell] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [producing, setProducing] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [matrixPanels, showPanels] = useState(false)
  const [zoom, setZoom] = useState(false)
  const [category, setCategory] = useState(plans[c.scheme]?.category || 'auto')
  const [verification, verify] = useState(null)
  const lock = useRef(false),
    stop = useRef(false),
    upload = useRef(null),
    importMode = useRef('new')
  const p = c.items.find((row) => row.id === active) || c.items[0]
  const choices = p?.shotKinds || c.kinds
  const kinds = p ? itemKinds(c, p) : c.kinds
  const columns = [...new Set(c.items.flatMap((row) => row.shotKinds || c.kinds))]
  const k = kinds.includes(kind) ? kind : kinds[0] || c.kinds[0]
  const products = new Map(c.items.map((row) => [row.id, row]))
  const list = tasks(c).map((t) => ({
      ...t,
      verdict: t.state === 'review' ? currentAdvice(c, products.get(t.id), t.k)?.verdict : undefined,
    })),
    current = list.filter((t) => t.id === p?.id),
    task = current.find((t) => t.k === k) || { state: 'todo', issue: '当前商品无适用图位，请调整方案' }
  const [batchFilter, setBatchFilter] = useState(previous?.batchFilter || '')
  const [reviewSelection, setReviewSelection] = useState(previous?.reviewSelection || [])
  // Snapshot the selected IDs on entering review. Approving the last pending image
  // can take an SKU out of the live matrix filter, but must not widen this queue.
  const reviewIds = mode === 'review' && reviewSelection.includes(p?.id) ? new Set(reviewSelection) : null
  const reviewList = reviewIds ? list.filter((t) => reviewIds.has(t.id)) : list
  const scope = mode === 'review' && batchFilter === (task.batchId || 'legacy') ? batchFilter : ''
  const scopedRows = reviewRows(reviewList, '', scope)
  const skuRows = reviewRows(scopedRows, p?.id)
  const following = nextReview(skuRows, task)
  const nextSku = scopedRows.find((t) => t.id !== p?.id && t.state === 'review' && !t.issue)
  const [darkMat, setDarkMat] = useState(false)
  const [compare, setCompare] = useState('pair')
  const result = p?.results[k]
  const [inspection, setInspection] = useState(null)
  const primary = p && photoFor(p, k)
  const refKey = JSON.stringify([p?.id, k, primary?.id, result?.attempt])
  const reference = (inspection?.key === refKey && p.photos.find((f) => f.id === inspection.id)) || primary
  const needsCheck = !!p && isEdit(p, k)
  const reviewId = result?.src ? JSON.stringify([result.attempt, reviewKey(c, p, k)]) : null
  const checked = reviewId !== null && verification === reviewId
  const upgrade = p ? directUpgrade(p, kinds) : []
  // Many SKUs share one model and size. Resolve each capability combination once per render.
  const capabilityErrors = new Map()
  const unsupported = (t) => {
    if (!t.ai) return ''
    const key = `${t.k}:${t.ai}:${t.edge}`
    if (!capabilityErrors.has(key)) capabilityErrors.set(key, modelProblem([t], context))
    return capabilityErrors.get(key)
  }
  const allBlocked = list.filter((t) => isNew(t) && !t.paused && (t.issue || unsupported(t)))
  const shared = context.access?.shared
  const reviewer = access.reviewer
  const protectedShot = (t) => !reviewer && products.get(t.id)?.results[t.k]?.state === 'approved'
  const waiting = new Set(c.items.filter(pending).map((row) => row.id))
  const available = (t) => !waiting.has(t.id) && !protectedShot(t)
  const specs = p ? deliverySpecs(p, k, c.platforms, c.rules) : []
  const canRun = !(readOnly || busy || c.archived)
  const cloudEnabled = context.saas && batch && !shared && context.pricing?.billingSource === 'platform'
  const allHosted = list.filter((t) => t.state === 'uncertain' && products.get(t.id).results[t.k].cloud)
  const isHosted = (t) => allHosted.includes(t)
  const allPlanned = list.filter((t) => ready(t) && available(t) && !unsupported(t))
  const [matrixFilter, setMatrixFilter] = useState(previous?.matrixFilter || {})
  const matrix = matrixView(c.items, list, matrixFilter, allHosted, allBlocked, allPlanned)
  const selectedIds = mode === 'matrix' ? matrix.selection : reviewIds
  const scoped = !!selectedIds
  const inScope = (t) => !selectedIds || selectedIds.has(t.id)
  const batchRows = list.filter(inScope)
  const approved = batchRows.filter((t) => t.state === 'approved')
  const reusable = batchRows.filter((t) => t.reuse && t.state === 'stale')
  const blocked = allBlocked.filter(inScope)
  const planned = allPlanned.filter(inScope)
  const thisSku = planned.filter((t) => t.id === p?.id)
  const estimate = planCost(planned, context)
  const resume = remaining(c).filter((t) => inScope(t) && available(t) && !unsupported(t))
  const hosted = allHosted.filter(inScope)
  const eligible = planned.filter((t) => t.ai).slice(0, 8)
  const toReview = batchRows.filter((t) => t.state === 'review' && !t.issue)
  const needsSelection = scoped && !selectedIds.size
  const position = { order: orderId(c), active: p?.id, kind: k, mode, batchFilter, matrixFilter, reviewSelection }
  const canReview = canRun && reviewer
  const locked = !!p && (pending(p) || (!reviewer && Object.values(p.results).some((r) => r.state === 'approved')))
  const versions = p
    ? [
        ...Object.values(p.results),
        ...(c.recycle || []).filter((e) => e.oid === orderId(c) && e.pid === p.id && e.k && e.data).map((e) => e.data),
      ]
        .flatMap((r) => [r, ...pastVersions(r)])
        .filter((v) => v.src)
    : []
  const canManage = reviewer && !readOnly
  const clearMessage = () => {
    tell('')
    setError('')
  }
  const update = (patch) => {
    onChange({ ...c, ...patch })
    tell('')
    setError('')
  }
  const change = (patch) => update({ items: c.items.map((row) => (row === p ? { ...p, ...patch } : row)) })
  function changePhotos(photos) {
    change({ photos, primaryRefs: primaryRefsFor(photos, p.primaryRefs) })
  }
  function referencePicker(review = false) {
    return (
      <ShotReferences
        item={p}
        kind={k}
        selected={reference}
        disabled={!canRun || locked || result?.state === 'approved'}
        inspect={
          review
            ? (f) => {
                setInspection({ key: refKey, id: f.id })
                setCompare('pair')
              }
            : undefined
        }
        onChange={(id) => {
          change({ primaryRefs: primaryRefsFor(p.photos, { ...p.primaryRefs, [k]: id }) })
          verify(null)
          setInspection(null)
          setCompare('pair')
        }}
      />
    )
  }
  const focus = (id, key) => {
    if (mode !== 'review') setBatchFilter('')
    if (mode === 'matrix') setReviewSelection(!selectedIds ? [] : selectedIds.has(id) ? [...selectedIds] : [id])
    verify(null)
    setInspection(null)
    select(id)
    choose(key)
    setMode('review')
    setCompare('pair')
    setZoom(false)
    setError('')
    tell('')
  }
  const persist = async (next) => {
    await onSave(next)
    onChange(next)
  }
  async function guard(fn) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    onBusy(true)
    setError('')
    tell('')
    try {
      await fn()
    } catch (e) {
      setError(e.message || '操作失败')
      tell('')
    } finally {
      lock.current = false
      setBusy(false)
      onBusy(false)
      setProducing(false)
      setStopping(false)
    }
  }
  function manage(action, ids, names, done) {
    if (!canManage) return
    const shot = action === 'result' || action === 'slot'
    const title = {
      result: result?.state === 'failed' ? '清除失败记录' : '删除成图',
      slot: '移除此图位',
      item: '删除商品',
      order: '删除任务单',
      archive: '归档商品',
      restore: '恢复所选',
      purge: '彻底删除',
      'unarchive-delete': '删除归档商品',
    }[action]
    const scope = names.slice(0, 3).join('、') + (names.length > 3 ? ` 等 ${ids.length} 项` : '')
    const detail = {
      result: result?.previous
        ? '只移走当前记录，上一版将重新成为当前成图。'
        : '图位保留，回到待生产，不会自动重新生成。',
      slot: '本款的此图位和全部历史版本将一起移走。其他商品的方案不变。',
      item: '将移走所选商品的原图、成图和历史版本。',
      order: '将移走所选任务单及其中的全部商品和版本。',
      archive: '归档后不参与生产，保留所有版本，可从「已归档商品」恢复。',
      restore: '恢复到原任务单，不覆盖其他版本，也不会自动派单。',
      purge: '将从本项目彻底删除所选记录，无法从回收站恢复。',
      'unarchive-delete': '商品将从归档转入回收站。',
    }[action]
    const recycle = !['restore', 'archive', 'purge'].includes(action)
    guard(async () => {
      if (
        !(await decide({
          title,
          submit: recycle ? '移入回收站' : title === '彻底删除' ? '确认彻底删除' : '确认继续',
          message: `${scope}。${detail}${recycle ? '回收站保留 30 天。' : ''}已登记的交付清单、留存包和计费记录不变。`,
        }))
      )
        return
      const next = manageCommerce(c, action, ids, { k: shot ? k : undefined })
      await persist(next)
      setBatchFilter('')
      setReviewSelection([])
      setMatrixFilter({})
      setInspection(null)
      verify(null)
      setCompare('pair')
      const sameOrder = orderId(next) === orderId(c)
      const target = (sameOrder && next.items.find((row) => row.id === p?.id)) || next.items[0]
      select(target?.id)
      const availableKinds = target ? itemKinds(next, target) : next.kinds
      choose(sameOrder && availableKinds.includes(k) ? k : availableKinds[0] || next.kinds[0])
      if (!sameOrder || !target) {
        setMode('gallery')
        setCategory(plans[next.scheme]?.category || 'auto')
      }
      done?.()
      tell(recycle ? `已移入回收站 · ${scope}` : `${title}完成 · ${ids.length} 项`)
    })
  }
  const removeProduct = () => manage('item', [p.id], [p.sku || '未命名商品'])
  const removeShot = (action) => manage(action, [p.id], [`${p.sku} · ${shots[k].name}`])
  function changeOrder(next, review = false) {
    guard(async () => {
      if (readOnly) onChange(next)
      else await persist(next)
      setBatchFilter('')
      setReviewSelection([])
      setMatrixFilter({})
      setCategory(plans[next.scheme]?.category || 'auto')
      const rows = tasks(next)
      const first = rows.find((t) => t.state === 'review' && !t.issue) || rows[0]
      if (review && first) focus(first.id, first.k)
      else {
        select(next.items[0]?.id)
        choose(plans[next.scheme]?.sample || next.kinds[0])
        setMode('gallery')
      }
    })
  }
  function director(review) {
    if (!p || !task.id || vision?.restricted || readOnly || c.archived || p.localOnly || context.service?.offline)
      return null
    const active = review ? task.state === 'review' && result?.state === 'review' && result.src : isEdit(p, k)
    if (!active) return null
    const field = k + 'Brief'
    return (
      <Director
        key={JSON.stringify([
          p.id,
          k,
          result?.attempt,
          result?.advice?.at,
          c.rules.revision,
          p.direction,
          review,
          p.category,
          p.name,
          p.color,
          p.feature,
          p[field],
          c.style,
          specs,
          p.photos.map((f) => [f.id, f.view]),
          p.primaryRefs?.[k],
          p[k + 'Design'],
          p.look,
          p.modelType,
        ])}
        item={p}
        kind={k}
        order={c}
        persist={persist}
        available={vision?.available}
        model={review ? vision?.reviewModel || vision?.model : vision?.model}
        mode={review ? 'review' : 'plan'}
        disabled={!canRun || locked || (review && !reviewer)}
        guard={guard}
        canApply={isEdit(p, k) && result?.state !== 'approved' && (!review || reviewer)}
        apply={(brief) =>
          guard(async () => {
            if (!canRun || locked || !isEdit(p, k) || result?.state === 'approved' || (review && !canReview)) return
            let next = { ...c, items: c.items.map((row) => (row === p ? { ...p, [field]: brief } : row)) }
            if (review) next = updateResult(next, p.id, k, returnVersion(result, '多模态复核 · ' + brief))
            await persist(next)
            verify(null)
            tell(review ? '已退回并保存修改要求，重新生产时才会调用模型。' : '已采用本图拍摄要求，未提交生成。')
          })
        }
      />
    )
  }
  function pick(action) {
    importMode.current = action
    upload.current.click()
  }
  function linkedProduct(row) {
    return {
      ...productFields(row),
      catalog: { workspaceId: context.workspaceId, id: row.id, revision: row.revision },
    }
  }
  function useProduct(row, same) {
    setCatalogOpen(false)
    const item = linkedProduct(row)
    if (!same) return pick({ product: item })
    guard(async () => {
      if (!canRun || pending(same) || (!reviewer && Object.values(same.results).some((r) => r.state === 'approved')))
        throw Error('本款有在途任务或已锁定，请先处理。')
      if (
        !(await decide({
          title: '同步商品资料',
          message: `将用空间商品库第 ${row.revision} 版覆盖 ${same.sku} 在本单的品名、类目、颜色和卖点。保留历史成图，不会自动生产。`,
          submit: '确认同步',
        }))
      )
        return
      await checkProducts(context.workspaceId, [item])
      await persist({ ...c, items: c.items.map((entry) => (entry === same ? { ...entry, ...item } : entry)) })
      select(same.id)
      setMode('gallery')
      tell(`已同步 ${row.sku}，请复核受影响的图位。`)
    })
  }
  async function add(files, action) {
    if (!canRun || !files.length) return
    await guard(async () => {
      const append = action === 'append',
        split = action === 'split',
        grouped = action === 'grouped' || action === 'catalog'
      let matches
      if (action === 'catalog') {
        if (!batch || files.length > 400) throw Error('本单最多 50 款，每款最多 8 个视角。')
        const groups = groupViews(
          files.map(({ name }) => ({ name })),
          c.items,
        )
        if (groups.length + c.items.length > 50) throw Error('本单将超过 50 款，请拆分任务单')
        const { rows } = await serviceRequest('/api/commerce/catalog', {
          workspaceId: context.workspaceId,
          action: 'match',
          skus: groups.map((item) => item.sku),
        })
        if (
          !(await decide({
            title: '核对批量配图',
            subtitle: `${rows.length} 款商品 · ${files.length} 张参考图 · 仅加入本单，不调用模型`,
            content: (
              <div className="sd-skus">
                {rows.map((row, i) => (
                  <div key={row.id} className="sd-note">
                    {row.sku} · {row.name || categories[row.category]} · {groups[i].photos.length} 张
                  </div>
                ))}
              </div>
            ),
            submit: '确认加入本单',
          }))
        )
          return
        matches = rows.map(linkedProduct)
      }
      if (append && (!p || locked)) throw Error('请先选择商品并核对在途任务')
      if (!split && !grouped && files.length + (append ? p.photos.length : 0) > 8)
        throw Error('同一 SKU 最多 8 张参考图')
      if (c.items.length + (append ? 0 : split ? files.length : 1) > 50)
        throw Error('每张任务单最多 50 个 SKU，请拆分任务单')
      if (!batch && ((split && files.length > 1) || (!append && p))) throw Error('当前版本每项目可处理一个商品')
      const photos = []
      let bytes = 0
      for (const f of files) {
        tell(`导入素材 ${photos.length + 1}/${files.length}`)
        const photo = await importPhoto(
          f,
          append
            ? p.category
            : action.product?.category || (category === 'auto' ? photoLabels(f.name).category : category),
        )
        bytes += photo.src.length
        if (bytes > 32 * 1024 ** 2) throw Error('本次导入超过 32 MB，请分批添加')
        photos.push(photo)
      }
      async function saveImports(items) {
        if (!originals) return update({ items })
        if (context.remote || context.desktop) await persist(c)
        const sources = new Map(photos.map((photo, i) => [photo.id, files[i]]))
        // Grouped imports can clone and reorder views. Attach by ID after validation, never by position.
        for (const row of items)
          for (const photo of row.photos) {
            const file = sources.get(photo.id)
            if (file) photo.original = await keepFile(context, 'original', file)
          }
        await persist({ ...c, items })
      }
      if (append) {
        await saveImports(c.items.map((row) => (row === p ? { ...row, photos: [...p.photos, ...photos] } : row)))
        return
      }
      const used = new Set(c.items.map((row) => row.sku.trim().toLowerCase()))
      const rows = grouped
        ? groupViews(photos, c.items, category === 'auto' ? 'goods' : category)
        : (split ? photos.map((f) => [f]) : [photos]).map((group) => {
            const base =
              group[0].name
                .replace(/\.[^.]+$/, '')
                .replace(/[^\p{L}\p{N}_-]+/gu, '-')
                .slice(0, 45) || 'SKU'
            let code = base,
              i = 1
            while (used.has(code.toLowerCase())) code = `${base}-${++i}`
            used.add(code.toLowerCase())
            return newItem(code, group, category === 'auto' ? 'goods' : category)
          })
      if (matches) {
        await checkProducts(context.workspaceId, matches)
        rows.forEach((row, i) => Object.assign(row, matches[i]))
      } else if (action.product) {
        const problem = skuProblem(c.items, action.product)
        if (problem) throw Error(problem)
        await checkProducts(context.workspaceId, [action.product])
        Object.assign(rows[0], action.product)
      } else if (category === 'auto')
        for (const row of rows) row.category = photoLabels(row.photos[0].name).category || 'goods'
      if (!batch && rows.length > 1) throw Error('当前版本每项目可处理一个商品')
      if (c.items.length + rows.length > 50) throw Error('每张任务单最多 50 个 SKU')
      await saveImports([...c.items, ...rows])
      setMatrixFilter({})
      select(rows[0].id)
      setMode('gallery')
    })
  }
  function toggle(field, key) {
    const next = changeChoice(field === 'kinds' ? choices : c[field], key)
    if (!next.length) {
      setError('请至少保留一个平台和一种图片类型')
      return
    }
    if (field === 'kinds' && !next.includes(k)) choose(next[0])
    if (field === 'kinds' && p?.shotKinds) change({ shotKinds: next })
    else update({ [field]: next })
  }
  function produce(queue, recover = false, host = false) {
    if (!canRun || !queue.length) return
    guard(async () => {
      if (!recover && queue.some((t) => t.paused)) throw Error('经济模式不调用 AI，请切换生产方式')
      if (queue.some(protectedShot)) throw Error('请先联系空间管理员撤销定稿')
      if (!recover && queue.some((t) => pending(products.get(t.id)))) throw Error('请先找回该商品上次未确认的模型任务')
      if (!batch && queue.length > 1) throw Error('当前版本仅支持单张生产')
      const problem = queue.find((t) => t.issue)
      if (problem && !recover) throw Error(`${problem.sku} · ${problem.issue}`)
      const ai = queue.filter((t) => t.ai),
        cost = planCost(queue, context)
      if (ai.length && !recover) {
        if (!cost) {
          context.refresh?.()
          throw Error('报价尚未就绪，请稍后再试')
        }
        if (!context.service || (context.service.offline && !context.service.localModelId))
          throw Error(context.saas ? '生成服务暂不可用，请稍后重试或联系管理员。' : '请先在创作台配置可用模型')
        const unsupported = modelProblem(ai, context)
        if (unsupported) throw Error(unsupported)
        const warn = ai.some((t) => t.ai === 'edit')
          ? 'AI 直出及穿搭将把商品参考图发送给模型，可能改变商标与外观。请确认素材授权。'
          : '静物与场景仅向模型发送背景提示词。'
        const skus = [...new Set(queue.map((t) => t.id))].map((id) => products.get(id).sku)
        const shotCounts = new Map()
        for (const t of queue) shotCounts.set(t.k, (shotCounts.get(t.k) || 0) + 1)
        const sizes = [...new Set(ai.map((t) => t.edge + ' px'))].join(' / ')
        if (
          !(await decide({
            title: host ? '确认云端托管' : '确认生产',
            submit: host ? '确认托管' : `开始生产 ${queue.length} 张`,
            subtitle: `${skus.length} 款商品 · ${queue.length} 张母图 · ${ai.length} 次生图调用`,
            content: (
              <>
                <p className="sd-copy">生产商品：{skus.join('、')}</p>
                <div className="sd-chips">
                  {[...shotCounts].map(([id, n]) => (
                    <span key={id}>
                      {shots[id].name} × {n}
                    </span>
                  ))}
                </div>
                {(!context.saas || context.pricing?.billingSource === 'byok') && (
                  <div className="sd-line">
                    <span>生图模型</span>
                    <b>{context.service.model || '当前模型'}</b>
                  </div>
                )}
                <div className="sd-line">
                  <span>母图尺寸</span>
                  <b>{sizes}</b>
                </div>
                <div className="sd-total">
                  <span>预计费用</span>
                  <b>{cost}</b>
                </div>
                <div className="sd-note">
                  {warn} 已完成的调用可能计费。
                  {host ? '云端接单后可关闭页面，在生产矩阵同步结果。' : '生产期间请保持页面打开。'}
                </div>
              </>
            ),
          }))
        )
          return
      }
      if (!recover) await checkProducts(context.workspaceId, [...new Set(queue.map((t) => products.get(t.id)))])
      if (host) {
        tell('正在保存任务并等待云端确认，请勿关闭…')
        await hostBatch(c, queue, context, persist, serviceRequest)
        tell(`云端已接单 ${queue.length} 张，可关闭网页。返回生产矩阵同步结果。`)
        return
      }
      setBatchFilter('')
      stop.current = false
      setProducing(true)
      const summary = await runProduction(c, queue, context, {
        recover,
        save: persist,
        stopped: () => stop.current,
        stage: tell,
      })
      tell(`完成 ${summary.done} 张 · 异常 ${summary.failed} 张 · 未提交 ${summary.left} 张${summary.charges}`)
      if (queue.length === 1 && mode !== 'matrix') {
        select(queue[0].id)
        choose(queue[0].k)
        setMode('review')
      }
    })
  }
  function reconcileOriginal() {
    guard(async () => {
      if (
        !(await decide({
          title: '核对原任务',
          message: '仅在已核对原任务未交付后继续。再次生产可能计费。',
        }))
      )
        return
      if (result.cloud) {
        const { jobs } = await readJob(`/api/jobs?key=${encodeURIComponent(result.attempt)}`)
        if (!Array.isArray(jobs) || jobs.some((j) => j.status !== 'failed'))
          throw Error('云端存在原任务，请先同步或停止')
      }
      await persist(updateResult(c, p.id, k, { ...result, state: 'failed', error: '已人工核对，可手动重试' }))
    })
  }
  function reviewActions() {
    const editing = !readOnly && !c.archived
    const reviewing = task.state === 'review' && reviewer && editing
    const approved = task.state === 'approved'
    const failed = task.state === 'failed'
    const canRemove = canManage && !c.archived && !!task.id
    const canApprove = canReview && !task.issue && (!needsCheck || checked)
    const canProduce = canRun && !task.paused && available(task) && !task.issue
    const next = following || nextSku
    const nextLabel = following ? '下一张待审' : `下一款 · ${nextSku?.sku}`
    const regenerate = task.reuse ? '重新生成背景 · 调用模型' : '重新生产'
    const primary = () => {
      if (!editing || !task.id || task.state === 'running') return null
      if (reviewing)
        return (
          <>
            <ReturnEditor
              key={reviewId}
              subject={`${p.sku} · ${shots[k].name}`}
              disabled={!canReview}
              busy={busy}
              error={error}
              onOpen={clearMessage}
              submit={(reason) => reopen(returnVersion(result, reason))}
            />
            <button
              className="cm-primary cm-approve"
              disabled={!canApprove}
              aria-keyshortcuts="A"
              onClick={() => approve(!!following)}
            >
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m4 10 4 4 8-8" />
              </svg>
              {following ? '通过并继续' : '确认定稿'}
            </button>
          </>
        )
      if (approved)
        return (
          reviewer && (
            <button
              disabled={!canReview}
              onClick={() => reopen({ ...result, state: 'review', reviewKey: undefined, verified: false })}
            >
              撤销定稿
            </button>
          )
        )
      if (task.state === 'uncertain')
        return (
          <button className="cm-primary" disabled={!canRun} onClick={() => produce([task], true)}>
            找回原任务
          </button>
        )
      if (task.reuse)
        return (
          <button className="cm-primary" disabled={!canRun || locked || !!task.issue} onClick={reusePlate}>
            复用原底片 · 不扣算力
          </button>
        )
      return (
        <>
          {failed && canRemove && (
            <button disabled={busy || locked || kinds.length <= 1} onClick={() => removeShot('slot')}>
              移除此图位
            </button>
          )}
          <button className="cm-primary" disabled={!canProduce} onClick={() => produce([task])}>
            {failed ? '重新生成' : result?.src ? '重新生产' : '生产此图'}
          </button>
        </>
      )
    }
    return (
      <div className="cm-review-actions">
        {reviewing && needsCheck && (
          <label className="cm-option cm-verify">
            <input
              type="checkbox"
              disabled={!canReview}
              checked={checked}
              onChange={(e) => verify(e.target.checked ? reviewId : null)}
            />
            我已核对 AI 成图的款式、颜色、商标与文字
          </label>
        )}
        <div className="cm-decision-row">{primary()}</div>
        <div className="cm-review-links">
          {next && (
            <button
              disabled={busy}
              className="cm-review-next"
              title={following ? `不改变审核状态，切换到${shots[following.k].name}` : `切换待审商品 · ${nextSku.sku}`}
              onClick={() => focus(next.id, next.k)}
            >
              <span>{nextLabel}</span>
              <span aria-hidden="true">→</span>
            </button>
          )}
          <ToolbarMenu
            label={
              <>
                <span aria-hidden="true">···</span> 更多操作
              </>
            }
            ariaLabel="更多审核操作"
            popoverClassName="cm-review-popover"
            disabled={busy}
          >
            {(close) => {
              const item = (text, run, disabled = false, danger = false) => (
                <button
                  type="button"
                  disabled={disabled}
                  className={danger ? 'danger' : undefined}
                  onClick={() => {
                    close()
                    run()
                  }}
                >
                  {text}
                </button>
              )
              return (
                <>
                  {editing && <div className="popover-heading">{shots[k].name}</div>}
                  {reviewing && following && item('仅定稿当前图', () => approve(), !canApprove)}
                  {editing &&
                    (reviewing || approved || task.reuse) &&
                    item(regenerate, () => produce([task]), !canProduce)}
                  {editing && task.state === 'uncertain' && item('已人工核对', reconcileOriginal, !canRun)}
                  {editing &&
                    !task.ai &&
                    upgrade.includes(k) &&
                    item('此图改用 AI 直出', () => change({ [k + 'Blend']: 'edit' }), !canRun || locked)}
                  {canManage &&
                    editing &&
                    result?.previous &&
                    !locked &&
                    item('恢复上一版', () => restore(pastVersions(result)[0]), !canReview)}
                  {canRemove &&
                    result &&
                    !['running', 'uncertain'].includes(result.state) &&
                    item(
                      result.state === 'failed' ? '清除失败记录' : '删除成图',
                      () => removeShot('result'),
                      locked,
                      true,
                    )}
                  {canRemove &&
                    !failed &&
                    item('移除此图位', () => removeShot('slot'), locked || kinds.length <= 1, true)}
                  {canRemove && (locked || kinds.length <= 1) && (
                    <small>{locked ? '有在途任务，请先同步或核对。' : '本款至少保留一个图位。'}</small>
                  )}
                  {editing && <div className="popover-divider" />}
                  <div className="popover-heading">商品 · {p.sku}</div>
                  {item(editing ? '调整本款设置' : '查看本款设置', () => {
                    setReviewSelection([])
                    setMode('gallery')
                  })}
                  {canManage && editing && item('删除商品', removeProduct, locked, true)}
                </>
              )
            }}
          </ToolbarMenu>
        </div>
      </div>
    )
  }
  function approve(advance = false) {
    guard(async () => {
      if (!canReview || task.issue || !result?.src || task.state !== 'review')
        throw Error(task.issue || '请重新生产后审核')
      if (needsCheck && !checked) throw Error('请先核对款式、颜色与商标')
      await verifyRules()
      await persist(
        updateResult(c, p.id, k, {
          ...result,
          state: 'approved',
          verified: needsCheck && checked,
          approvedAt: new Date().toISOString(),
          reviewKey: reviewKey(c, p, k),
          checks: [],
        }),
      )
      if (advance && following) focus(following.id, following.k)
      tell('已保存人工定稿，导出时校验实际文件，不重复调用模型')
    })
  }
  const outstanding = pendingSpecs(c, approved)
  const book = c.deliveries || []
  function deliver(ids, masters, strictVisual, retain) {
    const delta = exportOpen === 'delta'
    setExportOpen(null)
    if (!reviewer || busy || c.archived || (delta && readOnly)) return
    guard(async () => {
      const single = ids.length === 1 && c.items.find((row) => row.id === ids[0])
      const scope = single ? `${single.sku.trim()}-` : ids.length < c.items.length ? `${ids.length}SKU-` : ''
      if (masters && !delta) {
        const zip = await packageMasters(c, tell, ids)
        saveBlob(zip.blob, `Commerce-internal-${scope}${Date.now()}.zip`)
        tell(`已导出 ${zip.count} 张内部母图，未预检、未登记渠道交付`)
        return
      }
      const selectedProducts = c.items.filter((item) => ids.includes(item.id))
      await checkProducts(context.workspaceId, selectedProducts)
      await verifyRules()
      if (book.length >= 100 && !readOnly) throw Error('已达 100 次交付记录，请归档并新建项目')
      const zip = await packageApproved(c, tell, delta, ids, strictVisual)
      if (zip.failures.length) {
        const proceed = await decide({
          title: zip.count ? '部分文件未通过预检' : '未通过交付预检',
          content: <PreflightReport failures={zip.failures} count={zip.count} />,
          submit: zip.count ? `仅导出通过项 (${zip.count})` : '知道了',
        })
        if (!proceed || !zip.count) return tell('未导出，未更新交付记录')
      }
      // Encoding and manual preflight can take time. Recheck before recording a delivery.
      await checkProducts(context.workspaceId, selectedProducts)
      await verifyRules()
      if (canRun) {
        const items = c.items.map((p) => {
          if (!zip.checks.has(p.id)) return p
          const results = { ...p.results }
          for (const [kind, checks] of Object.entries(zip.checks.get(p.id)))
            results[kind] = { ...results[kind], checks }
          return { ...p, results }
        })
        if (retain) zip.snapshot.archive = await keepFile(context, 'package', zip.blob)
        await persist({ ...c, items, deliveries: [...book, zip.snapshot] })
      }
      saveBlob(
        zip.blob,
        `Commerce-V${zip.snapshot.number}-${scope}${delta ? 'delta-' : ''}${zip.partial ? 'partial-' : ''}${Date.now()}.zip`,
      )
      tell(
        `已生成 ${zip.count} 个交付文件及清单${zip.partial ? '（部分交付）' : ''}${zip.warned ? ` · ${zip.warned} 份含视觉提醒，详见清单` : ''}`,
      )
    })
  }
  const reopen = (value) =>
    guard(async () => {
      verify(null)
      await persist(updateResult(c, p.id, k, value))
    })
  function reusePlate() {
    guard(async () => {
      if (!canRun || locked || !task.reuse || task.issue) throw Error('请先确认商品档案和原任务')
      tell('正在读取原底片，不提交新任务…')
      await persist(await recompose(c, p, k, context.projectId))
      tell('已使用原底片重新合成 · 未新增扣费，请重新审核')
    })
  }
  const restore = (v) =>
    guard(async () => {
      if (!canReview || locked) throw Error('无法恢复此图位')
      await persist(updateResult(c, p.id, k, branchVersion(result, versionKey(v))))
      verify(null)
      setCompare('pair')
      tell('已从历史版新建分支，未更改原交付记录。')
    })
  useEffect(() => {
    if (mode !== 'review' || busy || zoom || !p) return
    function keys(e) {
      if (
        e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target.closest('input,textarea,select,[contenteditable]') ||
        document.querySelector('dialog[open],.cm-zoom,.cm-review-popover')
      )
        return
      const key = e.key.toLowerCase()
      if (key === 'j' || key === 'k') {
        const next = skuRows[skuRows.indexOf(task) + (key === 'j' ? 1 : -1)]
        if (next) focus(next.id, next.k)
      } else if (key === 'a' && canReview && task.state === 'review' && (!needsCheck || checked) && !task.issue)
        approve(true)
      else if (key === 'r') document.querySelector('.cm-return-open:not(:disabled)')?.click()
      else if (key === ' ' && result?.src && !e.target.closest('button,summary')) {
        e.preventDefault()
        setZoom(true)
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const shotDesigns = p && <ShotDesigns order={c} item={p} kinds={kinds} change={change} disabled={!canRun || locked} />
  const newUpload = (
    <div className="cm-actions">
      <button className="cm-primary" disabled={!canRun || (!batch && !!p)} onClick={() => pick('new')}>
        ＋ 新建商品
      </button>
      {batch && (
        <button disabled={!canRun} onClick={() => pick('split')}>
          每图一款
        </button>
      )}
    </div>
  )
  return (
    <WorkflowModal label="电商视觉中心" busy={busy} onClose={() => (zoom ? setZoom(false) : onClose())}>
      <div className="cm-shell">
        {catalogOpen && (
          <ProductCatalog
            workspaceId={context.workspaceId}
            items={c.items}
            canUse={canRun && batch}
            onUse={useProduct}
            onHistory={(row) => open({ id: 'library', tab: 'jobs', lookup: row.sku, position })}
            onBatch={() => {
              setCatalogOpen(false)
              pick('catalog')
            }}
            close={() => setCatalogOpen(false)}
          />
        )}
        {managerOpen && canManage && (
          <CommerceManager
            c={c}
            busy={busy}
            close={() => setManagerOpen(false)}
            manage={manage}
            notice={notice}
            error={error}
            clear={clearMessage}
          />
        )}
        {exportOpen && (
          <ExportDialog
            order={c}
            list={batchRows}
            selectedIds={selectedIds}
            currentId={p?.id}
            delta={exportOpen === 'delta'}
            close={() => setExportOpen(null)}
            retention={
              canRun
                ? context.remote
                  ? '项目内，按共享权限可下载'
                  : context.desktop
                    ? '本机项目目录，随项目备份'
                    : '仅本机浏览器，清除数据会丢失'
                : null
            }
            submit={deliver}
          />
        )}
        {visionOpen && (
          <VisionSettings
            onClose={() => setVisionOpen(false)}
            onSaved={(value) => {
              setVision(value)
              tell(value.available ? '视觉连接已启用，无需重启' : '已移除视觉连接')
            }}
          />
        )}
        <div className="cm-top">
          <div className="cm-title">
            <span className="cm-logo" aria-hidden="true">
              C
            </span>
            <div>
              <strong>电商视觉中心</strong>
              <small>
                {shared ? (reviewer ? '团队审核 · ' : '团队制作 · ') : ''}
                {projectName} · {batch ? '批量生产' : '单品模式'}
              </small>
            </div>
          </div>
          <nav>
            {[
              ['gallery', '套图工作台'],
              ['matrix', '生产矩阵'],
              ['review', '对比审核'],
              ['delivery', '交付记录'],
            ].map(([id, label]) => (
              <button
                key={id}
                disabled={busy || (!p && (id === 'matrix' || id === 'review'))}
                aria-pressed={mode === id}
                onClick={() => {
                  if (id !== mode) setReviewSelection([])
                  if (id === 'review' && mode !== 'review') setBatchFilter('')
                  setMode(id)
                }}
              >
                {label}
              </button>
            ))}
          </nav>
          <div className="cm-actions">
            {canManage && (
              <button
                disabled={busy}
                onClick={() => {
                  clearMessage()
                  setManagerOpen(true)
                }}
              >
                管理与回收站
              </button>
            )}
            <button
              disabled={busy}
              onClick={() =>
                open({
                  id: 'catalog',
                  from: 'commerce',
                  position,
                })
              }
            >
              全部工作流
            </button>
            <button disabled={busy} onClick={() => open({ id: 'library', query: p?.sku || '', position })}>
              资产库
            </button>
            <button disabled={busy} onClick={onClose}>
              返回创作台
            </button>
          </div>
        </div>
        <input
          hidden
          type="file"
          ref={upload}
          multiple
          accept={imgAccept}
          aria-label="导入商品素材"
          onChange={(e) => {
            add([...e.target.files], importMode.current)
            e.target.value = ''
          }}
        />
        <div className="cm-body" data-mode={mode} data-focus={mode === 'matrix' && !matrixPanels} key={orderId(c)}>
          <aside className="cm-left">
            {mode === 'review' && p ? (
              <>
                {reviewIds && (
                  <div className="cm-row">
                    <small>仅审核所选 {reviewIds.size} 款</small>
                    <button
                      disabled={busy}
                      onClick={() => {
                        setReviewSelection([])
                        setBatchFilter('')
                      }}
                    >
                      查看整单
                    </button>
                  </div>
                )}
                <ReviewQueue
                  order={c}
                  switchJob={(id) => changeOrder(switchOrder(c, id), true)}
                  list={reviewList}
                  selected={task}
                  focus={focus}
                  busy={busy}
                  labels={labels}
                  batch={scope}
                  selectBatch={setBatchFilter}
                />
              </>
            ) : (
              <>
                <Orders
                  c={c}
                  readOnly={readOnly}
                  busy={busy}
                  locked={c.items.some(pending)}
                  changeOrder={changeOrder}
                />
                <div className="cm-row">
                  <h3>商品清单</h3>
                  <small>{c.items.length} SKU</small>
                </div>
                {context.saas && context.workspaceId && (mode !== 'matrix' || matrixPanels) && (
                  <button disabled={busy} onClick={() => setCatalogOpen(true)}>
                    空间商品库
                  </button>
                )}
                <label>
                  新商品分类
                  <select value={category} disabled={!canRun} onChange={(e) => setCategory(e.target.value)}>
                    <option value="auto">按文件名识别 · 默认家居</option>
                    {names(categories)}
                  </select>
                </label>
                {newUpload}
                {batch && (
                  <details>
                    <summary>按文件名批量分组</summary>
                    <p>
                      文件名使用 SKU__视角，例如 A01__front.jpg 和 A01__side.jpg。支持 front / side / angle / back /
                      detail / sole / other。
                    </p>
                    <button disabled={!canRun} onClick={() => pick('grouped')}>
                      导入多款多视角
                    </button>
                  </details>
                )}
                <label className="cm-option">
                  <input
                    type="checkbox"
                    checked={originals}
                    onChange={(e) => retainOriginals(e.target.checked)}
                    disabled={!canRun}
                  />
                  同时保留原文件
                </label>
                <small>
                  {originals
                    ? context.remote
                      ? '含原始元数据，将上传至项目，共享成员可下载。'
                      : context.desktop
                        ? '含原始元数据，留存在本机项目目录。'
                        : '仅保存在当前浏览器，清除数据会丢失。'
                    : '仅存工作副本（长边 ≤ 2560 px），请另存原图。'}
                </small>
                <div className="cm-list">
                  {c.items.map((row) => (
                    <button
                      key={row.id}
                      disabled={busy}
                      aria-pressed={p === row}
                      onClick={() => {
                        select(row.id)
                        setError('')
                        tell('')
                      }}
                    >
                      <img src={photoFor(row, 'main').src} alt="" />
                      <span>
                        <b>{row.sku || '未命名商品'}</b>
                        <small>
                          {categories[row.category]} · 定稿{' '}
                          {[...matrix.cells.get(row.id).values()].filter((t) => t.state === 'approved').length}/
                          {matrix.cells.get(row.id).size}
                        </small>
                      </span>
                    </button>
                  ))}
                </div>
                {p && (
                  <fieldset disabled={!canRun || locked}>
                    <div className="cm-row">
                      <h3>商品档案</h3>
                      {canManage && (
                        <button className="cm-danger" onClick={removeProduct}>
                          删除商品
                        </button>
                      )}
                    </div>
                    <label>
                      SKU
                      <input
                        readOnly={!!p.catalog}
                        value={p.sku}
                        maxLength={60}
                        onChange={(e) => change({ sku: e.target.value })}
                      />
                      {p.catalog && <small>已关联空间商品库 · 第 {p.catalog.revision} 版 · 本单调整不回写</small>}
                    </label>
                    {skuProblem(c.items, p) && <small className="cm-danger">{skuProblem(c.items, p)}</small>}
                    <label>
                      类目
                      <select
                        aria-label="类目"
                        value={p.category}
                        onChange={(e) => change({ category: e.target.value })}
                      >
                        {names(categories)}
                      </select>
                    </label>
                    <label>
                      商品名称
                      <input
                        value={p.name}
                        maxLength={80}
                        placeholder="如：低帮帆布鞋"
                        onChange={(e) => change({ name: e.target.value })}
                      />
                    </label>
                    <label>
                      实物颜色
                      <input
                        value={p.color}
                        maxLength={40}
                        placeholder="以实物为准"
                        onChange={(e) => change({ color: e.target.value })}
                      />
                    </label>
                    <label>
                      已核实卖点
                      <input
                        value={p.feature}
                        maxLength={48}
                        placeholder="用于卖点图，不自动编造"
                        onChange={(e) => change({ feature: e.target.value })}
                      />
                    </label>
                    <details>
                      <summary>本地抠图选项 · 不影响 AI 直出</summary>
                      <label>
                        抠图容差 · {p.tolerance}
                        <input
                          type="range"
                          min="0"
                          max="100"
                          value={p.tolerance}
                          onChange={(e) => change({ tolerance: Number(e.target.value) })}
                        />
                      </label>
                      <label className="cm-option">
                        <input
                          type="checkbox"
                          checked={p.protectLight !== false}
                          onChange={(e) => change({ protectLight: e.target.checked })}
                        />
                        保护浅色主体
                      </label>
                      <small>纯白背景自动将容差限制在 8 以内，避免误删鞋带等浅色细节。关闭后使用手动容差。</small>
                      <label className="cm-option">
                        <input
                          type="checkbox"
                          checked={p.removeShadow !== false}
                          onChange={(e) => change({ removeShadow: e.target.checked })}
                        />
                        分离底部原投影
                      </label>
                      <small>仅影响本地抠图与合成，透明 PNG 沿用原通道。旧成图请重新生产或复用底片。</small>
                    </details>
                  </fieldset>
                )}
              </>
            )}
          </aside>
          <main className="cm-main">
            {mode === 'delivery' ? (
              <Deliveries
                download={(d) => guard(() => downloadFile(context, 'package', d.archive, `Commerce-V${d.number}.zip`))}
                book={book}
                canRun={canReview}
                busy={busy}
                save={(deliveries) => guard(() => persist({ ...c, deliveries }))}
              />
            ) : !p ? (
              <div
                className="cm-empty"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  add([...e.dataTransfer.files], 'new')
                }}
              >
                <svg viewBox="0 0 240 154" width="210" aria-hidden="true">
                  <g stroke="currentColor" strokeWidth="2" fill="var(--panel)">
                    <rect x="48" y="31" width="96" height="104" rx="12" transform="rotate(-12 96 83)" />
                    <rect x="95" y="22" width="99" height="111" rx="12" transform="rotate(10 145 78)" />
                    <rect x="67" y="17" width="106" height="116" rx="14" />
                    <path d="m88 59 32-16 32 16v36l-32 17-32-17z" fill="var(--accent-soft)" />
                    <path d="m88 59 32 17 32-17m-32 17v36m-16-61 32 16v13" fill="none" />
                  </g>
                </svg>
                <h2>从一件商品开始</h2>
                <div className="cm-plans">
                  {Object.entries(plans).map(([id, plan]) => (
                    <button
                      key={id}
                      disabled={!canRun}
                      aria-pressed={c.scheme === id}
                      onClick={() => {
                        update(planPatch(id))
                        setCategory(plan.category)
                        choose(plan.sample)
                      }}
                    >
                      <b>{plan.name}</b>
                      <small>{plan.brief}</small>
                      <small>
                        {plan.kinds.length} 张 · 先试{shots[plan.sample].name}
                      </small>
                    </button>
                  ))}
                </div>
                <p>
                  上传随拍、海报或多角度商品照，按图位匹配主参考。默认全套 AI 直出，确认费用后生成。
                  <br />
                  不同商品请选「每图一款」，用文件名生成 SKU。
                </p>
                {newUpload}
                <small>JPG、PNG、WebP · 每款最多 8 张 · 仅上传有权使用的素材</small>
              </div>
            ) : mode === 'matrix' ? (
              <>
                <div className="cm-row cm-matrix-heading">
                  <h2>
                    生产矩阵 <small>{orderName(c)}</small>
                  </h2>
                  <div className="cm-actions">
                    {!matrixPanels && context.saas && context.workspaceId && (
                      <button disabled={busy} onClick={() => setCatalogOpen(true)}>
                        空间商品库
                      </button>
                    )}
                    {resume.length > 0 && (
                      <button disabled={!canRun || !batch} onClick={() => produce(resume)}>
                        继续上批未提交项 ({resume.length})
                      </button>
                    )}
                    <button type="button" aria-expanded={matrixPanels} onClick={() => showPanels(!matrixPanels)}>
                      {matrixPanels ? '收起两侧设置' : '展开两侧设置'}
                    </button>
                  </div>
                </div>
                {matrixPanels && shotDesigns}
                <ProductionMatrix
                  matrix={matrix}
                  filter={matrixFilter}
                  updateFilter={(next) => {
                    clearMessage()
                    setMatrixFilter(next)
                  }}
                  list={list}
                  planned={allPlanned}
                  hosted={allHosted}
                  blocked={allBlocked}
                  columns={columns}
                  labels={labels}
                  unsupported={unsupported}
                  busy={busy}
                  focus={focus}
                  lookup={() =>
                    open({ id: 'library', tab: 'jobs', lookup: matrixFilter.query || p?.sku || '', position })
                  }
                >
                  {((cloudEnabled && eligible.length > 0) || hosted.length > 0) && (
                    <section className="cm-host">
                      <div>
                        <strong>云端托管</strong>
                        <small>
                          {hosted.length
                            ? '同步只读取原任务，不重复计费。可在系统 → 云端任务中停止。'
                            : '仅托管 AI 图位，每批最多 8 张。接单后可关页，本地合成在同步时完成。'}
                        </small>
                      </div>
                      {hosted.length ? (
                        <button disabled={!canRun} onClick={() => produce(hosted, true)}>
                          同步云端结果 ({hosted.length})
                        </button>
                      ) : (
                        <button disabled={!canRun || !eligible.length} onClick={() => produce(eligible, false, true)}>
                          托管 AI 图位 ({eligible.length})
                        </button>
                      )}
                    </section>
                  )}
                </ProductionMatrix>
              </>
            ) : mode === 'gallery' ? (
              <>
                <div className="cm-row">
                  {hosted.length > 0 && (
                    <button disabled={busy} onClick={() => setMode('matrix')}>
                      云端任务待同步 ({hosted.length}) →
                    </button>
                  )}
                  <h2>
                    {p.sku} <small>{p.name}</small>
                  </h2>
                  <button disabled={!canRun || locked || p.photos.length >= 8} onClick={() => pick('append')}>
                    ＋ 补充视角
                  </button>
                </div>
                <div className="cm-strip">
                  {p.photos.map((photo, i) => (
                    <div key={photo.id}>
                      <div className="cm-photo" title={photo.name}>
                        <img src={photo.src} alt={photo.name} />
                        素材 {i + 1}
                      </div>
                      <select
                        aria-label={`视角 ${i + 1}`}
                        disabled={!canRun || locked}
                        value={photo.view}
                        onChange={(e) =>
                          changePhotos(p.photos.map((v) => (v === photo ? { ...v, view: e.target.value } : v)))
                        }
                      >
                        {names(views)}
                      </select>
                      {p.photos.length > 1 && (
                        <button
                          aria-label={`删除视角 ${i + 1}`}
                          className="cm-x"
                          title="已用于历史成图的视角需保留"
                          disabled={
                            !canRun ||
                            locked ||
                            versions.some((v) => v.sourceId === photo.id || v.refIds?.includes(photo.id))
                          }
                          onClick={async () => {
                            if (
                              photo.original &&
                              !(await decide({
                                title: '移除视角',
                                submit: '确认移除',
                                message: '移除后无法从本项目下载该视角的原文件，请先备份。',
                              }))
                            )
                              return
                            changePhotos(p.photos.filter((f) => f !== photo))
                          }}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <p>
                  类目：{categories[p.category]}。
                  {p.category === 'goods' && !photoLabels(p.photos[0].name).category
                    ? '如为鞋靴或服装，请核对左侧类目。'
                    : ''}
                  视角按文件名或鞋型比例预选，请核对。未识别的标为「其他」。
                  {p.category === 'shoes' && !p.photos.some((f) => f.view === 'sole') ? '尚无鞋底实拍。' : ''}
                </p>
                {!readOnly && !p.localOnly && !context.service?.offline && !c.archived && (
                  <Storyboard
                    brand={context.brand}
                    key={JSON.stringify([
                      p.id,
                      p.name,
                      p.category,
                      p.feature,
                      p.color,
                      p.photos.map((f) => [f.id, f.view]),
                      p.primaryRefs,
                      p.stillDesign,
                      p.sceneDesign,
                      p.look,
                      c.platforms,
                      c.style,
                      choices,
                      c.rules.revision,
                    ])}
                    order={c}
                    item={p}
                    configure={configureVision}
                    status={vision}
                    guard={guard}
                    disabled={!canRun || locked}
                    save={async (next, first) => {
                      await persist(next)
                      choose(first)
                      verify(null)
                      tell('已采纳本款分镜，可先生成样张。其他商品未改变。')
                    }}
                  />
                )}
                {!current.length && <p className="cm-danger">无适用图位，请在套图方案中选择适合本款的图片类型。</p>}
                <div className="cm-row">
                  <h3>商品套图</h3>
                  <small>点击卡片查看与返工</small>
                </div>
                {!!upgrade.length && !locked && (
                  <div className="cm-run-note cm-upgrade">
                    <div>
                      <b>海报或复杂背景？</b>
                      <br />
                      <small>
                        {upgrade.map((k) => shots[k].name).join('、')}{' '}
                        可改用原图直接生成。仅更改本款设置，确认费用后才会调用模型。
                      </small>
                    </div>
                    <button
                      disabled={!canRun}
                      onClick={() => {
                        change(Object.fromEntries(upgrade.map((k) => [k + 'Blend', 'edit'])))
                        choose(upgrade[0])
                        tell('已切换为 AI 直出，原图仍保留。请选择生成样张或批量生产。')
                      }}
                    >
                      改用 AI 直出 ({upgrade.length})
                    </button>
                  </div>
                )}
                <label>
                  指定样张
                  <select aria-label="指定样张" value={k} disabled={busy} onChange={(e) => choose(e.target.value)}>
                    {current.map((t) => (
                      <option key={t.k} value={t.k}>
                        {shots[t.k].name} · {t.issue || labels[t.state]}
                      </option>
                    ))}
                  </select>
                </label>
                {shotDesigns}
                {referencePicker()}
                {director(false)}
                <div className="cm-gallery">
                  {current.map((t) => (
                    <button key={t.k} disabled={busy} onClick={() => focus(p.id, t.k)}>
                      <div className="cm-thumb" data-kind={t.k}>
                        {p.results[t.k]?.src ? (
                          <img src={p.results[t.k].src} alt="" />
                        ) : (
                          <span>{t.ai ? 'AI' : '＋'}</span>
                        )}
                      </div>
                      <div className="cm-row">
                        <b>{shots[t.k].name}</b>
                        <small data-state={isHosted(t) ? 'review' : t.state}>
                          {isHosted(t) ? '待同步' : labels[t.state]}
                        </small>
                      </div>
                      {effectivePurpose(p, t.k) && <small>{effectivePurpose(p, t.k)}</small>}
                      <small>
                        {t.issue ||
                          (isNew(t) && !t.paused && unsupported(t)) ||
                          (t.state === 'failed' || t.state === 'uncertain' ? p.results[t.k]?.error : '') ||
                          (t.state === 'stale' ? `下次生产：${processLabel(p, t.k)}` : '') ||
                          (t.paused && !p.results[t.k]?.src
                            ? '经济模式 · 已跳过'
                            : processLabel(p, t.k, p.results[t.k]))}
                      </small>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="cm-row">
                  <h2>{p.sku}</h2>
                  <select aria-label="审核图位" disabled={busy} value={k} onChange={(e) => focus(p.id, e.target.value)}>
                    {skuRows.map(({ k: key }) => (
                      <option key={key} value={key}>
                        {shots[key].name}
                      </option>
                    ))}
                  </select>
                </div>
                {reviewer && !readOnly && !c.archived && !context.service?.offline && !vision?.restricted && (
                  <Audit
                    key={`${reviewIds ? 'selected' : 'order'}:${scope}`}
                    restricted={!!reviewIds}
                    order={c}
                    rows={scopedRows}
                    selected={task}
                    scope={scope}
                    configure={configureVision}
                    status={vision}
                    guard={guard}
                    persist={persist}
                    disabled={!canReview}
                    tell={tell}
                    batch={batch}
                    focus={focus}
                  />
                )}
                {result?.src && (
                  <div className="cm-actions">
                    {[
                      ['pair', '并排对照'],
                      ['full', '完整成图'],
                      ...(result.previous?.src ? [['history', '对照上一版']] : []),
                    ].map(([v, n]) => (
                      <button key={v} aria-pressed={compare === v} onClick={() => setCompare(v)}>
                        {n}
                      </button>
                    ))}
                    {k === 'alpha' && (
                      <button aria-pressed={darkMat} onClick={() => setDarkMat(!darkMat)}>
                        深底检查
                      </button>
                    )}
                  </div>
                )}
                {referencePicker(true)}
                <div
                  data-dark={k === 'alpha' && darkMat}
                  className="cm-pair"
                  data-view={result?.src ? compare : 'pair'}
                  data-kind={k}
                >
                  <div>
                    {compare === 'history' && result?.previous?.src ? (
                      <>
                        <small>
                          上一版 · {labels[result.previous.state]} · {processLabel(p, k, result.previous)}
                        </small>
                        <img src={result.previous.src} alt="上一版" />
                      </>
                    ) : (
                      <>
                        <small>
                          参考原图 · {views[reference.view]}
                          {p.photos.length > 1 && (reference === primary ? ' · 主参考' : ' · 辅助对照')}
                        </small>
                        <img src={reference.src} alt="参考原图" />
                      </>
                    )}
                  </div>
                  <div>
                    <small data-state={task.state}>
                      {shots[k].name} · {labels[task.state]} · {processLabel(p, k, result)}
                    </small>
                    {result?.src ? (
                      <img src={result.src} alt="生产母图" />
                    ) : task.state === 'failed' ? (
                      <div className="cm-blank cm-failure">
                        <strong className="cm-danger">{shots[k].name}生产失败</strong>
                        <p>{result.error || '未生成可用图片'}</p>
                        {canManage && !locked && canRun && (
                          <small>可重新生成或移除此图位。若只想清除失败记录，请打开「更多操作」。</small>
                        )}
                      </div>
                    ) : (
                      <div className="cm-blank">暂无母图</div>
                    )}
                  </div>
                </div>
                {result?.src && (
                  <div className="cm-actions">
                    <button disabled={busy} onClick={() => setZoom(true)}>
                      放大对照
                    </button>
                    {task.state !== 'stale' && (
                      <ProofActions result={result} kind={k} disabled={busy || readOnly} guard={guard} tell={tell} />
                    )}
                  </div>
                )}
                {task.state !== 'failed' && (
                  <p>
                    {task.issue ||
                      (isNew(task) && !task.paused && unsupported(task)) ||
                      (task.state === 'uncertain' ? result?.error : '') ||
                      (task.state === 'stale' ? `下次生产：${processLabel(p, k)}` : shotNote(p, k))}
                  </p>
                )}
                {result?.notes?.map((note) => (
                  <p key={note}>· {note}</p>
                ))}
                {result?.src && task.ai && task.state !== 'stale' && (
                  <Inspection
                    key={`${p.id}-${k}-${result.attempt}-${reference.id}`}
                    item={p}
                    result={result}
                    reference={reference}
                  />
                )}
                {result?.receipt && task.state !== 'todo' && (
                  <small>
                    {result.model} · {result.modelEdge ? `实际返回 ${result.modelEdge} px · ` : ''}
                    {result.reused ? '复用底片 · 原任务 ' : ''}
                    {result.receipt.chargedMicros == null
                      ? '未计平台点数'
                      : `平台实扣 ${formatCreditsFromMicros(result.receipt.chargedMicros, '点')}`}
                  </small>
                )}
              </>
            )}
          </main>
          <aside className="cm-right" key={mode === 'review' ? `${p?.id}:${k}` : mode}>
            {mode === 'delivery' ? (
              <>
                <h3>本次交付</h3>
                <p>
                  {approved.length} 张定稿 · {outstanding.length} 份待预检
                </p>
                <p>实际文件会重新编码校验。部分交付需确认缺项。</p>
                {book.length > 0 && (
                  <button disabled={!canReview || !approved.length} onClick={() => setExportOpen('delta')}>
                    仅导出变化文件
                  </button>
                )}
                {list
                  .filter((t) => t.state !== 'approved')
                  .map((t) => (
                    <button key={t.id + t.k} disabled={busy} onClick={() => focus(t.id, t.k)}>
                      {t.sku} · {shots[t.k].name} · {isHosted(t) ? '待同步' : labels[t.state]}
                    </button>
                  ))}
              </>
            ) : (
              <>
                {mode === 'review' && p ? (
                  <div className="cm-decisions">
                    <div className="cm-row">
                      <h3>审核决定</h3>
                      <small>本款 {skuRows.filter((t) => t.state === 'review').length} 张待审</small>
                    </div>
                    <div className="cm-review-shot">
                      <strong>{shots[k].name}</strong>
                      <small>{processLabel(p, k, result)}</small>
                      <span data-state={task.state}>{labels[task.state]}</span>
                    </div>
                    <div className="cm-run-note">
                      {task.state === 'stale' && <p>下次生产：{processLabel(p, k)}</p>}
                      {shotPurpose(p, k) && <p>图位核对 · {shotPurpose(p, k)}</p>}
                      {task.paused && <p>经济模式 · 已暂停模型调用</p>}
                      <p>
                        {categories[p.category]} · {plans[p.category + '-v1'].check}
                      </p>
                    </div>
                    {hasWearDirection(k, p[k + 'Brief']) ? (
                      <p className="cm-danger">
                        原分镜含穿搭描述，重新生产时仅采用无人场景设计。已有版本不会自动改动。
                      </p>
                    ) : (
                      effectivePurpose(p, k) && <p>分镜目的 · {effectivePurpose(p, k)}</p>
                    )}
                    {result?.rework?.length > 0 && task.state === 'rejected' && (
                      <p className="cm-last-return">返工原因：{result.rework.at(-1).reason}</p>
                    )}
                    {task.issue && <p className="cm-danger">{task.issue}</p>}
                    {['check', 'fix'].includes(task.verdict) && (
                      <small className="cm-verdict" data-verdict={task.verdict}>
                        AI 预审：{verdicts[task.verdict]}，请查看下方审图意见。
                      </small>
                    )}
                    {reviewActions()}
                    <div className="cm-review-details">
                      {director(true)}
                      {result?.rework?.length > 0 && (
                        <details>
                          <summary>返工记录 · {result.rework.length}</summary>
                          {result.rework
                            .slice()
                            .reverse()
                            .map((entry) => (
                              <p key={entry.at}>
                                {new Date(entry.at).toLocaleString()} · {entry.reason}
                              </p>
                            ))}
                        </details>
                      )}
                      {result?.previous && !locked && (
                        <details>
                          <summary>历史版本 · {pastVersions(result).length} 份</summary>
                          {pastVersions(result).map((v, i) => (
                            <div className="cm-row" key={i}>
                              <img width="52" src={v.src} alt="" />
                              <small>
                                {labels[v.state]} ·{' '}
                                {v.createdAt ? new Date(v.createdAt).toLocaleDateString() : '早期版本'}
                              </small>
                              <button disabled={!canReview} onClick={() => restore(v)}>
                                从此版新建
                              </button>
                            </div>
                          ))}
                          <small>不覆盖旧版，不继承定稿。可在资产库对比任意两版。</small>
                        </details>
                      )}
                      <details>
                        <summary>查看渠道要求 · {specs.length} 项</summary> <h3>交付预检</h3>
                        {specs.map((s) => (
                          <div className="cm-spec" key={s.platform}>
                            <b>
                              {channels[s.platform]?.name || '素材库'} · {s.role}
                            </b>
                            <small>
                              {s.edge} × {s.edge} · {s.format.toUpperCase()} · ≤ {s.limit} MB
                            </small>
                            <p>{s.review}</p>
                            {k === 'main' && (
                              <p>{s.strictVisual ? '严格校验白底与主体占比' : '白底与主体占比默认仅提醒'}</p>
                            )}
                          </div>
                        ))}
                        <p>
                          请对照实物核实颜色、结构、Logo、数量、文案和素材授权。导出时验证实际编码与尺寸；平台最终审核以卖家后台为准。
                        </p>
                      </details>
                    </div>
                    <small className="cm-review-keys">
                      J / K 切图
                      {task.state === 'review' && reviewer && !readOnly && !c.archived ? ' · A 定稿 · R 退回' : ''}
                      {result?.src ? ' · 空格放大' : ''}
                    </small>
                  </div>
                ) : (
                  <>
                    <fieldset disabled={!canRun || c.items.some(pending)}>
                      <h3>交付平台</h3>
                      {Object.entries(channels).map(([key, s]) => (
                        <label key={key} className="cm-option">
                          <input
                            type="checkbox"
                            checked={c.platforms.includes(key)}
                            onChange={() => toggle('platforms', key)}
                          />
                          {s.name}
                          <small>{c.rules.targets[key].edge} px</small>
                        </label>
                      ))}
                      <small>内部方图预设，非平台硬性标准。更换平台仅重新校验渠道文件，不改变商品定稿。</small>
                      <h3>套图方案</h3>
                      {p?.shotKinds && (
                        <div className="cm-stack">
                          <b>独立分镜 · 仅本款图位</b>
                          <button
                            disabled={locked}
                            onClick={async () => {
                              if (
                                await decide({
                                  title: '恢复任务单图位',
                                  message: '本款恢复跟随任务单图位？保留已写入的拍摄要求和历史成果，未选图位不导出。',
                                })
                              )
                                change({ shotKinds: undefined, direction: undefined })
                            }}
                          >
                            跟随任务单图位
                          </button>
                        </div>
                      )}
                      <label>
                        行业起点 · 整单
                        <select
                          aria-label="行业方案"
                          value={c.scheme || ''}
                          onChange={async (e) => {
                            const id = e.target.value
                            if (!id) {
                              update({ scheme: undefined })
                              setCategory('auto')
                              return
                            }
                            if (
                              p &&
                              !(await decide({
                                title: '切换行业方案',
                                message:
                                  '替换本单默认图位和统一风格，保留独立分镜的图位、已有素材和商品类目。受影响的图片需重新确认，未勾选的图片不会导出。继续？',
                              }))
                            )
                              return
                            setCategory(plans[id].category)
                            choose(plans[id].sample)
                            update(planPatch(id))
                          }}
                        >
                          <option value="">自选组合</option>
                          {Object.entries(plans).map(([id, plan]) => (
                            <option key={id} value={id}>
                              {plan.name} · v1
                            </option>
                          ))}
                        </select>
                      </label>
                      {c.scheme && <p>建议素材：{plans[c.scheme].brief}。未备齐实拍的图位将单独提示。</p>}
                      {Object.entries(shots)
                        .filter(
                          ([key, s]) =>
                            !s.view ||
                            choices.includes(key) ||
                            c.items.some((row) => row.photos.some((f) => f.view === s.view)),
                        )
                        .map(([key, s]) => (
                          <label key={key} className="cm-option">
                            <input
                              type="checkbox"
                              checked={choices.includes(key)}
                              disabled={!!p?.shotKinds && locked}
                              onChange={() => toggle('kinds', key)}
                            />
                            {s.name}
                            <small>
                              {isEdit(p || productionModes.professional, key) ? 'AI 直出' : s.ai ? 'AI 合成' : '本地'}
                            </small>
                          </label>
                        ))}
                      <label>
                        统一场景风格 · 整单
                        <textarea
                          maxLength={240}
                          rows="3"
                          value={c.style}
                          onChange={(e) => update({ style: e.target.value })}
                        />
                      </label>
                    </fieldset>
                    {p && (
                      <PhotoSettings
                        item={p}
                        kinds={kinds}
                        style={c.style}
                        context={context}
                        change={change}
                        disabled={!canRun || locked}
                      />
                    )}
                    {!context.saas && c.platforms.includes('shopify') && (
                      <label>
                        Shopify 实拍图格式
                        <select
                          disabled={!canRun}
                          value={c.rules.targets.shopify.format}
                          onChange={(e) =>
                            update({
                              rules: {
                                ...c.rules,
                                targets: {
                                  ...c.rules.targets,
                                  shopify: { ...c.rules.targets.shopify, format: e.target.value },
                                },
                              },
                            })
                          }
                        >
                          <option value="jpeg">JPEG</option>
                          <option value="png">PNG</option>
                          <option value="webp">WebP</option>
                        </select>
                      </label>
                    )}
                    <p>透明图单独入素材库，AI 图保留来源标记。穿搭使用当前编辑模型，不是专业尺码试穿。</p>
                    <details>
                      <summary>
                        规则来源 · {ruleVersion} / r{c.rules.revision}
                      </summary>
                      {Object.values(channels).map((s) => (
                        <p key={s.name}>
                          <a href={s.source} target="_blank" rel="noreferrer">
                            {s.name} ↗
                          </a>
                        </p>
                      ))}
                    </details>
                  </>
                )}
              </>
            )}
          </aside>
        </div>
        <div className="cm-bottom">
          <div>
            {(mode === 'matrix' || scoped) && (
              <b>{scoped ? `已选 ${selectedIds.size} 款` : `整单 ${c.items.length} 款`} · </b>
            )}
            {needsSelection ? (
              <strong>{matrix.total ? '请勾选要处理的商品' : '没有匹配的商品'}</strong>
            ) : (
              <>
                <strong>
                  {approved.length} / {batchRows.length} 定稿
                </strong>{' '}
                · {planned.length} 待生产 ·{' '}
                {batchRows.reduce((n, t) => n + (t.k === 'alpha' ? 1 : c.platforms.length), 0)} 个目标文件
                {reusable.length > 0 && ` · ${reusable.length} 张可免费重合成`}
                {planned.length > 0 && ` · 待生产项：${estimate || '等待报价'}`}
              </>
            )}
            <div className={error ? 'cm-danger' : ''} role={error ? 'alert' : 'status'}>
              {error ||
                notice ||
                (needsSelection && '未勾选时不会生产或导出。') ||
                (c.archived
                  ? '任务单已归档 · 在套图工作台恢复编辑'
                  : !reviewer
                    ? '共享项目 · 请由空间管理员审核与交付，已定稿的商品素材已锁定。'
                    : readOnly
                      ? '只读 · 可导出已定稿成果'
                      : blocked.length
                        ? `${blocked.length} 项暂不可生产，批量将跳过。${blocked[0].sku} · ${blocked[0].issue || unsupported(blocked[0])}`
                        : mode === 'matrix'
                          ? planned.length
                            ? '只处理新图位和素材已变更的图位，不自动重试失败项。'
                            : '点击图位对照原图与成图，查看失败原因或单独重试。'
                          : mode === 'review'
                            ? '通过或退回只影响当前图位。'
                            : p
                              ? `指定样张：${p.sku} · ${shots[k].name} · ${task.issue || labels[task.state]}`
                              : '先选择方案并导入商品素材。')}
            </div>
          </div>
          <div className="cm-actions">
            {producing ? (
              <button
                disabled={stopping}
                onClick={() => {
                  stop.current = true
                  setStopping(true)
                }}
              >
                {stopping ? '完成当前项后停止' : '停止后续任务'}
              </button>
            ) : (
              <>
                {mode === 'gallery' && (
                  <button
                    disabled={!canRun || !task || !available(task) || !ready(task) || !!unsupported(task)}
                    onClick={() => produce([task])}
                  >
                    生成样张
                  </button>
                )}
                {batch && mode === 'gallery' && thisSku.length > 0 && thisSku.length < planned.length && (
                  <button disabled={!canRun} onClick={() => produce(thisSku)}>
                    仅生产本款 ({thisSku.length})
                  </button>
                )}
                {mode === 'matrix' &&
                !planned.length &&
                !hosted.length &&
                toReview.length > 0 &&
                reviewer &&
                !readOnly &&
                !c.archived ? (
                  <button
                    className="cm-primary"
                    disabled={busy}
                    onClick={() => focus(toReview[0].id, toReview[0].k)}
                  >
                    去审核 ({toReview.length})
                  </button>
                ) : (
                  batch &&
                  ['gallery', 'matrix'].includes(mode) && (
                    <button
                      className="cm-primary"
                      disabled={!canRun || !planned.length}
                      onClick={() => produce(planned)}
                    >
                      {scoped ? '生产所选' : '批量生产'}
                      {planned.length ? ` (${planned.length})` : ''}
                    </button>
                  )
                )}
                <button
                  disabled={!reviewer || busy || c.archived || !approved.length}
                  onClick={() => setExportOpen('full')}
                >
                  {scoped ? '导出所选 ZIP' : '导出定稿 ZIP'}
                </button>
              </>
            )}
          </div>
        </div>
        {zoom && result?.src && (
          <VersionCompare
            left={{
              src: (compare === 'history' && result.previous?.src) || reference.src,
              label: compare === 'history' ? '上一版' : '参考图',
            }}
            right={{ src: result.src, label: '当前版' }}
            close={() => setZoom(false)}
          />
        )}
      </div>
    </WorkflowModal>
  )
}
