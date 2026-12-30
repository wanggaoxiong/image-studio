import { hasWearDirection } from '../../shared/commerce-prompts.mjs'
import { DesignSelect } from './ShotDesigns.jsx'
import { designs, shotPurpose, coreShoePlan } from '../../shared/commerce-plans.mjs'
import { useConfirm } from '../components/StudioDialog.jsx'
import React, { useState } from 'react'
import { goals, categories, shots, itemKinds, canLead, photoFor } from '../../shared/commerce.mjs'
import { PrimarySelect } from './ShotReferences.jsx'
import { applyBoard, frameProblem, hasWork } from '../../shared/commerce-direction.mjs'
import { storyboard } from './vision.js'

const examples = {
  main: ['先看清商品全貌', '正视实物，柔光均匀照亮轮廓，纯白无阴影，主体完整居中。'],
  detail: ['放大可验证的细节', '靠近参考图中可见的关键连接处，侧光展现纹理与边缘，避免虚构不可见结构。'],
  still: ['建立视觉记忆', '无人近景，三分之四侧光，用明暗对比勾勒主体轮廓，简化背景。'],
  scene: ['帮助代入使用环境', '无人中景，使用环境清晰可辨，用引导线将视线带到商品。'],
  wear: ['看清实际穿搭比例', '成年人自然穿戴，侧前方拍摄，四肢和衣物不遮挡商品关键细节。'],
  feature: ['回答顾客的购买疑虑', '上方留白放置已确认的短句，主体居中，文字不遮挡实物，不增加承诺。'],
}
function manual(p, goal, intent, core) {
  const order = core
    ? ['main', 'still', 'wear']
    : [
        p.category === 'shoes'
          ? ['main', 'still', 'wear', 'detail', 'scene', 'feature']
          : ['main', 'detail', 'scene', 'wear', 'feature'],
        ['scene', 'still', 'wear', 'detail', 'feature', 'main'],
        ['still', 'scene', 'detail', 'wear', 'main'],
      ][goals.indexOf(goal)]
  return {
    source: 'manual',
    category: p.category,
    summary: '手动分镜 · ' + goal,
    evidence: '本地模板没有识别图片，请按实物修改。',
    feature: '',
    video: p.category === 'shoes' ? '可另拍一段侧面跟拍：从单鞋静止细节切到模特迈步落地，交代穿着比例。' : '',
    frames: order
      .filter((k) => k !== 'wear' || p.category !== 'goods')
      .map((kind) => ({
        kind,
        purpose: examples[kind][0],
        brief: [examples[kind][1], kind !== 'main' && !hasWearDirection(kind, intent) && intent.trim()]
          .filter(Boolean)
          .join(' ')
          .slice(0, 200),
      })),
  }
}
export default function Storyboard({ brand, order: c, item: p, status, configure, disabled, guard, save }) {
  const decide = useConfirm()
  const [goal, setGoal] = useState(p.direction?.goal || goals[0]),
    [intent, setIntent] = useState(p.direction?.intent || ''),
    [board, setBoard] = useState(null),
    [category, setCategory] = useState(p.category),
    [feature, setFeature] = useState(''),
    [verified, verify] = useState(false),
    [loading, setLoading] = useState(false)
  function propose(value) {
    setCategory(p.category)
    verify(false)
    setFeature(value.feature)
    setBoard({
      ...value,
      frames: value.frames.map((f) => {
        const suggested = p.photos[f.reference - 1]
        const auto = photoFor(p, f.kind)
        const compatible =
          suggested && canLead(f.kind, suggested) && (suggested.view !== 'other' || auto.view === 'other')
        const refId = p.primaryRefs?.[f.kind] || (compatible && suggested !== auto ? suggested.id : '')
        const design = designs[f.kind] ? p[f.kind + 'Design'] || f.design || '' : undefined
        const allowed = !coreShoePlan(c, p) || itemKinds(c, p).includes(f.kind)
        return { ...f, refId, design, selected: allowed && !p[f.kind + 'Brief']?.trim() }
      }),
    })
  }
  async function plan() {
    if (
      !status?.available ||
      disabled ||
      !(await decide({
        title: '识别并策划整套',
        subtitle: status.model,
        submit: '开始策划',
        message: `发送本款全部 ${p.photos.length} 张参考图缩略图、商品资料、目标和渠道要求${brand ? '及项目品牌规范：' + brand : ''}给视觉模型？调用 1 次，可能单独计费，不会生图。`,
      }))
    )
      return
    guard(async () => {
      setLoading(true)
      try {
        propose({ ...(await storyboard(c, p, goal, intent, brand)), source: 'vision' })
      } finally {
        setLoading(false)
      }
    })
  }
  const preview = { ...p, category, feature: p.feature.trim() || (verified ? feature : '') }
  const chosen = board?.frames.filter((f) => f.selected && !frameProblem(preview, f.kind)) || []
  function edit(kind, patch) {
    setBoard({ ...board, frames: board.frames.map((f) => (f.kind === kind ? { ...f, ...patch } : f)) })
  }
  function adopt() {
    guard(async () => {
      const next = applyBoard(c, p.id, {
        ...board,
        goal,
        intent,
        category,
        feature,
        confirmed: verified,
        frames: chosen,
      })
      const target = next.items.find((i) => i.id === p.id)
      const removed = itemKinds(c, p).filter((k) => !target.shotKinds.includes(k))
      if (
        !(await decide({
          title: '采纳本款分镜',
          submit: '确认采纳',
          message: `仅更新 ${p.sku} · ${categories[category]}，写入 ${chosen.length} 条拍摄要求。\n本款图位：${target.shotKinds.map((k) => shots[k].name).join('、')}。${removed.length ? '\n不再计划：' + removed.map((k) => shots[k].name).join('、') + '。' : ''}\n保留已有成果，不自动生产。继续？`,
        }))
      )
        return
      await save(next, chosen[0].kind)
      setBoard(null)
    })
  }
  return (
    <details className="cm-board">
      <summary>
        <strong>{status?.restricted ? '分镜模板' : 'AI 视觉总监'}</strong>
        <span>
          {p.direction
            ? `${p.direction.source === 'vision' ? 'AI' : '手动'}分镜 · ${p.direction.goal.split(' · ')[0]}`
            : configure && status && !status.available
              ? '展开设置多模态识别 · 可用手动模板'
              : '整套策划 · 仅当前 SKU'}
        </span>
      </summary>
      <div className="cm-stack">
        {p.direction && !board && (
          <div className="cm-strategy">
            <b>已采纳 · {p.direction.summary}</b>
            <p>{p.direction.evidence}</p>
            {p.direction.video && <p>可选视频 · 另拍建议：{p.direction.video}</p>}
          </div>
        )}
        <div className="cm-actions">
          {goals.map((g) => (
            <button
              key={g}
              disabled={disabled}
              aria-pressed={goal === g}
              title={g}
              onClick={() => {
                if (g !== goal) {
                  setGoal(g)
                  setBoard(null)
                }
              }}
            >
              {g.split(' · ')[0]}
            </button>
          ))}
        </div>
        <label>
          目标客户与拍摄意图
          <textarea
            disabled={disabled}
            rows={2}
            maxLength={300}
            placeholder="例如：面向城市通勤人群，用细节和穿搭说明这款鞋如何搭配日常服装"
            value={intent}
            onChange={(e) => {
              setIntent(e.target.value)
              setBoard(null)
            }}
          />
        </label>
        <div className="cm-actions">
          {!status?.restricted && (
            <button className="cm-primary" disabled={disabled || !status?.available} onClick={plan}>
              {loading ? '正在分析商品…' : '识别并策划整套'}
            </button>
          )}
          <button disabled={disabled} onClick={() => propose(manual(p, goal, intent, coreShoePlan(c, p)))}>
            使用手动模板
          </button>
          <small>
            {status?.available
              ? `本款 ${p.photos.length} 张参考图 · 1 次视觉调用，另计费`
              : !status
                ? '正在检查策划服务…'
                : status.restricted
                  ? '手动模板不会外发图片，可逐张调整分镜。'
                  : 'AI 策划暂不可用 · 手动模板不外发图片'}
          </small>
        </div>
        {configure && (
          <div className="cm-vision-connection">
            <div>
              <b>{status?.available ? status.model || '已配置视觉模型' : '多模态识别'}</b>
              <small>
                {status?.error ? '无法读取视觉配置' : status?.reviewModel
                  ? `审核 · ${status.reviewModel}`
                  : status?.available
                    ? '识别、策划与审核共用'
                    : '独立于生图模型'}
              </small>
            </div>
            <button disabled={disabled} onClick={configure}>
              多模态识别设置
            </button>
          </div>
        )}
        {board && (
          <>
            <div className="cm-strategy">
              <b>
                {board.source === 'vision' ? 'AI 建议' : '手动模板'} · {board.summary}
              </b>
              <p>{board.evidence}</p>
              {board.video && <p>可选视频 · 仅拍摄建议，不计入图片任务：{board.video}</p>}
              {board.source === 'vision' && (
                <p>
                  识别类目：{categories[board.category] || '待确认'} · 登记类目：{categories[p.category]}
                </p>
              )}
              {categories[board.category] &&
                board.category !== p.category &&
                (hasWork(p) ? (
                  <small>已有生产记录，保留登记类目，请在商品档案核实。</small>
                ) : (
                  <label className="cm-option">
                    <input
                      type="checkbox"
                      checked={category === board.category}
                      disabled={disabled}
                      onChange={(e) => setCategory(e.target.checked ? board.category : p.category)}
                    />
                    确认改为{categories[board.category]}
                  </label>
                ))}
              {p.feature.trim() ? (
                <p>已登记卖点：{p.feature}</p>
              ) : board.frames.some((f) => f.kind === 'feature') ? (
                <>
                  <label>
                    候选卖点 · 核实后用于卖点图
                    <input
                      maxLength={48}
                      disabled={disabled}
                      value={feature}
                      onChange={(e) => {
                        setFeature(e.target.value)
                        verify(false)
                      }}
                    />
                  </label>
                  <label className="cm-option">
                    <input
                      type="checkbox"
                      disabled={disabled || !feature.trim()}
                      checked={verified}
                      onChange={(e) => verify(e.target.checked)}
                    />
                    我已核实此卖点，允许写入商品档案
                  </label>
                </>
              ) : (
                board.feature && <p>候选卖点（未核实）：{board.feature}</p>
              )}
            </div>
            <div className="cm-frames">
              {board.frames.map((f, i) => {
                const problem = frameProblem(preview, f.kind)
                return (
                  <div className="cm-frame" key={f.kind} data-selected={f.selected && !problem}>
                    <label className="cm-option">
                      <input
                        type="checkbox"
                        disabled={disabled || !!problem}
                        checked={f.selected && !problem}
                        onChange={(e) => edit(f.kind, { selected: e.target.checked })}
                      />
                      <b>{shots[f.kind].name}</b>
                      <small>{String(i + 1).padStart(2, '0')}</small>
                    </label>
                    <p>{f.purpose}</p>
                    {problem ? (
                      <small>{problem}</small>
                    ) : (
                      <>
                        {shotPurpose(preview, f.kind) && <small>{shotPurpose(preview, f.kind)}</small>}
                        {designs[f.kind] && (
                          <DesignSelect
                            label={shots[f.kind].name + '分镜设计'}
                            item={preview}
                            kind={f.kind}
                            value={f.design}
                            disabled={disabled || !f.selected}
                            onChange={(design) => edit(f.kind, { design })}
                          />
                        )}
                        {p[f.kind + 'Brief']?.trim() && <small>勾选将替换手填要求</small>}
                        {p.photos.length > 1 && (
                          <PrimarySelect
                            item={preview}
                            kind={f.kind}
                            value={f.refId}
                            disabled={disabled || !f.selected}
                            onChange={(refId) => edit(f.kind, { refId })}
                          />
                        )}
                        <textarea
                          aria-label={shots[f.kind].name + '分镜'}
                          rows={4}
                          maxLength={200}
                          disabled={disabled || !f.selected}
                          value={f.brief}
                          onChange={(e) => edit(f.kind, { brief: e.target.value })}
                        />
                        {hasWearDirection(f.kind, f.brief) && (
                          <small className="cm-danger">请去掉穿搭要求，或取消勾选此图位。</small>
                        )}
                      </>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="cm-actions">
              <button
                className="cm-primary"
                disabled={
                  disabled || !chosen.length || chosen.some((f) => !f.brief.trim() || hasWearDirection(f.kind, f.brief))
                }
                onClick={adopt}
              >
                采纳本款分镜 ({chosen.length})
              </button>
              <button disabled={disabled} onClick={() => setBoard(null)}>
                放弃草案
              </button>
              <small>未采纳的草案切换商品或页面后丢弃。采纳不会自动生成。</small>
            </div>
          </>
        )}
      </div>
    </details>
  )
}
