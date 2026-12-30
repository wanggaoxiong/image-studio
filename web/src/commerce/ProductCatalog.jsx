import React, { useEffect, useRef, useState } from 'react'
import { StudioDialog, useConfirm } from '../components/StudioDialog.jsx'
import { serviceRequest } from '../components/workflow/ServiceCenter.jsx'
import { categories } from '../../shared/commerce.mjs'
import { catalogKey, catalogHeader, catalogStates, importRows, parseProducts } from '../../shared/sku-catalog.mjs'
import { saveBlob } from '../imageDelivery.js'

const url = '/api/commerce/catalog'
const jobStates = { queued: '导入中', paused: '已暂停', cancelled: '已取消', done: '已完成' }
const eventNames = { create: '新建', edit: '修改资料', state: '变更状态', import: '批量导入' }
const blank = { sku: '', name: '', category: 'goods', color: '', feature: '' }
export function checkProducts(workspaceId, items) {
  const refs = items.filter((p) => p.catalog).map((p) => ({ ...p.catalog, sku: p.sku }))
  if (!refs.length) return
  if (refs.some((ref) => ref.workspaceId !== workspaceId)) throw Error('商品库所属空间已改变，请核对任务单')
  return serviceRequest(url + '/check', { action: 'check', workspaceId, refs })
}

