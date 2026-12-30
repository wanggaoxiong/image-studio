import Analytics from './Analytics.jsx'
import ProductLookup from './ProductLookup.jsx'
import { boardStates, boardStatus } from '../../shared/industry-boards.mjs'
import { VisionAction, SimilarAction, BrandRules } from './Intelligence.jsx'
import { downloadFile } from './attachments.js'
import VersionCompare from './VersionCompare.jsx'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import WorkflowModal from '../components/workflow/WorkflowModal.jsx'
import { serviceRequest } from '../components/workflow/ServiceCenter.jsx'
import {
  buildLibrary,
  assetKey,
  filters,
  labels,
  matchesFilter,
  searchAssets,
  tagAssets,
  validateLibrary,
} from '../../shared/asset-library.mjs'
import { shots } from '../../shared/commerce.mjs'
import { deliveryLabels } from '../../shared/commerce-delivery.mjs'
import './library.css'
const tabs = { jobs: '作业台', assets: '资产库', packages: '交付中心', analysis: '生产分析', storage: '存储概览' }
const pageSize = 24
const time = (x) => (x ? new Date(x).toLocaleString() : '时间未记录')
const mb = (n) => `${(n / 1048576).toFixed(2)} MB`
function Storage({ rows, deliveries, remote, desktop }) {
  const seen = new Map()
  const originals = new Map(),
    packages = new Map()
  for (const { record } of deliveries) if (record.archive) packages.set(record.archive.hash, record.archive.bytes)
  for (const { source } of rows) if (source?.original) originals.set(source.original.hash, source.original.bytes)
  const bytes = (map) => [...map.values()].reduce((n, size) => n + size, 0)
  let total = 0,
    unique = 0,
    refs = 0
  for (const r of rows) {
    if (!r.src?.startsWith('data:image/')) continue
    const size =
      Math.floor((r.src.length - r.src.indexOf(',') - 1) * 0.75) -
      (r.src.endsWith('==') ? 2 : r.src.endsWith('=') ? 1 : 0)
    total += size
    if (!seen.has(r.src)) {
      unique += size
      seen.set(r.src, [])
    } else refs++
    seen.get(r.src).push(r)
  }
  return (
    <>
      <h2>当前项目 · 存储概览</h2>
      <p>
        可见图像 {rows.length} 项 · 内嵌图像按内容去重后约 {mb(unique)} · 重复引用 {refs} 次（{mb(total - unique)}）
      </p>
      <p>只估算已加载的工作图片，不含备份、交付包与客户端缓存。重复引用不代表可释放空间。归档不会删除原文件。</p>
      <article className="al-box">
        <h3>已引用的留存文件 · {mb(bytes(originals) + bytes(packages))}</h3>
        <p>
          原图 {originals.size} 份 · {mb(bytes(originals))}　交付包 {packages.size} 份 · {mb(bytes(packages))}
        </p>
        <small>
          {remote
            ? '项目文件限额 512 MB。此处按引用去重，不含中断上传或已取消引用的文件。'
            : desktop
              ? '留存在本机项目目录，备份时请包含 retained 子目录。'
              : '原文件仅存当前浏览器，清理站点数据前请下载备份。'}
        </small>
      </article>
      {[...seen.values()]
        .filter((g) => g.length > 1)
        .slice(0, 30)
        .map((list) => (
          <div className="al-row al-box" key={list[0].id}>
            <img src={list[0].src} alt="" />
            <div>
              同一内容 · {list.length} 处引用
              <small>{list.map((r) => [r.order, r.sku, r.title].filter(Boolean).join(' / ')).join('、')}</small>
            </div>
          </div>
        ))}
    </>
  )
}
export default function AssetCenter({
  workspace,
  projectName,
  context,
  open,
  route,
  onClose,
  onBusy,
  readOnly,
  saveLibrary,
  showAsset,
  openOrder,
  resources,
}) {
  const [compare, compareWith] = useState(null)
  const [vision, setVision] = useState(null)
  const inspector = useRef(null),
    tile = useRef(null)
  useEffect(() => {
    let active = true
    setVision(null)
    if (!readOnly && !context.service?.offline) {
      serviceRequest('/api/commerce/director')
        .then((info) => {
          if (active) setVision(info)
        })
        .catch(() => {
          if (active) setVision({ error: true })
        })
    }
    return () => {
      active = false
    }
  }, [readOnly, context.service?.offline])
  const [near, rank] = useState(null)
  const [skuView, showSku] = useState(null)
  const [lookup, setLookup] = useState(route.lookup != null)
  const [lookupState, setLookupState] = useState({ query: route.lookup || '', filter: 'all', page: 0 })
  const [tab, setTab] = useState(route.tab || 'assets'),
    [filter, setFilter] = useState('all'),
    [query, setQuery] = useState(route.query || ''),
    [page, setPage] = useState(0),
    [layout, setLayout] = useState('grid'),
    [sort, setSort] = useState('default')
  const [picked, pick] = useState(route.asset),
    [selection, select] = useState([]),
    [tag, setTag] = useState(''),
    [name, rename] = useState(''),
    [status, tell] = useState(''),
    [busy, setBusy] = useState(false),
    [external, setExternal] = useState([]),
    [zoom, setZoom] = useState(false)
  const locked = useRef(false),
    library = workspace.assetLibrary || {},
    queries = library.queries || []
  const { rows, jobs, deliveries } = useMemo(() => buildLibrary(workspace), [workspace])
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows])
  const related = useMemo(() => {
    const refs = new Map()
    function link(id, row) {
      if (!refs.has(id)) refs.set(id, [])
      refs.get(id).push(row)
    }
    for (const r of rows) {
      if (r.state === 'trash') continue
      if (r.source?.editorResultId) link(assetKey('editor', r.source.editorResultId), r)
      if (r.editor?.parentResultId) link(assetKey('editor', r.editor.parentResultId), r)
      if (r.record)
        for (const id of r.record.refIds?.length ? r.record.refIds : [r.record.sourceId].filter(Boolean))
          link(assetKey(r.oid, r.pid, 'photo', id), r)
    }
    return refs
  }, [rows])
  const deliveredRows = useMemo(() => {
    const index = new Map()
    if (tab === 'packages') for (const row of rows) for (const link of row.links || []) index.set(link.file, row)
    return index
  }, [tab, rows])
  const counts = useMemo(
    () => Object.fromEntries(Object.keys(filters).map((k) => [k, rows.filter((r) => matchesFilter(r, k)).length])),
    [rows],
  )
  const filtered = useMemo(() => {
    if (skuView) return skuView.assets.map((id) => byId.get(id)).filter(Boolean)
    if (near) return near.map((id) => byId.get(id)).filter(Boolean)
    const result = searchAssets(rows, filter, query)
    if (layout === 'sku' || sort === 'sku')
      result.sort((a, b) => (a.sku || '').localeCompare(b.sku || '', 'zh', { numeric: true }))
    else if (sort === 'new') result.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
    else if (sort === 'name') result.sort((a, b) => a.title.localeCompare(b.title, 'zh'))
    return result
  }, [rows, filter, query, layout, sort, near, skuView, byId])
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)),
    index = Math.min(page, pages - 1),
    visible = filtered.slice(index * pageSize, (index + 1) * pageSize)
  const item = byId.get(picked) || visible[0]
  const parentId = item?.source?.editorResultId || item?.editor?.parentResultId
  const parent = parentId && byId.get(assetKey('editor', parentId))
  function inspect(r, button) {
    pick(r.id)
    setZoom(false)
    tile.current = button
    if (window.matchMedia('(max-width: 780px)').matches) {
      requestAnimationFrame(() => {
        inspector.current?.focus({ preventScroll: true })
        inspector.current?.scrollIntoView({ block: 'start' })
      })
    }
  }
  useEffect(() => {
    setTag('')
  }, [item?.id, selection.length])
  function reset(k = 'all', q = '') {
    rank(null)
    showSku(null)
    setFilter(k)
    setQuery(q)
    pick(null)
    select([])
    setPage(0)
    setExternal([])
    tell('')
    setZoom(false)
  }
  function change(t) {
    setTab(t)
    tell('')
    setZoom(false)
  }
  async function run(callback) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    onBusy(true)
    tell('')
    try {
      await callback()
    } catch (e) {
      tell(e.message || '操作失败')
    } finally {
      locked.current = false
      setBusy(false)
      onBusy(false)
    }
  }
  async function write(next) {
    if (readOnly) throw Error('只读项目')
    validateLibrary(next)
    await saveLibrary(next)
    tell('已保存到项目')
  }
  function editTags(remove) {
    run(async () => {
      await write(tagAssets(library, selection.length ? selection : [item.id], tag, remove))
      setTag('')
      select([])
    })
  }
  function saveQuery() {
    run(async () => {
      if (queries.some((q) => q.name === name.trim())) throw Error('同名集合已存在')
      await write({ ...library, queries: [...queries, { name: name.trim(), query, filter }] })
      rename('')
    })
  }
  function move(delta) {
    const n = filtered.findIndex((r) => r.id === item?.id) + delta
    if (filtered[n]) {
      pick(filtered[n].id)
      setPage(Math.floor(n / pageSize))
    }
  }
  useEffect(() => {
    function key(e) {
      if (
        busy ||
        tab !== 'assets' ||
        compare ||
        document.querySelector('dialog[open]') ||
        e.target.closest('input,textarea,button:not(.al-tile),select,[contenteditable]') ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        move(e.key === 'ArrowLeft' ? -1 : 1)
      } else if (e.key === ' ' && item) {
        e.preventDefault()
        setZoom(!zoom)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function jump(data) {
    run(() => openOrder(data))
  }
  function go(r) {
    if (r.board) open({ id: r.board.kind, board: r.board.id, version: r.boardVersion.id })
    else if (r.editor) showAsset(r)
    else jump({ ...r, mode: r.kind && r.enabled ? 'review' : 'gallery' })
  }
  const boards = workspace.boards || [],
    boardPackages = rows.filter(
      (r) => r.boardVersion && r.state !== 'source' && r.boardVersion.events.some((e) => e.type === 'sent'),
    )
  const work = jobs.filter((j) => !j.archived)
  const series = item?.group ? rows.filter((r) => r.group === item.group) : []
  return (
    <WorkflowModal
      label="视觉资产中心"
      busy={busy}
      onClose={() => (compare ? compareWith(null) : zoom ? setZoom(false) : onClose())}
    >
      <div className="al-shell">
        <header>
          <div>
            <b>项目资产与交付</b>
            <small>
              {projectName} · {readOnly ? '只读' : context.access?.shared ? '团队项目' : '当前项目'}
            </small>
          </div>
          <nav>
            {Object.entries(tabs).map(([k, label]) => (
              <button key={k} aria-pressed={tab === k} disabled={busy} onClick={() => change(k)}>
                {label}
              </button>
            ))}
          </nav>
          <div className="al-row">
            {route.position ? (
              <button disabled={busy} onClick={() => open({ id: 'commerce', position: route.position })}>
                返回电商套图
              </button>
            ) : (
              <button disabled={busy} onClick={() => open({ id: 'catalog', from: 'library' })}>
                工作流
              </button>
            )}
            <button disabled={busy} onClick={onClose}>
              返回创作台
            </button>
          </div>
        </header>
        {tab === 'assets' ? (
          <div className="al-body">
            <aside>
              <h3>资产视图</h3>
              <select
                aria-label="筛选资产状态"
                className="al-mobile"
                value={filter}
                disabled={busy}
                onChange={(e) => reset(e.target.value)}
              >
                {Object.entries(filters).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label} · {counts[k]}
                  </option>
                ))}
              </select>
              {Object.entries(filters).map(([k, label]) => (
                <button
                  key={k}
                  className="al-filter"
                  aria-pressed={filter === k}
                  disabled={busy}
                  onClick={() => reset(k)}
                >
                  {label}
                  <small>{counts[k]}</small>
                </button>
              ))}
              <h3>智能集合</h3>
              {queries.map((q) => (
                <div key={q.name} className="al-row">
                  <button disabled={busy} onClick={() => reset(q.filter, q.query)}>
                    {q.name}
                  </button>
                  {!readOnly && (
                    <button
                      disabled={busy}
                      aria-label={'移除集合 ' + q.name}
                      onClick={() => run(() => write({ ...library, queries: queries.filter((x) => x !== q) }))}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
              {!readOnly && (
                <details>
                  <summary>保存当前筛选</summary>
                  <input placeholder="集合名称" value={name} maxLength={48} onChange={(e) => rename(e.target.value)} />
                  <button disabled={!name.trim() || busy} onClick={saveQuery}>
                    保存集合
                  </button>
                </details>
              )}
            </aside>
            <main>
              <div className="al-row">
                <h2>
                  {skuView ? `${skuView.order} · ${skuView.sku}` : near ? '相似图片' : filters[filter]}{' '}
                  <small>{filtered.length} 项</small>
                </h2>
                <select
                  aria-label="资产布局"
                  value={layout}
                  onChange={(e) => {
                    setLayout(e.target.value)
                    setPage(0)
                    pick(null)
                  }}
                >
                  <option value="grid">画廊</option>
                  <option value="list">清单</option>
                  <option value="sku">按商品</option>
                </select>
                <select
                  disabled={layout === 'sku'}
                  aria-label="资产排序"
                  value={sort}
                  onChange={(e) => {
                    setSort(e.target.value)
                    setPage(0)
                    pick(null)
                  }}
                >
                  <option value="default">作业顺序</option>
                  <option value="new">最近创建</option>
                  <option value="name">名称排序</option>
                  <option value="sku">SKU 排序</option>
                </select>
              </div>
              <div className="al-row">
                <input
                  type="search"
                  value={query}
                  maxLength={160}
                  placeholder="搜索 SKU、颜色、标签、提示词或历史版本"
                  disabled={busy}
                  onChange={(e) => reset(filter, e.target.value)}
                />
                <button
                  disabled={busy || !query.trim()}
                  onClick={() =>
                    run(async () => {
                      const found = await resources.search(query.trim())
                      setExternal(found)
                      tell(`其他可访问项目 · ${found.length} 条匹配（每项目最多 20 条）`)
                    })
                  }
                >
                  跨项目查找
                </button>
              </div>
              <div className="al-row">
                {skuView && (
                  <button
                    onClick={() => {
                      reset()
                      change('jobs')
                    }}
                  >
                    返回商品查询
                  </button>
                )}
                {near && <button onClick={() => reset()}>退出相似图</button>}
                {vision?.error && <small>视觉服务暂不可用，仍可使用本地搜索。</small>}
                {vision?.available === false && !vision.restricted && context.canSetVision && (
                  <small>可在创作台「头像 → 多模态识别设置」启用 AI 搜索与标签。</small>
                )}
                {vision?.available && (
                  <VisionAction
                    query={query}
                    busy={busy}
                    disabled={!query.trim()}
                    run={run}
                    onAnswer={({ tags, filter }) => {
                      reset(filter, tags.join(' '))
                      tell('已提取搜索条件，可以继续编辑。')
                    }}
                  />
                )}
              </div>
              {external.map((r) => (
                <button
                  className="al-hit"
                  key={r.projectId + r.id}
                  disabled={busy}
                  onClick={() => resources.visit(r, query)}
                >
                  {r.projectName} / {r.sku} {r.title} · {labels[r.state]} →
                </button>
              ))}
              <div className="al-row">
                <button disabled={busy || !visible.length} onClick={() => select(visible.map((r) => r.id))}>
                  选中本页
                </button>
                {selection.length > 0 && (
                  <button disabled={busy} onClick={() => select([])}>
                    取消选择 ({selection.length})
                  </button>
                )}
                <span className="al-spacer" />
                <button
                  disabled={!index}
                  onClick={() => {
                    setPage(index - 1)
                    pick(null)
                  }}
                >
                  上一页
                </button>
                <small>
                  {index + 1} / {pages}
                </small>
                <button
                  disabled={index + 1 >= pages}
                  onClick={() => {
                    setPage(index + 1)
                    pick(null)
                  }}
                >
                  下一页
                </button>
              </div>
              {!visible.length && (
                <p className="al-box">
                  {rows.length
                    ? '没有匹配项，请切换资产视图或修改关键词。'
                    : '导入商品或完成一次创作后，这里会自动汇集项目素材。'}
                </p>
              )}
              <div className={'al-grid ' + layout}>
                {visible.map((r, i) => (
                  <React.Fragment key={r.id}>
                    {layout === 'sku' && (!i || r.pid !== visible[i - 1].pid) && (
                      <h3>
                        {r.sku || '自由创作'} · {r.order || '创作台'}
                      </h3>
                    )}
                    <article>
                      <button
                        disabled={busy}
                        className="al-tile"
                        aria-pressed={item === r}
                        onClick={(e) => inspect(r, e.currentTarget)}
                      >
                        <img decoding="async" loading="lazy" src={r.src} alt="" />
                        <span>
                          <b>
                            {r.title} {r.version ? 'V' + r.version : ''}
                          </b>
                          <small>
                            {r.sku || r.order || '创作台'} · {labels[r.state]}
                          </small>
                          {layout === 'list' && (
                            <small>
                              {time(r.at)} · {r.model || r.order}
                            </small>
                          )}
                        </span>
                      </button>
                      <input
                        type="checkbox"
                        disabled={busy}
                        aria-label={'选择 ' + r.title + ' ' + (r.sku || '')}
                        checked={selection.includes(r.id)}
                        onChange={(e) =>
                          select(e.target.checked ? [...selection, r.id] : selection.filter((x) => x !== r.id))
                        }
                      />
                    </article>
                  </React.Fragment>
                ))}
              </div>
            </main>
            <section className="al-inspector" ref={inspector} tabIndex={-1}>
              {item && (
                <>
                  <button
                    className="al-mobile"
                    onClick={() => {
                      const target = tile.current?.isConnected
                        ? tile.current
                        : document.querySelector('.al-shell .al-tile')
                      target?.focus({ preventScroll: true })
                      target?.scrollIntoView({ block: 'center' })
                    }}
                  >
                    ↑ 返回图片列表
                  </button>
                  <h2>
                    {item.sku} {item.title}
                  </h2>
                  <small>
                    {item.order} · {labels[item.state]} {item.archived ? '· 作业已归档' : ''}
                  </small>
                  <button className="al-image" aria-label="放大当前图片" onClick={() => setZoom(true)}>
                    <img src={item.src} alt={item.title} />
                  </button>
                  {item.state !== 'trash' && (
                    <SimilarAction
                      item={item}
                      rows={rows}
                      busy={busy}
                      tell={tell}
                      run={run}
                      onResult={(ids) => {
                        reset()
                        rank(ids)
                      }}
                    />
                  )}
                  {item.source?.original && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(() => downloadFile(context, 'original', item.source.original, item.source.name))
                      }
                    >
                      下载原始文件
                    </button>
                  )}
                  {parentId &&
                    (parent ? (
                      <button disabled={busy} onClick={() => pick(parent.id)}>
                        {item.editor ? '创作父版本' : '来自创作台'} · {parent.title} · {labels[parent.state]}
                      </button>
                    ) : (
                      <small>早期创作版本已不可用，当前副本仍保留。</small>
                    ))}
                  {related.has(item.id) && (
                    <details>
                      <summary>关联成果 · {related.get(item.id).length}</summary>
                      {related.get(item.id).map((child) => (
                        <button className="al-hit" key={child.id} disabled={busy} onClick={() => pick(child.id)}>
                          {child.sku || child.order} {child.title} {child.version ? 'V' + child.version : ''} ·{' '}
                          {labels[child.state]}
                        </button>
                      ))}
                    </details>
                  )}
                  {(item.record?.sourceId || item.record?.refIds?.length > 0) && (
                    <div>
                      <h3>参考来源</h3>
                      {(item.record.refIds?.length ? item.record.refIds : [item.record.sourceId]).map((id, i) => {
                        const source = byId.get(assetKey(item.oid, item.pid, 'photo', id))
                        return source ? (
                          <button key={id} disabled={busy} onClick={() => pick(source.id)}>
                            {i ? '辅助' : '主参考'} · {source.title}
                          </button>
                        ) : (
                          <small key={id}>来源已移除</small>
                        )
                      })}
                    </div>
                  )}
                  {item.at && (
                    <small>
                      {time(item.at)} {item.model}
                    </small>
                  )}
                  {item.tags.length > 0 && (
                    <div className="al-row">
                      {item.tags.map((t) => (
                        <button key={t} onClick={() => reset('all', t)}>
                          {t}
                        </button>
                      ))}
                    </div>
                  )}
                  {!readOnly && (
                    <div>
                      <h3>{selection.length ? '批量标签 · ' + selection.length + ' 项' : '资产标签'}</h3>
                      {!selection.length && item.state !== 'trash' && vision?.available && (
                        <VisionAction
                          key={item.id}
                          item={item}
                          busy={busy}
                          run={run}
                          onAnswer={({ tags }) => {
                            setTag(tags.join('，'))
                            tell('识别建议已填入，请核对并点击添加标签。')
                          }}
                        />
                      )}
                      <input
                        placeholder="多个标签用逗号隔开"
                        maxLength={240}
                        value={tag}
                        onChange={(e) => setTag(e.target.value)}
                      />
                      <div className="al-row">
                        <button disabled={busy || !tag.trim()} onClick={() => editTags(false)}>
                          添加标签
                        </button>
                        <button disabled={busy || !tag.trim()} onClick={() => editTags(true)}>
                          移除标签
                        </button>
                      </div>
                    </div>
                  )}
                  {item.board && (
                    <button disabled={busy} className="al-primary" onClick={() => go(item)}>
                      打开{item.order} · V{item.version}
                    </button>
                  )}
                  {(item.pid || item.editor) && (
                    <button className="al-primary" disabled={busy} onClick={() => go(item)}>
                      {item.editor
                        ? item.state === 'trash'
                          ? '进入最近删除'
                          : '在创作台查看'
                        : item.kind && item.enabled
                          ? '进入当前图位'
                          : '打开商品档案'}
                    </button>
                  )}
                  {series.length > 1 && (
                    <div>
                      <h3>图位版本 · {series.length}</h3>
                      <button disabled={busy} onClick={() => compareWith(series.find((r) => r !== item).id)}>
                        对比两个版本
                      </button>
                      {series.map((r) => (
                        <button
                          className="al-hit"
                          key={r.id}
                          aria-pressed={r === item}
                          disabled={busy}
                          onClick={() => pick(r.id)}
                        >
                          V{r.version} · {labels[r.record.state]}{' '}
                          {r.links.some((l) => l.status === 'accepted') ? ' · 已验收' : ''}
                        </button>
                      ))}
                    </div>
                  )}
                  {item.links?.map((l, i) => (
                    <button key={i} disabled={busy} onClick={() => jump({ ...item, mode: 'delivery' })}>
                      交付 V{l.number} · {l.platform} · {deliveryLabels[l.status]}
                    </button>
                  ))}
                  {item.description && <p>{item.description}</p>}
                  {item.prompt && (
                    <details>
                      <summary>生成提示词</summary>
                      <p>{item.prompt}</p>
                    </details>
                  )}
                </>
              )}
              {!item && <p>选择一项查看详情</p>}
            </section>
          </div>
        ) : (
          <main className="al-wide">
            {tab === 'jobs' && (
              <>
                <div className="al-row">
                  <h2>继续作业</h2>
                  <button disabled={busy} onClick={resources.jobs}>
                    找回生成任务
                  </button>
                </div>
                {jobs.length > 0 && (
                  <details className="al-box" open={lookup} onToggle={(e) => setLookup(e.currentTarget.open)}>
                    <summary>跨单查商品 · 原图、版本与交付</summary>
                    {lookup && (
                      <ProductLookup
                        rows={rows}
                        jobs={jobs}
                        busy={busy}
                        jump={jump}
                        state={lookupState}
                        update={setLookupState}
                        inspect={(r) => {
                          reset()
                          showSku(r)
                          change('assets')
                        }}
                      />
                    )}
                  </details>
                )}
                {boards.map((b) => {
                  const v = b.versions.at(-1)
                  return (
                    <button
                      key={b.id}
                      className="al-hit"
                      disabled={busy}
                      onClick={() => open({ id: b.kind, board: b.id })}
                    >
                      {b.kind === 'menu' ? '餐饮菜单' : '房源展示'} · {v.title} / {v.assignee} ·{' '}
                      {boardStates[boardStatus(v)]} →
                    </button>
                  )
                })}
                {!boards.length && !work.length && (
                  <button className="al-hit" disabled={busy} onClick={() => open({ id: 'catalog' })}>
                    从工作流新建作业 →
                  </button>
                )}
                {jobs.map((j) => (
                  <article className="al-box" key={j.oid}>
                    <div className="al-row">
                      <h3>
                        {j.order} {j.archived ? '· 已归档' : ''}
                      </h3>
                      <button
                        disabled={busy}
                        onClick={() => jump({ ...j, mode: j.rows.length ? 'matrix' : 'gallery' })}
                      >
                        {j.rows.length || j.archived || readOnly ? '打开作业' : '导入商品'}
                      </button>
                    </div>
                    <small>
                      {j.rows.length
                        ? `${j.rows.filter((t) => t.state === 'approved').length} / ${j.rows.length} 已定稿`
                        : '待导入商品'}
                    </small>
                    {!j.archived &&
                      ['uncertain', 'failed', 'rejected', 'stale', 'review', 'running', 'todo'].map((s) => {
                        const tasks = j.rows.filter((t) => t.state === s)
                        const t = tasks[0]
                        return (
                          t && (
                            <button
                              key={s}
                              disabled={busy}
                              className="al-hit"
                              onClick={() => jump({ oid: j.oid, pid: t.id, kind: t.k, mode: 'review' })}
                            >
                              {labels[s]} · {tasks.length}　{t.sku} / {shots[t.k].name} {t.issue} →
                            </button>
                          )
                        )
                      })}
                  </article>
                ))}
                <details>
                  <summary>设置项目品牌规范</summary>
                  <BrandRules
                    library={library}
                    busy={busy}
                    run={run}
                    write={write}
                    readOnly={readOnly || (context.access?.shared && !context.access.manager)}
                  />
                </details>
              </>
            )}
            {tab === 'packages' && (
              <>
                <h2>项目交付记录</h2>
                {boardPackages.map((r) => (
                  <button key={r.id} disabled={busy} className="al-hit" onClick={() => go(r)}>
                    {r.order} · {r.title} V{r.version} · {boardStates[boardStatus(r.boardVersion)]} →
                  </button>
                ))}
                {!boardPackages.length && !deliveries.length && (
                  <p>还没有交付记录。在任务单中导出定稿并登记后，可在这里查看各版交付。</p>
                )}
                {deliveries.map(({ order, oid, record: d, detached }) => (
                  <article key={oid + d.number} className="al-box">
                    <div className="al-row">
                      <h3>
                        {order} · V{d.number}　{deliveryLabels[d.status]}
                      </h3>
                      {d.archive ? (
                        <button
                          disabled={busy}
                          onClick={() =>
                            run(() => downloadFile(context, 'package', d.archive, `Commerce-V${d.number}.zip`))
                          }
                        >
                          下载留存原包 V{d.number}
                        </button>
                      ) : (
                        <small>仅有清单 · 未留存原包</small>
                      )}
                      {detached ? <small>原任务单已移除 · 保留交付记录</small> : (
                        <button disabled={busy} onClick={() => jump({ oid, mode: 'delivery' })}>
                          查看作业交付
                        </button>
                      )}
                    </div>
                    <small>
                      {time(d.events.at(-1)?.at)} · {d.files.length} 份文件 · 缺项 {d.omitted.length}
                    </small>
                    <details>
                      <summary>查看文件与来源</summary>
                      {d.files.map((f) => {
                        const r = deliveredRows.get(f)
                        return r ? (
                          <button
                            key={f.path}
                            className="al-hit"
                            onClick={() => {
                              reset()
                              pick(r.id)
                              change('assets')
                            }}
                          >
                            {f.path} → 图位 V{r.version}
                          </button>
                        ) : (
                          <p key={f.path}>{f.path} · 没有可核对的版本</p>
                        )
                      })}
                    </details>
                  </article>
                ))}
              </>
            )}
            {tab === 'analysis' && <Analytics rows={rows} jobs={jobs} deliveries={deliveries} />}
            {tab === 'storage' && (
              <Storage rows={rows} deliveries={deliveries} remote={context.remote} desktop={context.desktop} />
            )}
          </main>
        )}
        <footer className="al-row">
          <span role="status">
            {busy
              ? '处理中…'
              : status || (tab === 'assets' ? '搜索覆盖历史与归档，最近删除单独查看。' : '数据范围：当前项目')}
          </span>
        </footer>
        {compare && item && byId.has(compare) && (
          <VersionCompare
            options={series.filter((r) => r.id !== item.id)}
            change={compareWith}
            left={{ ...byId.get(compare), label: `V${byId.get(compare).version}` }}
            right={{ ...item, label: `V${item.version}` }}
            close={() => compareWith(null)}
          />
        )}
        {zoom && item && (
          <div className="al-zoom">
            <img src={item.src} alt={item.title} />
            <div className="al-row">
              <button onClick={() => move(-1)}>上一张</button>
              <b>{item.title}</b>
              <button onClick={() => move(1)}>下一张</button>
              <button onClick={() => setZoom(false)}>关闭预览</button>
            </div>
          </div>
        )}
      </div>
    </WorkflowModal>
  )
}
