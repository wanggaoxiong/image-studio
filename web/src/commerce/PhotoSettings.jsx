import React from 'react'
import { modelProblem, referencePhotos, shotPrompt } from './production.js'
import { productionModes, selectedMode, isEdit, isScene, looks, models, shots } from '../../shared/commerce.mjs'
const options = (map) =>
  Object.entries(map).map(([key, label]) => (
    <option key={key} value={key}>
      {label}
    </option>
  ))
const examples = {
  main: '例如：保持鞋头朝左，完整保留浅色鞋带与中底印花',
  alpha: '例如：保留浅色鞋带与鞋底纹理，鞋外完全透明',
  detail: '例如：近距离展示鞋面的织纹与缝线',
  feature: '例如：文案排在商品上方，保持留白',
  scene: '例如：清晨的红色跑道，逆光，远处看台虚化',
  still: '例如：浅灰岩板，左上方柔光，强调材质',
  wear: '例如：从侧后方拍摄，主脚踩实地面',
}
export default function PhotoSettings({ item: p, kinds, change, disabled, style, context }) {
  const scenes = kinds.filter(isScene)
  const direct = kinds.filter((k) => isEdit(p, k) && (k !== 'wear' || p.category !== 'goods'))
  const refs = direct.length ? referencePhotos(p, context, direct[0]) : []
  return (
    <fieldset className="cm-settings" disabled={disabled}>
      <h3>
        本款摄影 <small>仅当前 SKU</small>
      </h3>
      <label>
        生产方式
        <select
          aria-label="生产方式"
          value={selectedMode(p, kinds)}
          onChange={(e) => change(productionModes[e.target.value])}
        >
          <option value="professional">AI 专业 · 全套直出</option>
          <option value="fidelity">商品保真 · 原图合成</option>
          <option value="economy">经济 · 仅本地处理</option>
          <option value="custom" disabled>
            自选组合
          </option>
        </select>
      </label>
      {p.localOnly ? (
        <small>跳过所有模型调用。已生成的背景仍可复用，切换方式后可恢复 AI 图位。</small>
      ) : (
        <>
          <details>
            <summary>逐图设置 · {direct.length} 个图位 AI 直出</summary>
            {kinds
              .filter((k) => k !== 'wear')
              .map((k) => (
                <label key={k}>
                  {shots[k].name}方式
                  <select
                    value={p[`${k}Blend`] || (isScene(k) ? 'composite' : 'local')}
                    onChange={(e) => change({ [`${k}Blend`]: e.target.value })}
                  >
                    <option value="edit">AI 直出 · 参考商品图</option>
                    {isScene(k) ? (
                      <option value="composite">原图合成 · 保留主体</option>
                    ) : (
                      <option value="local">本地处理 · {k === 'detail' ? '裁切实拍' : '纯色底或透明图'}</option>
                    )}
                  </select>
                </label>
              ))}
          </details>
          {scenes.some((k) => !isEdit(p, k)) && (
            <>
              <label>
                商品落地位置
                <select
                  value={p.ground ?? 'auto'}
                  onChange={(e) => change({ ground: e.target.value === 'auto' ? undefined : Number(e.target.value) })}
                >
                  <option value="auto">自动 · 影棚 / 实景</option>
                  {[65, 70, 75, 80, 85, 90].map((v) => (
                    <option key={v} value={v}>
                      {v}%
                    </option>
                  ))}
                </select>
              </label>
              <small>按画面高度定位，优先保证商品完整。已有底片可在对比审核中免费重合成。</small>
            </>
          )}
          {kinds.includes('wear') && p.category !== 'goods' && (
            <>
              <label>
                模特
                <select value={p.modelType || 'any'} onChange={(e) => change({ modelType: e.target.value })}>
                  {options(models)}
                </select>
              </label>
              <label>
                穿搭方案
                <select value={p.look || 'default'} onChange={(e) => change({ look: e.target.value })}>
                  {options(looks)}
                </select>
              </label>
            </>
          )}
          {direct.length > 0 && (
            <small>
              {modelProblem(
                direct.map((k) => ({ ai: 'edit', k, edge: p.aiEdge })),
                context,
              ) || `每张 AI 直出将发送 ${refs.length} 张参考图。可使用海报、随拍或复杂背景图，成图需核对实物。`}
            </small>
          )}
          {direct.map((k) => (
            <details key={k}>
              <summary>
                {shots[k].name} · 提示词{p[`${k}Brief`]?.trim() ? '（已补充）' : ''}
              </summary>
              <label>
                {shots[k].name}补充要求
                <textarea
                  maxLength={200}
                  rows={3}
                  value={p[`${k}Brief`] || ''}
                  onChange={(e) => change({ [`${k}Brief`]: e.target.value })}
                  placeholder={examples[k] || '例如：保持实拍角度与构图，清除杂物'}
                />
              </label>
              <small className="cm-prompt-preview">{shotPrompt(p, k, style, referencePhotos(p, context, k))}</small>
            </details>
          ))}
          <label>
            模型请求尺寸
            <select value={p.aiEdge || 1024} onChange={(e) => change({ aiEdge: Number(e.target.value) })}>
              <option value="1024">1K · 1024 × 1024</option>
              <option value="2048">2K · 2048 × 2048</option>
            </select>
          </label>
          <small>母图统一 2048 px。实际模型返回尺寸见审核页。</small>
        </>
      )}
    </fieldset>
  )
}
