import React from 'react'
import { useConfirm } from '../components/StudioDialog.jsx'
import { hasWearDirection } from '../../shared/commerce-prompts.mjs'
import { looks, shots, isEdit } from '../../shared/commerce.mjs'
import { designs, designFor, shotPurpose, plans, coreShoePlan } from '../../shared/commerce-plans.mjs'

export function DesignSelect({ item, kind, value, disabled, onChange, label }) {
  const automatic = designFor({ ...item, [kind + 'Design']: undefined }, kind)
  return (
    <label>
      {label}
      <select aria-label={label} disabled={disabled} value={value || ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">自动 · {automatic.name}</option>
        {Object.entries(designs[kind]).map(([id, d]) => (
          <option value={id} key={id}>
            {d.name}
          </option>
        ))}
      </select>
    </label>
  )
}

export default function ShotDesigns({ order, item: p, kinds, disabled, change }) {
  const decide = useConfirm()
  const slots = ['still', 'scene', 'wear'].filter((k) => kinds.includes(k))
  const offerCore = p.category === 'shoes' && !coreShoePlan(order, p)
  if ((!slots.length && !offerCore) || p.localOnly) return null
  async function simplify() {
    if (
      await decide({
        title: '本款精简上架',
        submit: '使用三张图',
        message: `${p.sku} 只选白底主图、静物摄影、模特上脚。其余图位保留历史，但不再参与本次生产或交付。其他商品不变，不会立即生图。`,
      })
    )
      change({ shotKinds: [...plans['shoes-core-v1'].kinds] })
  }
  async function update(k, field, value) {
    if (
      p.results[k]?.src &&
      !(await decide({
        title: '调整' + shots[k].name,
        submit: '确认调整',
        message: `仅修改 ${p.sku} 的这个图位。原图保留，需重新生产和审核后才能交付。现在不调用模型。`,
      }))
    )
      return
    change({ [field]: value || undefined })
  }
  return (
    <section className="cm-designs">
      <div className="cm-row">
        <h3>拍摄设计 · {p.sku}</h3>
        {offerCore ? (
          <button type="button" disabled={disabled} onClick={simplify}>
            本款精简上架 · 3 图
          </button>
        ) : (
          <small>仅本款 · 下次生产生效</small>
        )}
      </div>
      <div className="cm-design-options">
        {slots.map((k) => (
          <div key={k}>
            {k === 'wear' ? (
              <label>
                穿搭方案
                <select
                  disabled={disabled}
                  value={p.look || 'default'}
                  onChange={(e) => update(k, 'look', e.target.value)}
                >
                  {Object.entries(looks).map(([key, text]) => (
                    <option value={key} key={key}>
                      {text}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <DesignSelect
                item={p}
                kind={k}
                disabled={disabled}
                label={shots[k].name + '方案'}
                value={p[k + 'Design']}
                onChange={(v) => update(k, k + 'Design', v)}
              />
            )}
            <small>{shotPurpose(p, k)}</small>
            {isEdit(p, k) && hasWearDirection(k, p[k + 'Brief']) && (
              <small className="cm-danger">
                补充要求中有穿搭描述，下次生产将忽略整条补充要求。可在「本款摄影」中修改。
              </small>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
