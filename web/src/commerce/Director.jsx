import React, { useState } from 'react'
import { serviceRequest } from '../components/workflow/ServiceCenter.jsx'
import { readImage } from '../imageDelivery.js'
import { plans } from '../../shared/commerce-plans.mjs'
import { photoFor, shots, views, categories, channels } from '../../shared/commerce.mjs'

async function preview(src, dark) {
  const { canvas, width, height } = await readImage(src)
  const ratio = Math.min(1, 1024 / Math.max(width, height))
  const thumb = document.createElement('canvas')
  thumb.width = Math.max(1, Math.round(width * ratio))
  thumb.height = Math.max(1, Math.round(height * ratio))
  const ctx = thumb.getContext('2d')
  ctx.fillStyle = dark ? '#30343a' : 'white'
  ctx.fillRect(0, 0, thumb.width, thumb.height)
  ctx.drawImage(canvas, 0, 0, thumb.width, thumb.height)
  return thumb.toDataURL('image/jpeg', 0.9)
}

export default function Director({ item: p, kind: k, style, specs, mode, disabled, guard, apply, canApply }) {
  const review = mode === 'review',
    [goal, setGoal] = useState('商品详情 · 帮助判断实物'),
    [intent, setIntent] = useState(''),
    [answer, setAnswer] = useState(null)
  const original = photoFor(p, k),
    refs = review ? [original, p.results[k]] : [original, ...p.photos.filter((f) => f !== original)].slice(0, 3)
  const reset = () => setAnswer(null)
  function ask() {
    guard(async () => {
      if (
        !window.confirm(
          `向独立多模态模型发送${review ? '参考图和成图' : refs.length + ' 张商品图'}的缩略图、商品信息和拍摄要求？供应商可能单独计费，不会自动生图或定稿。`,
        )
      )
        return
      reset()
      const description = JSON.stringify({
        目标: goal,
        意图: intent,
        图位: shots[k].name,
        参考视角: views[original.view],
        登记品类: categories[p.category],
        名称: p.name,
        颜色: p.color,
        已核实卖点: p.feature,
        风格: ['scene', 'still', 'wear', 'feature'].includes(k) ? style : '',
        类目核对: plans[p.category + '-v1'].check,
        渠道用途: specs.map(({ platform, role, review }) => [channels[platform]?.name || '素材库', role, review]),
        已有要求: p[k + 'Brief'] || '',
        检查重点:
          k === 'alpha'
            ? '透明图已衬深灰底，仅检查可见边缘'
            : k === 'main'
              ? '主体完整，纯白底，居中，无多余道具，保留真实标识'
              : shots[k].name,
      })
      const images = []
      for (const ref of refs) images.push(await preview(ref.src, k === 'alpha'))
      const response = await serviceRequest('/api/commerce/director', { mode, description, images })
      setAnswer(response)
    })
  }
  return (
    <details className="cm-director">
      <summary>
        {review ? '多模态审图' : 'AI 拍摄策划'} · {shots[k].name}
      </summary>
      <div className="cm-stack">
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
            <option>商品详情 · 帮助判断实物</option>
            <option>广告点击 · 突出第一眼记忆点</option>
            <option>品牌形象 · 建立系列风格</option>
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
        <button disabled={disabled} onClick={ask}>
          {review ? '对照原图审查' : '识别商品并策划此图'}
        </button>
        <small>需独立配置视觉模型 · 供应商单独计费 · 不自动生图</small>
        {answer && (
          <>
            <div className="cm-evidence">
              <b>{answer.summary}</b>
              <p>{answer.evidence}</p>
              {answer.feature && <p>候选卖点（待核实）：{answer.feature}</p>}
            </div>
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
                <button
                  disabled={disabled || !answer.brief.trim()}
                  onClick={() => {
                    if (
                      confirm(
                        review
                          ? '将当前版本退回并替换本图补充要求？不会立即调用生图模型。'
                          : '替换当前图位的补充要求？不会立即生图。',
                      )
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
