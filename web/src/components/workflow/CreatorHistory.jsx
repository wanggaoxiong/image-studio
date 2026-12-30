import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { emptyFilter, historyRows } from '../../../shared/creator-history.mjs'
import { getEntryLifecycleState } from '../../../shared/version-lifecycle.mjs'
import { resultSource } from '../../workflow.mjs'
import WorkflowModal from './WorkflowModal.jsx'
import './creator-history.css'

const title = item => item.versionName || item.subjectName || item.filename || '未命名作品'
const protectedWork = item => !!item.finalSnapshot || getEntryLifecycleState(item) === 'starred'
const timestamp = value => new Date(value).toLocaleString('zh-CN', { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' })

function HistoryThumb({ entries }) {
  return <div className={`creator-thumb${entries.length > 1 ? ' grouped' : ''}`}>
    {entries.slice(0, 4).map(item => <img key={item.id} loading="lazy" decoding="async" alt=""
      src={item.thumbnailUrl || resultSource(item)} />)}
    {entries.length > 1 && <span>{entries.length} 张</span>}
  </div>
}

export default function CreatorHistory({ works, activeId, busy, readOnly, filter, setFilter, page, setPage,
  pageSize, setPageSize, scroll, onOpen, onVersions, onReuse, onExport, onRemove }) {
  const [selecting, setSelecting] = useState(false)
  const [selection, setSelection] = useState(new Set())
  const [dialog, setDialog] = useState(null)
  const [detailId, setDetailId] = useState('')
  const [notice, setNotice] = useState('')
  const [applying, setApplying] = useState(false)
  const grid = useRef(null)
  const filtered = Boolean(filter.query.trim() || filter.day || filter.starred)
  const single = selecting || filtered || filter.single
  const rows = useMemo(() => historyRows(works, { ...filter, single }), [works, filter, single])
  const historyPageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.max(1, Math.min(historyPageCount, page))
  const visible = rows.slice((current - 1) * pageSize, current * pageSize)
  const chosen = useMemo(() => works.filter(item => selection.has(item.id)), [selection, works])
  const removable = chosen.filter(item => !protectedWork(item))
  const detail = works.find(item => item.id === detailId)
  const recipe = detail?.parameters || {}
  const pageSelected = visible.length > 0 && visible.every(row => selection.has(row.id))
  const locked = busy || readOnly || applying
  useLayoutEffect(() => { if (grid.current) grid.current.scrollTop = scroll.current }, [current, scroll, filter, selecting])

  function move(next) {
    scroll.current = 0
    setPage(next)
  }
  function changeFilter(patch, nextSelecting = selecting) {
    setFilter({ ...filter, ...patch })
    move(1)
    setSelecting(nextSelecting)
    setSelection(new Set())
    setNotice('')
  }
  function toggle(ids, value) {
    setSelection(previous => {
      const next = new Set(previous)
      for (const id of ids) value ? next.add(id) : next.delete(id)
      return next
    })
  }
  function openItem(item) {
    if (selecting) toggle([item.id], !selection.has(item.id))
    else onOpen(item)
  }
  async function reuse(action) {
    setApplying(true)
    try { await onReuse(detail, action); setDialog(null) }
    catch (error) { setNotice(error.message) }
    finally { setApplying(false) }
  }

  return <section className="creator-history" aria-label="历史记录">
    <div className="creator-filters">
      <input type="search" value={filter.query} maxLength={160} aria-label="搜索历史作品" placeholder="搜索提示词、文件名或模型"
        onChange={event => changeFilter({ query:event.target.value })} />
      <input type="date" aria-label="创作日期" value={filter.day} onChange={event => changeFilter({day:event.target.value})} />
      <button aria-pressed={filter.starred} onClick={() => changeFilter({starred:!filter.starred})}>★ 仅定稿</button>
      {filtered && <button onClick={() => changeFilter(emptyFilter)}>清除筛选</button>}
      {!filtered && !selecting && <button aria-pressed={filter.single} onClick={() => changeFilter({single:!filter.single})}>逐张查看</button>}
      <div className="creator-actions">
        <small>{rows.length} {single ? '张' : '组'}</small>
        <button onClick={onVersions}>版本与最近删除</button>
        <button aria-pressed={selecting} disabled={!selecting && !rows.length} onClick={() => changeFilter({}, !selecting)}>{selecting ? '退出多选' : '多选'}</button>
      </div>
    </div>
    {selecting && <div className="creator-selection">
      <button disabled={!visible.length} onClick={() => toggle(visible.map(row => row.id), !pageSelected)}>{pageSelected ? '取消本页' : '全选本页'}</button>
      <span>已选 {chosen.length} 张</span>
      <button disabled={busy || !chosen.length} onClick={() => onExport(chosen)}>导出所选</button>
      {!readOnly && <button className="danger" disabled={locked || !removable.length} onClick={() => setDialog('remove')}>移入最近删除</button>}
      {chosen.length > removable.length && <small>已保护 {chosen.length - removable.length} 张定稿</small>}
    </div>}
    {!dialog && notice && <small role="status">{notice}</small>}
    <div className="creator-grid" ref={grid} onScroll={event => { scroll.current = event.currentTarget.scrollTop }}>
      {visible.map(({id,entries}) => {
        const item = entries[0]
        const selected = selecting ? selection.has(item.id) : entries.some(entry => entry.id === activeId)
        return <article key={id} className={selected ? 'chosen' : ''}>
          <button className="creator-open" aria-label={`${selecting ? '选择' : '查看'} ${title(item)}`} aria-pressed={selecting ? selected : undefined} onClick={() => openItem(item)}>
            <HistoryThumb entries={entries}/>
            {selecting && <span className="creator-check" aria-hidden="true">{selected ? '✓' : ''}</span>}
            <strong title={title(item)}>{protectedWork(item) && '★ '}{title(item)}</strong>
          </button>
          <div className="creator-caption">
            <time title={item.parameters?.model}>{timestamp(item.createdAt)}</time>
            {!selecting && <button onClick={() => {setNotice(''); setDetailId(item.id); setDialog('details')}}>详情</button>}
          </div>
          {item.requestReceipt?.partial && <small>部分交付 {item.requestReceipt.deliveredCount}/{item.requestReceipt.requestedCount} 张</small>}
        </article>
      })}
      {!rows.length && <div className="empty large"><strong>{filtered ? '没有匹配的作品' : '还没有历史作品'}</strong>
        <span>{filtered ? '调整日期或搜索条件试试。' : '生成的作品会保存在这里。归档和已删除的作品可在版本中查看。'}</span></div>}
    </div>
    {historyPageCount > 1 && <div className="creator-pages">
      <select aria-label="每页数量" value={pageSize} onChange={e => {setPageSize(Number(e.target.value));move(1)}}>
        {[8,12,16,24].map(size => <option key={size} value={size}>每页 {size}</option>)}
      </select>
      <button disabled={current <= 1} onClick={() => move(current - 1)}>上一页</button>
      <span>{current} / {historyPageCount}</span>
      <button disabled={current >= historyPageCount} onClick={() => move(current + 1)}>下一页</button>
    </div>}
    {dialog === 'remove' && <WorkflowModal label="移入最近删除" onClose={() => setDialog(null)}>
      <section className="workflow-dialog rename-dialog">
        <h2>移入最近删除？</h2>
        <p>已选 {chosen.length} 张，将移入 {removable.length} 张，保留 {chosen.length - removable.length} 张定稿。可从「版本与最近删除」恢复。</p>
        <div className="workflow-toolbar"><button onClick={() => setDialog(null)}>取消</button>
          <button className="danger" disabled={locked || !removable.length} onClick={() => {
            onRemove(removable); setDialog(null); setSelection(new Set()); setSelecting(false); move(1)
            setNotice(`已将 ${removable.length} 张移入最近删除。`)
          }}>确认移入最近删除</button></div>
      </section>
    </WorkflowModal>}
    {dialog === 'details' && detail && <WorkflowModal label="作品详情" busy={applying} onClose={() => setDialog(null)}>
      <section className="workflow-dialog creator-detail">
        <header><h2>{title(detail)}</h2><button disabled={applying} onClick={() => setDialog(null)}>关闭</button></header>
        <img src={resultSource(detail)} alt="作品预览" />
        <small>{[recipe.model, recipe.size || (detail.width && `${detail.width}×${detail.height}`), recipe.quality, new Date(detail.createdAt).toLocaleString()].filter(Boolean).join(' · ')}</small>
        <p>{detail.draftPrompt || detail.prompt || '此作品未记录提示词。'}</p>
        {!readOnly && <>
          <small>复用会替换当前提示词和兼容的输出参数，保留当前模型。继续精修会新建素材，不覆盖原作品。均不会自动提交。</small>
          <div className="workflow-toolbar">
            <button disabled={locked || !(detail.draftPrompt || detail.prompt)} onClick={() => reuse('recipe')}>复用提示词和参数</button>
            <button disabled={locked} onClick={() => reuse('reference')}>用作参考图</button>
            <button disabled={locked} onClick={() => reuse('branch')}>从此版继续</button>
          </div>
        </>}
        {notice && <p role="alert">{notice}</p>}
      </section>
    </WorkflowModal>}
  </section>
}
