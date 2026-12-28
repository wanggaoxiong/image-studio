import { useConfirm } from '../components/StudioDialog.jsx'
import React, { useState } from 'react'
import { goals, shots, verdicts, reviewCriteria } from '../../shared/commerce.mjs'
import { currentAdvice, withAdvice } from '../../shared/commerce-direction.mjs'
import { analyze } from './vision.js'
import { hasWearDirection } from '../../shared/commerce-prompts.mjs'

export default function Director({
  item: p,
  kind: k,
  order,
  persist,
  available,
  model,
  mode,
  disabled,
  guard,
  apply,
  canApply,
}) {
  const decide = useConfirm()
  const review = mode === 'review',
    [goal, setGoal] = useState(p.direction?.goal || goals[0]),
    [intent, setIntent] = useState(''),
    [answer, setAnswer] = useState(review ? currentAdvice(order, p, k) : null)
  const reset = () => {
    if (!review) setAnswer(null)
  }
  function ask() {
    guard(async () => {
      if (
        !(await decide({
          title: review ? '对照原图审查' : '策划当前图位',
          subtitle: model,
          submit: '开始分析',
          message: `向独立多模态模型发送本款 ${p.photos.length} 张参考图${review ? '和 1 张当前成图' : ''}的缩略图、商品信息和拍摄要求？供应商可能单独计费，不会自动生图或定稿。`,
        }))
      )
        return
      reset()
      const response = await analyze(order, p, k, mode, goal, intent)
      if (review) await persist(withAdvice(order, p.id, k, p.results[k].attempt, response))
      setAnswer(response)
    })
  }
  return (
    <details className="cm-director" open={(review && !!answer) || undefined}>
      <summary>
        {review ? '多模态审图' : 'AI 拍摄策划'} · {shots[k].name}
      </summary>
      <div className="cm-stack">
        {answer && (
          <div className="cm-evidence">
            <b>
              {review && (
                <span className="cm-verdict" data-verdict={answer.verdict}>
                  {verdicts[answer.verdict]} ·{' '}
                </span>
              )}
              {answer.summary}
            </b>
            {review &&
              answer.criteria &&
              Object.entries(reviewCriteria).map(([key, label]) => (
                <div className="cm-row" key={key}>
                  <small>{label}</small>
                  <b className="cm-verdict" data-verdict={answer.criteria[key]}>
                    {verdicts[answer.criteria[key]]}
                  </b>
                </div>
              ))}
            <p>{answer.evidence}</p>
            {answer.feature && <p>候选卖点（待核实）：{answer.feature}</p>}
          </div>
        )}
        <label>
          创作目标
          <select
            value={goal}
            disabled={disabled}
            onChange={(e) => {
              reset()
              setGoal(e.target.value)
            }}
          >
            {goals.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </label>
        <label>
          {review ? '重点核对' : '受众与需求'}
          <textarea
            disabled={disabled}
            maxLength={300}
            placeholder={review ? '例如：检查侧标轮廓、鞋舌和外底分色' : '例如：通勤人群，突出低调配色与上脚搭配'}
            value={intent}
            onChange={(e) => {
              reset()
              setIntent(e.target.value)
            }}
          />
        </label>
        <button disabled={disabled || !available} onClick={ask}>
          {review ? (answer ? '重新审图 · 另计费' : '对照原图审查') : '识别商品并策划此图'}
        </button>
        <small>{available ? `${model || '视觉模型'} · 单独计费 · 不自动生图` : '需独立配置视觉模型'}</small>
        {answer && (
          <>
            <label>
              {review ? '返工建议' : '拍摄建议'}
              <textarea
                value={answer.brief}
                maxLength={200}
                disabled={disabled}
                onChange={(e) => setAnswer({ ...answer, brief: e.target.value })}
              />
            </label>
            {canApply && (
              <>
                <small>
                  只替换本图的补充要求，原图保留。{review ? '退回后需手动重新生产。' : '候选卖点需人工核实后另填。'}
                </small>
                {hasWearDirection(k, answer.brief) && (
                  <small className="cm-danger">此图位要求无人，请先修改穿搭描述。</small>
                )}
                <button
                  disabled={disabled || !answer.brief.trim() || hasWearDirection(k, answer.brief)}
                  onClick={async () => {
                    if (
                      await decide({
                        title: review ? '退回当前版本' : '采纳拍摄要求',
                        message: review
                          ? '将当前版本退回并替换本图补充要求？不会立即调用生图模型。'
                          : '替换当前图位的补充要求？不会立即生图。',
                      })
                    )
                      apply(answer.brief.trim())
                  }}
                >
                  {review ? '退回并写入修改要求' : '采纳本图拍摄要求'}
                </button>
              </>
            )}
          </>
        )}
      </div>
    </details>
  )
}