export default function ProductCatalog({ workspaceId, items, canUse, onUse, onBatch, onHistory, close }) {
  const [prefix, search] = useState(''),
    [state, filter] = useState(''),
    [pages, page] = useState([''])
  const [version, reload] = useState(0),
    [data, show] = useState(null),
    [busy, wait] = useState(false)
  const [error, warn] = useState(''),
    [message, say] = useState(''),
    [editor, edit] = useState(null),
    [preview, review] = useState(null)
  const file = useRef(null)
  const decide = useConfirm()
  const [selection, select] = useState([])
  const selected = selection.filter((s) => data?.rows.some((item) => item.id === s.id))
  const read = (params) => serviceRequest(`${url}?${new URLSearchParams({ workspaceId, ...params })}`)
  const write = (action, params) => serviceRequest(url, { action, workspaceId, ...params })
  const refresh = () => reload((x) => x + 1)
  const reset = () => {
    select([])
    page([''])
    show(null)
    warn('')
    say('')
  }
  useEffect(() => {
    let live = true,
      timer
    async function load() {
      try {
        const value = await read({ prefix, state, after: pages.at(-1) })
        if (!live) return
        show(value)
        if (value.jobs.some((job) => job.state === 'queued')) timer = setTimeout(load, 850)
      } catch (e) {
        if (live) warn(e.message)
      }
    }
    timer = setTimeout(load, 160)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [workspaceId, prefix, state, pages, version])
  async function run(fn) {
    if (busy) return
    wait(true)
    warn('')
    say('')
    try {
      await fn()
    } catch (e) {
      warn(e.message)
    } finally {
      wait(false)
    }
  }
  async function stage(rows) {
    const summary = await write('preview', { rows })
    review({ ...summary, rows, id: crypto.randomUUID() })
  }
  const back = () => {
    edit(null)
    review(null)
    warn('')
    say('')
  }
  const save = () =>
    run(async () => {
      const { row } = editor
      await write(row.id ? 'edit' : 'create', { row, id: row.id, revision: row.revision })
      back()
      reset()
      search(row.sku)
      filter('')
      say('已保存商品资料，历史任务单未修改。')
    })
  const manager = !!data?.manager
  const row = editor?.row
  const same = row && items.find((p) => catalogKey(p.sku) === catalogKey(row.sku))
  const changeState = (targets, next) =>
    run(async () => {
      const text = { active: '恢复在用', paused: '停售', archived: '归档' }[next]
      if (
        !(await decide({
          title: `${text} ${targets.length} 款商品`,
          submit: `确认${text}`,
          message: `${targets.map((s) => s.sku).join('、')}。${next === 'active' ? '恢复后需同步到任务单。' : '已关联的商品将不能新生产或交付。'} 不影响已提交的任务和历史交付。`,
        }))
      )
        return
      const { changed } = await write('state', {
        targets: targets.map(({ id, revision }) => ({ id, revision })),
        state: next,
      })
      back()
      select([])
      refresh()
      say(`${changed} 款商品已${text}`)
    })
  const action = (job, kind, title) => (
    <button
      disabled={busy}
      onClick={() =>
        run(async () => {
          await write(kind, { id: job.id })
          refresh()
        })
      }
    >
      {title}
    </button>
  )
  const footer = (
    <>
      {error ? (
        <span className="sd-danger" role="alert">
          {error}
        </span>
      ) : (
        <small role="status">{message}</small>
      )}
      {(preview || editor) && (
        <button disabled={busy} onClick={back}>
          返回商品库
        </button>
      )}
      {preview && (
        <button
          className="sd-primary"
          disabled={busy || !preview.add}
          onClick={() =>
            run(async () => {
              await write('import', { id: preview.id, rows: preview.rows })
              back()
              reset()
              search('')
              filter('')
              refresh()
              say('已提交后台，关闭窗口不影响导入。')
            })
          }
        >
          确认导入 {preview.add} 款
        </button>
      )}
      {editor && manager && (
        <button disabled={busy || !row.sku.trim()} className="sd-primary" onClick={save}>
          保存档案
        </button>
      )}
      {row?.id && canUse && row.state === 'active' && (
        <button disabled={busy || editor.dirty} className="sd-primary" onClick={() => onUse(row, same)}>
          {same ? '同步到本单' : '配图加入本单'}
        </button>
      )}
    </>
  )
  return (
    <StudioDialog
      title={preview ? '核对导入' : editor ? (row.id ? '商品档案' : '新建档案') : '空间商品库'}
      subtitle="商品资料属于当前空间，成员可见。任务单独立保存商品照片和成图。"
      close={editor || preview ? back : close}
      busy={busy}
      footer={footer}
    >
      <div className="pc-shell">
        {preview ? (
          <>
            <div className="sd-total">
              <b>新增 {preview.add} 款</b>
              <span>已有 {preview.existing.length} 款 · 跳过，不覆盖</span>
            </div>
            <div className="pc-rows">
              {preview.rows.slice(0, 50).map((item) => (
                <div key={item.sku}>
                  <b>{item.sku}</b>
                  <span>
                    {item.name} · {categories[item.category]} {item.color}
                  </span>
                  <small>{preview.existing.includes(item.sku) ? '跳过' : '新增'}</small>
                </div>
              ))}
            </div>
            <p className="sd-note">
              共 {preview.total} 款{preview.total > 50 ? '，仅预览前 50 款' : ''}。按 SKU
              去重，不导入图片，不产生算力费用。执行时已存在的 SKU 仍将跳过。
            </p>
          </>
        ) : editor ? (
          <>
            <div className="sd-form pc-editor">
              {Object.entries({ sku: 'SKU', name: '商品名', category: '类目', color: '颜色', feature: '卖点' }).map(
                ([key, label]) => {
                  const props = {
                    value: row[key],
                    disabled: busy || !manager || (key === 'sku' && !!row.id),
                    onChange: (e) => edit({ ...editor, dirty: true, row: { ...row, [key]: e.target.value } }),
                  }
                  return (
                    <label key={key}>
                      {label}
                      {key === 'category' ? (
                        <select {...props}>
                          {Object.entries(categories).map(([k, n]) => (
                            <option key={k} value={k}>
                              {n}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input {...props} maxLength={{ sku: 60, name: 80, color: 40, feature: 48 }[key]} />
                      )}
                    </label>
                  )
                },
              )}
            </div>
            {row.id && (
              <>
                <div className="pc-tools">
                  <b>
                    {catalogStates[row.state]} · 第 {row.revision} 版
                  </b>
                  <button disabled={busy || editor.dirty} onClick={() => onHistory(row)}>
                    查本项目历史
                  </button>
                  {manager &&
                    Object.keys(catalogStates)
                      .filter((s) => s !== row.state)
                      .map((next) => (
                        <button key={next} disabled={busy || editor.dirty} onClick={() => changeState([row], next)}>
                          {{ active: '恢复在用', paused: '停售', archived: '归档商品' }[next]}
                        </button>
                      ))}
                </div>
                <p className="sd-note">
                  {editor.dirty
                    ? '请先保存档案再同步。'
                    : same
                      ? '同步将更新本单商品资料，不覆盖成图，变更的图位需复核。'
                      : '配图时请选择同一商品的参考图，最多 8 张。'}{' '}
                  停售或归档后，关联商品不可新生产或交付，已提交的任务不会取消。
                </p>
                <details>
                  <summary>变更记录 · 最近 30 次</summary>
                  <div className="pc-rows">
                    {editor.events.map((event) => (
                      <div key={event.revision}>
                        <b>
                          v{event.revision} · {eventNames[event.change]}
                        </b>
                        <span>
                          {event.snapshot.name} {event.snapshot.color} · {catalogStates[event.snapshot.state]}
                        </span>
                        <small>{new Date(event.at).toLocaleString()}</small>
                      </div>
                    ))}
                  </div>
                </details>
              </>
            )}
          </>
        ) : (
          <>
            <div className="pc-tools">
              <input
                type="search"
                disabled={busy}
                aria-label="按 SKU 前缀搜索"
                placeholder="按 SKU 前缀搜索"
                maxLength={60}
                value={prefix}
                onChange={(e) => {
                  reset()
                  search(e.target.value)
                }}
              />
              <select
                disabled={busy}
                aria-label="商品库状态"
                value={state}
                onChange={(e) => {
                  reset()
                  filter(e.target.value)
                }}
              >
                <option value="">全部状态</option>
                {Object.entries(catalogStates).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <button
                disabled={busy}
                onClick={() => {
                  warn('')
                  select([])
                  refresh()
                }}
              >
                刷新
              </button>
              {manager && (
                <button
                  disabled={busy}
                  className="sd-primary"
                  onClick={() => {
                    back()
                    edit({ row: blank })
                  }}
                >
                  新建档案
                </button>
              )}
            </div>
            {manager && (
              <div className="pc-tools">
                <input
                  hidden
                  type="file"
                  accept=".csv,text/csv"
                  ref={file}
                  onChange={(e) => {
                    const upload = e.target.files[0]
                    e.target.value = ''
                    if (upload)
                      run(async () => {
                        if (upload.size > 3 * 1024 * 1024) throw Error('CSV 请控制在 3 MB 以内')
                        await stage(parseProducts(await upload.text()))
                      })
                  }}
                />
                <button disabled={busy} onClick={() => file.current.click()}>
                  导入 CSV
                </button>
                <button disabled={busy || !items.length} onClick={() => run(() => stage(importRows(items)))}>
                  从本单建档
                </button>
                <button
                  className="sd-link"
                  onClick={() =>
                    saveBlob(
                      new Blob(['\ufeff' + catalogHeader + '\r\n'], { type: 'text/csv;charset=utf-8' }),
                      '商品库模板.csv',
                    )
                  }
                >
                  下载模板
                </button>
                <small>UTF-8 · 每批最多 5,000 款</small>
              </div>
            )}
            {canUse && (
              <div className="pc-tools">
                <button disabled={busy || items.length >= 50} onClick={onBatch}>
                  批量配图入单
                </button>
                <small>按 SKU__front.jpg、SKU__side.jpg 匹配在用商品 · 本单还可加 {50 - items.length} 款</small>
              </div>
            )}
            {data?.jobs.length > 0 && (
              <details open={data.jobs.some((j) => ['queued', 'paused'].includes(j.state))}>
                <summary>
                  最近导入 · {jobStates[data.jobs[0].state]} {data.jobs[0].processed}/{data.jobs[0].total}
                </summary>
                <div className="pc-rows">
                  {data.jobs.map((j) => (
                    <div key={j.id}>
                      <b>
                        {jobStates[j.state]} · {j.processed}/{j.total}
                      </b>
                      <span>
                        新增 {j.created} · 跳过 {j.processed - j.created} {j.reason}
                      </span>
                      {manager && ['queued', 'paused'].includes(j.state) && (
                        <div className="pc-tools">
                          {j.state === 'queued' ? action(j, 'pause', '暂停') : action(j, 'resume', '继续')}
                          {action(j, 'cancel', '取消剩余')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </details>
            )}
            {manager && data.rows.length > 0 && (
              <div className="pc-tools">
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={selected.length === data.rows.length}
                    onChange={(e) => select(e.target.checked ? data.rows : [])}
                  />{' '}
                  全选本页
                </label>
                {selected.length > 0 && (
                  <>
                    <small>已选 {selected.length} 款</small>
                    {Object.entries({ active: '批量恢复', paused: '批量停售', archived: '批量归档' }).map(
                      ([key, name]) => (
                        <button
                          key={key}
                          disabled={busy || selected.every((item) => item.state === key)}
                          onClick={() => changeState(selected, key)}
                        >
                          {name}
                        </button>
                      ),
                    )}
                  </>
                )}
              </div>
            )}
            <div className="pc-rows" aria-label="商品档案列表">
              {data?.rows.map((item) => (
                <div key={item.id} className="pc-product">
                  {manager && (
                    <input
                      type="checkbox"
                      disabled={busy}
                      aria-label={`勾选 ${item.sku}`}
                      checked={selected.some((p) => p.id === item.id)}
                      onChange={(e) =>
                        select(e.target.checked ? [...selected, item] : selected.filter((p) => p.id !== item.id))
                      }
                    />
                  )}
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const { current, events } = await read({ product: item.id })
                        edit({ row: current, events })
                      })
                    }
                  >
                    <b>{item.sku}</b>
                    <span>
                      {item.name || '未命名'}{' '}
                      <small>
                        {categories[item.category]} · {item.color || '未填颜色'}
                      </small>
                    </span>
                    <small data-state={item.state}>{catalogStates[item.state]}　›</small>
                  </button>
                </div>
              ))}
              {!data?.rows.length && (
                <p>
                  {!data
                    ? error
                      ? '未能读取商品，请刷新'
                      : '正在查询…'
                    : prefix || state
                      ? '没有匹配的商品'
                      : manager
                        ? '暂无档案。可从本单建档，也可导入 CSV。'
                        : '暂无档案，请联系空间管理员建档。'}
                </p>
              )}
            </div>
            <div className="pc-tools">
              <small>第 {pages.length} 页 · 每页 20 款</small>
              <button
                disabled={busy || pages.length === 1}
                onClick={() => {
                  select([])
                  show(null)
                  page(pages.slice(0, -1))
                }}
              >
                上一页
              </button>
              <button
                disabled={busy || !data?.next}
                onClick={() => {
                  select([])
                  show(null)
                  page([...pages, data.next])
                }}
              >
                下一页
              </button>
            </div>
          </>
        )}
      </div>
    </StudioDialog>
  )
}
