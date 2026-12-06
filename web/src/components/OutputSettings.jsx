import React from 'react'
import { getModelCapabilities, isExperimentalSize, validateSize, outputCompatibilityErrors } from '../../shared/model-capabilities.mjs'

const qualityLabels = {
  auto: '自动 · auto', low: '草稿 · low', medium: '标准 · medium',
  high: '精细 · high', xhigh: '极高 · xhigh', max: '最高 · max',
}
const sizeLabels = {
  auto: '自动匹配原图比例',
  '1024x1024': '1:1 方图 · 主图 (1024²)',
  '1536x1024': '3:2 横版 · 海报 (1536×1024)',
  '1024x1536': '2:3 竖版 · 种草 (1024×1536)',
  '1536x864': '16:9 宽屏 · 横幅 (1536×864)',
  '864x1536': '9:16 竖屏 · 手机海报 (864×1536)',
  '2048x2048': '1:1 2K 方图 (2048²)',
  '2048x1152': '16:9 2K 宽屏 (2048×1152)',
  '1152x2048': '9:16 2K 竖屏 (1152×2048)',
  '2560x1440': '16:9 QHD 宽屏 (2560×1440)',
  '1440x2560': '9:16 QHD 竖屏 (1440×2560)',
  '3840x2160': '16:9 4K 超清横屏 (3840×2160)',
  '2160x3840': '9:16 4K 超清竖屏 (2160×3840)',
}

export default function OutputSettings({
  model, size, onSizeChange, quality, onQualityChange, resultCount, onResultCountChange,
  multiResult, background, onBackgroundChange, customDraft, onCustomDraftChange,
  onFitOriginal, canFitOriginal, perItemSize, resolvedSize, disabled,
}) {
  const caps = getModelCapabilities(model)
  const errors=outputCompatibilityErrors(model,{size:resolvedSize,quality,background,customSize:size==='__custom__'})
  const error = validateSize(model, resolvedSize)
  return (
    <section className="output-settings" aria-label="输出参数">
      {!caps.known && <p className="output-warning">模型能力未识别。若使用自定义部署名，请在连接设置中选择对应的实际模型。</p>}
      <fieldset disabled={disabled} className="output-fieldset">
        <div className="control-grid compact-pill-controls output-2x2-grid">
          <label className="field compact-field control-card">
            <span>尺寸</span>
            <select aria-label="输出尺寸" value={size} onChange={(event) => onSizeChange(event.target.value)}>
              {!caps.sizes.includes(size) && size!=='__custom__' && <option value={size}>{size}（当前模型不支持）</option>}
              {size==='__custom__' && !caps.customSize && <option value="__custom__">自定义宽高（当前模型不支持）</option>}
              {caps.sizes.map((value) => <option key={value} value={value}>{sizeLabels[value] || value.replace('x', ' × ')}</option>)}
              {caps.customSize && <option value="__custom__">自定义宽高</option>}
            </select>
          </label>
          <label className="field compact-field control-card">
            <span>质量</span>
            <select aria-label="输出质量" value={quality} onChange={(event) => onQualityChange(event.target.value)}>
              {!caps.qualities.includes(quality) && <option value={quality}>{quality}（当前模型不支持）</option>}
              {caps.qualities.map((value) => <option key={value} value={value}>{qualityLabels[value]}</option>)}
            </select>
          </label>
          <label className="field compact-field control-card">
            <span>数量</span>
            <select aria-label="输出数量" disabled={!multiResult} value={multiResult ? resultCount : 1}
              onChange={(event) => onResultCountChange(Number(event.target.value))}>
              {[1, 2, 3, 4].map((value) => <option key={value} value={value}>{value} 张</option>)}
            </select>
          </label>
          <label className="field compact-field control-card">
            <span>背景</span>
            <select aria-label="输出背景" value={background} onChange={(event) => onBackgroundChange(event.target.value)}>
              <option value="auto">自动</option>
              {!caps.transparent && background==='transparent' && <option value="transparent">透明 PNG（当前模型不支持）</option>}
              {caps.transparent && <option value="transparent">透明 PNG</option>}
              <option value="opaque">不透明背景</option>
            </select>
          </label>
        </div>
        {size === '__custom__' && (
          <div className="custom-size-grid">
            {['width', 'height'].map((dimension) => (
              <label key={dimension} className="field compact-field control-card custom-size-card">
                <span>{dimension === 'width' ? '宽度' : '高度'} · px</span>
                <input aria-label={dimension === 'width' ? '自定义宽度' : '自定义高度'}
                  aria-invalid={Boolean(error)} aria-describedby={error ? 'output-size-help' : undefined}
                  className="text-input" inputMode="numeric" value={customDraft[dimension]}
                  onChange={(event) => onCustomDraftChange((current) => ({
                    ...current, [dimension]: event.target.value.replace(/[^\d]/g, ''),
                  }))} />
              </label>
            ))}
            <div className="custom-size-actions">
              <button type="button" className="secondary-btn slim custom-size-preset-btn"
                disabled={!canFitOriginal} onClick={onFitOriginal}>适配原图比例</button>
              <span>{perItemSize ? '批量抠图按每张原图适配到合法尺寸。' : '输入 16 倍数宽高，不静默取整。'}</span>
            </div>
          </div>
        )}
      </fieldset>
      {size === '__custom__' && error && <p className="output-help" id="output-size-help">
        宽高须为 16 的倍数 · 单边 ≤ 3840 · 比例 1:3～3:1 · 总像素 655,360～8,294,400
      </p>}
      {errors.length>0 && <div className="output-error" role="alert"><strong>保留原参数，请手动调整：</strong>{errors.map(message=><p key={message}>{message}</p>)}</div>}
      {!error && isExperimentalSize(resolvedSize) && <p className="output-warning">此分辨率超过 2560 × 1440 的像素量，属于实验性输出。</p>}
    </section>
  )
}
