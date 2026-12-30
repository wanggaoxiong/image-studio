import React, { useState } from 'react'
export default function VersionCompare({ left, right, close, options, change }) {
  const [overlay, setOverlay] = useState(false),
    [split, setSplit] = useState(50),
    [zoom, setZoom] = useState(1),
    [origin, setOrigin] = useState('50% 50%')
  function follow(e) {
    const r = e.currentTarget.getBoundingClientRect()
    setOrigin(`${((e.clientX - r.x) / r.width) * 100}% ${((e.clientY - r.y) / r.height) * 100}%`)
  }
  return (
    <div className="vc-shell">
      <div className="vc-toolbar">
        {options && (
          <select aria-label="对照版本" value={left.id} onChange={(e) => change(e.target.value)}>
            {options.map((r) => (
              <option key={r.id} value={r.id}>
                V{r.version} · {r.title}
              </option>
            ))}
          </select>
        )}
        <b>
          {left.label} / {right.label}
        </b>
        <button onClick={() => setOverlay(!overlay)} aria-pressed={overlay}>
          {overlay ? '并排查看' : '滑动对照'}
        </button>
        <label>
          同步缩放 {zoom}×{' '}
          <input type="range" min="1" max="5" step="0.5" value={zoom} onChange={(e) => setZoom(+e.target.value)} />
        </label>
        <button autoFocus onClick={close}>
          关闭对照
        </button>
      </div>
      <div className="vc-area" data-overlay={overlay}>
        {[left, right].map((v, i) => (
          <div
            key={i}
            onPointerMove={follow}
            onPointerDown={follow}
            style={{ clipPath: i && overlay ? `inset(0 0 0 ${split}%)` : undefined }}
          >
            <img
              draggable="false"
              style={{ transform: `scale(${zoom})`, transformOrigin: origin }}
              src={v.src}
              alt={v.label}
            />
          </div>
        ))}
        {overlay && <i style={{ left: split + '%' }} />}
      </div>
      {overlay && (
        <input
          type="range"
          aria-label="左右分界"
          min="0"
          max="100"
          value={split}
          onChange={(e) => setSplit(+e.target.value)}
        />
      )}
    </div>
  )
}
