import React, { useEffect, useRef, useState } from 'react'
import {
  boardStates,
  boardStatus,
  canRevise,
  decideBoard,
  submitBoard,
  transitions,
} from '../../shared/industry-boards.mjs'
import { workflows } from '../../shared/industry-workflows.mjs'
import { importPhoto } from '../commerce/imaging.js'
import { saveBlob, readImage } from '../imageDelivery.js'
import WorkflowModal from '../components/workflow/WorkflowModal.jsx'
import ShareDialog from '../components/workflow/ShareDialog.jsx'
import { ConfirmProvider, useConfirm } from '../components/StudioDialog.jsx'
import '../library/library.css'
const blank = { title: '', subtitle: '', detail: '', assignee: '' }
const decisions = {
  approved: '核对并定稿',
  rejected: '退回修改',
  sent: '登记已发送',
  accepted: '登记客户验收',
  returned: '登记客户退回',
}
async function compose(f, preset) {
  const { canvas: source, width, height } = await readImage(f.src)
  const food = preset === 'dine-in' || preset === 'takeaway',
    square = preset === 'takeaway'
  const out = document.createElement('canvas'),
    w = (out.width = food ? 1600 : 1920),
    h = (out.height = food && !square ? 2000 : food ? 1600 : 1280)
  const g = out.getContext('2d'),
    base = h - (food ? 350 : 288),
    ratio = Math.min(w / width, base / height)
  g.fillStyle = food ? '#faf5ea' : '#edf0f2'
  g.fillRect(0, 0, w, h)
  g.drawImage(source, (w - width * ratio) / 2, (base - height * ratio) / 2, width * ratio, height * ratio)
  g.fillStyle = food ? '#342321' : '#152434'
  g.fillRect(0, base, w, h - base)
  g.fillStyle = food ? '#efb573' : '#93cab9'
  g.fillRect(0, base, w, 8)
  g.textBaseline = 'middle'
  function line(str, x, y, size, limit) {
    while (size > 25) {
      g.font = `600 ${size}px sans-serif`
      if (g.measureText(str).width <= limit) break
      size -= 2
    }
    if (g.measureText(str).width > limit) throw Error('文字过长，请精简，以保证可读性')
    g.fillText(str, x, y)
  }
  line(f.subtitle, 68, base + 60, 38, w - 140)
  g.fillStyle = '#fff'
  line(f.title, 68, base + 141, 76, w - 140)
  line(f.detail, 68, base + (food ? 260 : 228), food ? 48 : 39, w - 140)
  if (preset === 'staging') {
    g.fillStyle = '#102238dc'
    g.fillRect(26, 26, 445, 84)
    g.fillStyle = 'white'
    line('软装示意 · 非实景', 58, 68, 40, 375)
  }
  return out.toDataURL('image/jpeg', 0.96)
}
export default function BoardStudio(props) {
  return (
    <ConfirmProvider>
      <Content {...props} />
    </ConfirmProvider>
  )
}
function Content({ boards = [], saveBoards, route, open, onClose, access, context, onBusy, projectName }) {
  const ask = useConfirm(),
    flow = workflows.find((w) => w.id === route.id),
    food = route.id === 'menu',
    mine = boards.filter((b) => b.kind === route.id)
  const [selected, select] = useState(route.board || (!route.preset && mine.at(-1)?.id)),
    [version, setVersion] = useState(route.version),
    [draft, setDraft] = useState(null),
    [presetId, choose] = useState(route.preset || flow.presets[0].id),
    [note, write] = useState(''),
    [error, report] = useState(''),
    [busy, setBusy] = useState(false),
    [share, setShare] = useState(false),
    [preview, view] = useState('')
  const lock = useRef(false),
    board = mine.find((b) => b.id === selected),
    latest = board?.versions.at(-1),
    v = board?.versions.find((r) => r.id === version) || latest,
    number = board ? board.versions.indexOf(v) + 1 : 0
  const editing = (!board || !!draft) && !access.readOnly,
    form = draft || blank,
    preset = flow.presets.find((p) => p.id === (board?.preset || presetId)) || flow.presets[0],
    actor = context.actor || '本机用户'
  const valid = form.src && ['title', 'subtitle', 'detail', 'assignee'].every((k) => form[k]?.trim())
  const focus = (id, version) => {
    select(id)
    setVersion(version)
    setDraft(null)
    view('')
    write('')
    report('')
  }
  const patch = (values) => {
    setDraft({ ...form, ...values })
    view('')
    report('')
  }
  async function run(fn) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    onBusy(true)
    report('')
    try {
      await fn()
    } catch (e) {
      report(e.message)
    } finally {
      lock.current = false
      setBusy(false)
      onBusy(false)
    }
  }
  async function leave(next) {
    if (!draft || (await ask({ title: '放弃尚未提交的草稿？', message: '已保存的版本不会更改。', submit: '放弃草稿' })))
      next()
  }
  function save() {
    run(async () => {
      if (!valid || !preview) return
      const list = submitBoard(boards, flow.id, preset.id, { ...form, master: preview }, actor, board)
      await saveBoards(list)
      focus(board?.id || list.at(-1).id)
    })
  }
  function decide(type) {
    run(async () => {
      if (
        !(await ask({
          title: decisions[type],
          message: `${v.title} · V${number}。${type === 'approved' ? preset.check : '仅登记已发生的审核或交付动作，不会自动向客户发送。'}`,
          submit: decisions[type],
        }))
      )
        return
      const next = decideBoard(boards, board.id, v.id, type, note, actor)
      await saveBoards(next)
      write('')
    })
  }
  if (share && v)
    return (
      <ShareDialog
        projectId={context.projectId}
        projectName={`${v.title} · V${number}`}
        workflowLabel={flow.name + ' · 客户审稿'}
        afterUrl={v.master}
        width={food ? 1600 : 1920}
        height={food ? (preset.id === 'takeaway' ? 1600 : 2000) : 1280}
        onClose={() => setShare(false)}
      />
    )
  return (
    <WorkflowModal label={flow.name + '工作台'} busy={busy} onClose={() => leave(onClose)}>
      <div className="al-shell ib-shell">
        <header>
          <div>
            <b>{flow.name}</b>
            <small>
              {projectName} · {access.label}
            </small>
          </div>
          <div className="al-row">
            <button disabled={busy} onClick={() => leave(() => open({ id: 'library' }))}>
              资产库
            </button>
            <button disabled={busy} onClick={() => leave(() => open({ id: 'catalog' }))}>
              全部工作流
            </button>
            <button disabled={busy} onClick={() => leave(onClose)}>
              返回创作台
            </button>
          </div>
        </header>
        <div className="al-body">
          <aside>
            <h3>
              {food ? '菜品清单' : '房源清单'} · {mine.length}
            </h3>
            {!access.readOnly && (
              <button className="al-primary" disabled={busy} onClick={() => leave(() => focus(null))}>
                {food ? '新建菜品' : '新建房源'}
              </button>
            )}
            {mine.map((b) => {
              const head = b.versions.at(-1)
              return (
                <button key={b.id} aria-pressed={board === b} disabled={busy} onClick={() => leave(() => focus(b.id))}>
                  <span>
                    {head.title}
                    <small>
                      {head.assignee} · {boardStates[boardStatus(head)]}
                    </small>
                  </span>
                </button>
              )
            })}
          </aside>
          <main>
            <div className="al-row">
              <h2>
                {preset.name}
                {!editing && v ? ` · V${number}` : ''}
              </h2>
              <small>本地排版 · 不生成或补画主体</small>
            </div>
            <div className="ib-proof">
              {editing ? (
                preview || form.src ? (
                  <img src={preview || form.src} alt={preview ? '排版预览' : '导入图片'} />
                ) : (
                  <p>从右侧选择{food ? '菜品实拍' : '房源照片'}，填写资料后预览成片。</p>
                )
              ) : v ? (
                <img src={v.master} alt={v.title + ' 成片'} />
              ) : (
                <p>尚无可查阅的成片</p>
              )}
            </div>
            {v && !editing && (
              <details>
                <summary>对照上传图片 · {v.sourceName}</summary>
                <img className="ib-ref" src={v.src} alt="上传图片" />
              </details>
            )}
            {board && (
              <div className="al-row">
                {board.versions.map((r, i) => (
                  <button
                    key={r.id}
                    disabled={busy}
                    aria-pressed={r === v}
                    onClick={() => leave(() => focus(board.id, r.id))}
                  >
                    V{i + 1} · {boardStates[boardStatus(r)]}
                  </button>
                ))}
              </div>
            )}
          </main>
          <section className="al-inspector">
            {editing ? (
              <>
                <h3>{food ? '菜品资料' : '房源资料'}</h3>
                <select
                  aria-label="排版方案"
                  value={preset.id}
                  disabled={!!board || busy}
                  onChange={(e) => {
                    choose(e.target.value)
                    view('')
                  }}
                >
                  {flow.presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <label>
                  选择图片
                  <input
                    aria-label="行业实拍图"
                    type="file"
                    disabled={busy}
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      const file = e.target.files[0]
                      if (file)
                        run(async () => {
                          const photo = await importPhoto(file, 'goods')
                          patch({ sourceName: photo.name, src: photo.src })
                        })
                      e.target.value = ''
                    }}
                  />
                </label>
                <small>仅保存长边 ≤ 2560 px 的工作副本。请另存原片。</small>
                {Object.entries({
                  title: food ? '菜品名称' : '房源标题',
                  subtitle: food ? '门店名称' : '区域与房型',
                  detail: food ? '实价与份量' : '面积与房间说明',
                  assignee: '跟进人',
                }).map(([k, title]) => (
                  <label key={k}>
                    {title}
                    <input
                      disabled={busy}
                      maxLength={{ title: 32, subtitle: 38, detail: 64, assignee: 64 }[k]}
                      value={form[k]}
                      onChange={(e) => patch({ [k]: e.target.value })}
                    />
                  </label>
                ))}
                <p>{preset.check}</p>
                <button disabled={busy || !valid} onClick={() => run(async () => view(await compose(form, preset.id)))}>
                  预览排版
                </button>
                <button disabled={!preview || busy} className="al-primary" onClick={save}>
                  提交审核
                </button>
              </>
            ) : (
              v && (
                <>
                  <h2>{v.title}</h2>
                  <small>
                    {v.subtitle} · 跟进人 {v.assignee}
                  </small>
                  <p>{preset.check}</p>
                  {v.events.map((e) => (
                    <div key={e.type}>
                      <b>{boardStates[e.type]}</b> · {e.actor}
                      <small>{new Date(e.at).toLocaleString()}</small>
                      {e.note && <p>{e.note}</p>}
                    </div>
                  ))}
                  {!access.readOnly && (
                    <button disabled={busy} onClick={() => setShare(true)}>
                      客户审稿与分享
                    </button>
                  )}
                  {['approved', 'sent', 'accepted'].includes(boardStatus(v)) && (
                    <button
                      disabled={busy}
                      className="al-primary"
                      onClick={() =>
                        run(async () =>
                          saveBlob((await readImage(v.master)).blob, `${flow.id}-${board.id}-V${number}.jpg`),
                        )
                      }
                    >
                      下载定稿 JPG
                    </button>
                  )}
                  {latest === v && !access.readOnly && (
                    <>
                      {access.reviewer && transitions[boardStatus(v)].length > 0 && (
                        <>
                          <label>
                            审核意见 / 客户反馈
                            <textarea
                              maxLength={360}
                              disabled={busy}
                              value={note}
                              onChange={(e) => write(e.target.value)}
                            />
                          </label>
                          {transitions[boardStatus(v)].map((s) => (
                            <button key={s} disabled={busy} onClick={() => decide(s)}>
                              {decisions[s]}
                            </button>
                          ))}
                        </>
                      )}
                      {!access.reviewer && <small>团队项目由管理员定稿和登记交付。</small>}
                      {canRevise(v) && (
                        <button
                          disabled={busy}
                          onClick={() => {
                            const { master, events, id, ...values } = v
                            patch(values)
                          }}
                        >
                          从此版返工
                        </button>
                      )}
                    </>
                  )}
                </>
              )
            )}
          </section>
        </div>
        <footer role="status">
          {error ||
            (busy
              ? '正在保存或处理…'
              : editing
                ? '预览后提交才保存。离开前请确认草稿。'
                : '发送和验收为人工登记，不是外部平台回执。')}
        </footer>
      </div>
    </WorkflowModal>
  )
}
