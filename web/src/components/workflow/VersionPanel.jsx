import { resultSource } from '../../workflow.mjs'
import WorkflowModal from './WorkflowModal.jsx'
import React, { useState } from 'react'
import { getEntryLifecycleState } from '../../../shared/version-lifecycle.mjs'

export default function VersionPanel({
  initialTab,
  history,
  trash,
  activeId,
  onSelect,
  onBranch,
  onTrash,
  onRestore,
  onRename,
  onToggleStar,
  onArchiveIntermediates,
  onUnarchive,
  onClose,
  busy,
}) {
  const [tab, setTab] = useState(initialTab || 'versions'),
    [details, setDetails] = useState(null)
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(0)
  const starredList = history.filter((x) => getEntryLifecycleState(x) === 'starred')
  const archived = history.filter((x) => getEntryLifecycleState(x) === 'archived')
  const source = tab === 'trash' ? trash : tab === 'starred' ? starredList : tab === 'archived' ? archived : history
  const term = query.trim().toLowerCase()
  const list = term
    ? source.filter((x) =>
        [x.filename, x.subjectName, x.versionName, x.parameters?.model, x.prompt].some(
          (v) => typeof v === 'string' && v.toLowerCase().includes(term),
        ),
      )
    : source
  const size = 24,
    pages = Math.max(1, Math.ceil(list.length / size)),
    current = Math.min(page, pages - 1)
  function selectTab(key) {
    setPage(0)
    setNotice('')
    setTab(key)
    setQuery('')
  }
  const byId = new Map([...trash, ...history].map((x) => [x.id, x]))
  const lineage = (item) => {
    const parents = [],
      seen = new Set([item.id])
    let parent = item.parentResultId
    while (parent && !seen.has(parent)) {
      if (parents.length >= 8) {
        parents.unshift('…')
        break
      }
      seen.add(parent)
      const entry = byId.get(parent)
      parents.unshift(entry?.versionName || entry?.subjectName || entry?.filename || '早期版本')
      parent = entry?.parentResultId
    }
    return parents
  }
  return (
    <WorkflowModal label="版本与最近删除" onClose={onClose}>
      <section className="workflow-dialog">
        <header className="td-modal-header">
          <div>
            <h2>版本与最近删除</h2>
            <p>归档只收起中间版，保留原图和蒙版。定稿不会被清空。</p>
          </div>
          <button type="button" className="td-close-btn" aria-label="关闭" onClick={onClose} autoFocus>
            ×
          </button>
        </header>
        <div className="workflow-toolbar">
          <button aria-pressed={tab === 'versions'} onClick={() => selectTab('versions')}>
            全部版本（{history.length}）
          </button>
          <button aria-pressed={tab === 'starred'} onClick={() => selectTab('starred')}>
            ★ 星标定稿（{starredList.length}）
          </button>
          <button aria-pressed={tab === 'archived'} onClick={() => selectTab('archived')}>
            已归档（{archived.length}）
          </button>
          <button aria-pressed={tab === 'trash'} onClick={() => selectTab('trash')}>
            最近删除（{trash.length}）
          </button>
          {onArchiveIntermediates && history.length > 1 && tab === 'versions' && (
            <button disabled={busy} onClick={() => setNotice(onArchiveIntermediates())}>
              归档中间版（保留原文件）
            </button>
          )}
        </div>
        <div className="workflow-toolbar">
          <input
            type="search"
            aria-label="检索版本"
            placeholder="名称、模型或提示词"
            maxLength={160}
            value={query}
            onChange={(e) => {
              setPage(0)
              setQuery(e.target.value)
            }}
          />
          <small>
            {list.length} 项 · 第 {current + 1} / {pages} 页
          </small>
          {pages > 1 && (
            <>
              <button disabled={!current} onClick={() => setPage(current - 1)}>
                上一页
              </button>
              <button disabled={current + 1 === pages} onClick={() => setPage(current + 1)}>
                下一页
              </button>
            </>
          )}
        </div>
        {notice && <small role="status">{notice}</small>}
        <div className="version-list" key={`${tab}:${current}`}>
          {list.slice(current * size, (current + 1) * size).map((item) => {
            const state = getEntryLifecycleState(item)
            const parents = lineage(item)
            const arenaScore = item.parameters?.totalScore
            return (
              <article key={item.id} className={activeId === item.id ? 'selected' : ''}>
                <img loading="lazy" decoding="async" src={resultSource(item)} alt={item.filename} />
                <div>
                  <small>
                    {item.parameters?.source === 'compare-arena'
                      ? `多模型对比 · ${item.parameters?.model || '候选'}${arenaScore != null ? ` · ${arenaScore}/15分` : ''}`
                      : parents.length
                        ? `${parents.join(' → ')} → 当前版`
                        : '原图/初稿 → 首次结果'}
                    {state === 'archived' ? ' · 已归档' : state === 'starred' ? ' · ★ 定稿保护' : ''}
                    {item.parentResultId && trash.some((x) => x.id === item.parentResultId)
                      ? '（父版本在最近删除）'
                      : ''}
                  </small>
                  <strong>
                    {item.subjectLabel} {item.versionName || item.subjectName || item.filename}
                  </strong>
                  <input
                    aria-label={`版本名称 ${item.id}`}
                    value={item.versionName || ''}
                    placeholder="命名此版本，如：v1 初稿 / 改书名层 / 客户定稿"
                    disabled={busy || tab === 'trash'}
                    maxLength={80}
                    onChange={(e) => onRename(item.id, e.target.value)}
                  />
                  <span>
                    {new Date(item.createdAt).toLocaleString()}
                    {item.attemptId ? ' · 幂等记录' : ''}
                  </span>
                  <div className="workflow-toolbar">
                    {tab === 'trash' ? (
                      <button disabled={busy} onClick={() => onRestore(item.id)}>
                        恢复结果
                      </button>
                    ) : (
                      <>
                        {state !== 'archived' && <button onClick={() => onSelect(item)}>设为主图查看</button>}
                        {state === 'archived' &&
                          (item.reversibleArchive && onUnarchive ? (
                            <button disabled={busy} onClick={() => {onUnarchive(item.id); setNotice('已取消归档，可在历史中查看原图。')}}>
                              取消归档
                            </button>
                          ) : (
                            <small>早期归档可能仅有缩略图，请从备份查找原版。</small>
                          ))}
                        {onToggleStar && (
                          <button
                            disabled={busy || state === 'archived'}
                            aria-pressed={state === 'starred'}
                            onClick={() => onToggleStar(item.id)}
                          >
                            {state === 'starred' ? '★ 取消定稿' : '☆ 设为星标定稿'}
                          </button>
                        )}
                        <button disabled={busy || state === 'archived'} onClick={() => onBranch(item)}>
                          转存为输入素材
                        </button>
                        <button
                          disabled={busy || state === 'starred' || !!item.finalSnapshot}
                          title={state === 'starred' ? '星标定稿受保护，请先取消星标再删除' : undefined}
                          onClick={() => onTrash(item.id)}
                        >
                          移入最近删除
                        </button>
                      </>
                    )}
                    <button onClick={() => setDetails(details === item.id ? null : item.id)}>提示词与参数</button>
                  </div>
                  {details === item.id && (
                    <div className="version-details">
                      <p>{item.prompt || '无提示词记录'}</p>
                      <pre>
                        {JSON.stringify(
                          item.parameters || { background: item.background, note: '旧版本未记录完整参数' },
                          null,
                          2,
                        )}
                      </pre>
                    </div>
                  )}
                </div>
              </article>
            )
          })}
          {!list.length && <p>暂无记录。星标定稿永久保护，最近删除可随时恢复。</p>}
        </div>
      </section>
    </WorkflowModal>
  )
}
