import React from 'react'
import { canLead, orderedPhotos, photoFor, shots, views } from '../../shared/commerce.mjs'
import { referenceRole } from '../../shared/commerce-prompts.mjs'

function label(p, photo) {
  return `素材 ${p.photos.indexOf(photo) + 1} · ${views[photo.view]}`
}

export function PrimarySelect({ item: p, kind: k, value, disabled, onChange }) {
  const automatic = photoFor({ ...p, primaryRefs: undefined }, k)
  return (
    <label>
      {shots[k].name}主参考
      <select
        aria-label={`${shots[k].name}主参考`}
        value={value || ''}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{canLead(k, automatic) ? `自动 · ${label(p, automatic)}` : '请补充对应实拍'}</option>
        {p.photos.map((f) => (
          <option disabled={!canLead(k, f)} key={f.id} value={f.id}>
            {label(p, f)} · {f.name}
          </option>
        ))}
      </select>
    </label>
  )
}

export default function ShotReferences({ item: p, kind: k, disabled, onChange, selected, inspect }) {
  if (p.photos.length < 2) return null
  const refs = orderedPhotos(p, k)
  const lead = refs[0],
    last = p.results[k]?.sourceId
  const previous = p.photos.find((f) => f.id === last)
  return (
    <section className="cm-references">
      <div className="cm-ref-row">
        <PrimarySelect item={p} kind={k} value={p.primaryRefs?.[k]} disabled={disabled} onChange={onChange} />
        <small>
          {!canLead(k, lead)
            ? '主参考不足，请先补图或核对标注。'
            : last && last !== lead.id
              ? `本版主参考：${previous ? label(p, previous) : '素材已移除'}。重新生产将使用${label(p, lead)}。`
              : inspect
                ? '点击缩略图切换对照，不会改变主参考。AI 审图会核对全部视角。'
                : '仅影响这个图位。主参考决定商品形态，其余素材补充细节。'}
        </small>
      </div>
      {inspect && (
        <div className="cm-ref-list">
          {refs.map((f, i) => (
            <button
              key={f.id}
              type="button"
              aria-label={`对照${label(p, f)}`}
              aria-pressed={selected === f}
              title={`${f.name} · ${referenceRole(f, i, k)}`}
              onClick={() => inspect(f)}
            >
              <img src={f.src} alt="" />
              <span>
                <b>
                  图{i + 1} · {views[f.view]}
                </b>
                <small>
                  {i === 0 && canLead(k, f) ? '主参考' : '辅助'} · 素材 {p.photos.indexOf(f) + 1}
                </small>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
